import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import SMTP from 'nodemailer';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import {
  db,
  env,
  filingOnly,
  notify,
  origin,
  production,
  random,
  redis,
} from './platform';
import { expireHolds } from './applications';
import { scanDocument } from './documents';
import { collectDefaultMetrics, Counter, Gauge, register } from 'prom-client';
import { canScrape } from './metrics';

collectDefaultMetrics();
const jobResults = new Counter({
  name: 'examdesk_worker_jobs_total',
  help: 'Worker delivery attempts by result',
  labelNames: ['result'],
});
jobResults.labels('acknowledged').inc(0);
jobResults.labels('retry').inc(0);
new Gauge({
  name: 'examdesk_worker_loop_up',
  help: 'Whether the worker recently completed a polling cycle',
  collect() {
    this.set(Date.now() - heartbeat < 30000 ? 1 : 0);
  },
});
new Gauge({
  name: 'examdesk_queue_messages',
  help: 'Visible and in-flight messages in the background queue and DLQ',
  labelNames: ['queue', 'state'],
  async collect() {
    this.reset();
    const urls = [
      { queue: 'work', url: queueUrl },
      { queue: 'dead', url: process.env.SQS_DLQ_URL },
    ];
    await Promise.all(
      urls.map(async ({ queue, url }) => {
        if (!url) return;
        try {
          const response = await sqs.send(
            new GetQueueAttributesCommand({
              QueueUrl: url,
              AttributeNames: [
                'ApproximateNumberOfMessages',
                'ApproximateNumberOfMessagesNotVisible',
              ],
            }),
            { abortSignal: AbortSignal.timeout(2000) },
          );
          this.set(
            { queue, state: 'visible' },
            Number(response.Attributes?.ApproximateNumberOfMessages ?? 0),
          );
          this.set(
            { queue, state: 'inflight' },
            Number(
              response.Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0,
            ),
          );
        } catch {
          /* A missing metric indicates the queue endpoint was unavailable. */
        }
      }),
    );
  },
});

if (production) env('REDIS_URL');
const smtpUrl = new URL(
  env('SMTP_URL', production ? undefined : 'smtp://127.0.0.1:1025'),
);
if (!['smtp:', 'smtps:'].includes(smtpUrl.protocol))
  throw new Error('SMTP protocol is invalid');
const smtp = SMTP.createTransport({
  host: smtpUrl.hostname,
  port: Number(smtpUrl.port || (smtpUrl.protocol === 'smtps:' ? 465 : 25)),
  secure: smtpUrl.protocol === 'smtps:',
  requireTLS: production,
  auth: smtpUrl.username
    ? {
        user: decodeURIComponent(smtpUrl.username),
        pass: decodeURIComponent(smtpUrl.password),
      }
    : undefined,
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 30000,
  disableFileAccess: true,
  disableUrlAccess: true,
});
const queueUrl = filingOnly ? undefined : env('SQS_QUEUE_URL');
const sqs = new SQSClient({
  region: env('AWS_REGION', 'ap-southeast-1'),
  endpoint: process.env.SQS_ENDPOINT,
  maxAttempts: 4,
});
const auth = z.object({
  userId: z.uuid(),
  kind: z.enum(['verify', 'reset']),
  token: z.string(),
});
const pointer = z.object({ id: z.uuid() });
const reminderFanout = z.object({
  scheduleId: z.uuid(),
  eventId: z.uuid(),
  cursor: z.uuid().optional(),
});
async function reminders() {
  const rows = await db.$queryRaw<
    {
      id: string;
      applicantId: string;
      reference: string;
      kind: string;
      event: string;
    }[]
  >`
    SELECT a.id,a."applicantId",a.reference,n.kind,n.event
    FROM "Application" a
    JOIN "Schedule" s ON s.id=a."scheduleId"
    JOIN "Exam" e ON e.id=a."examId"
    CROSS JOIN LATERAL (
      SELECT 'exam' AS kind,to_char(s.date,'YYYYMMDDHH24MISS') AS event WHERE a.status='EXAMINATION_SCHEDULED' AND s.date>now() AT TIME ZONE 'UTC' AND s.date<=(now() AT TIME ZONE 'UTC') + interval '1 day'
      UNION ALL
      SELECT 'deadline',to_char(e."closesAt",'YYYYMMDDHH24MISS') WHERE a.status='DRAFT' AND e.published AND NOT e.suspended AND e."closesAt">now() AT TIME ZONE 'UTC' AND e."closesAt"<=(now() AT TIME ZONE 'UTC') + interval '1 day'
    ) n
    WHERE NOT EXISTS (SELECT 1 FROM "Notification" m WHERE m."dedupeKey"=n.kind||':'||a.id||':'||n.event)
    ORDER BY a.id LIMIT 250`;
  for (const row of rows) {
    await db.$transaction((tx) =>
      notify(
        tx,
        row.applicantId,
        row.kind === 'exam'
          ? 'Examination reminder'
          : 'Application deadline approaching',
        row.kind === 'exam'
          ? `Your examination for ${row.reference} is within 24 hours. Review your permit and venue.`
          : `Filing for your draft ${row.reference} closes within 24 hours. Check the deadline in your dashboard.`,
        `${row.kind}:${row.id}:${row.event}`,
      ),
    );
  }
}
async function notifySchedule(payload: unknown) {
  const { scheduleId, eventId, cursor } = reminderFanout.parse(payload);
  await db.$transaction(async (tx) => {
    const rows = await tx.application.findMany({
      where: {
        scheduleId,
        status: {
          notIn: ['CANCELLED', 'REJECTED', 'EXPIRED', 'COMPLETED', 'DRAFT'],
        },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 50,
      select: { id: true, applicantId: true, reference: true },
    });
    for (const row of rows)
      await notify(
        tx,
        row.applicantId,
        'Examination schedule changed',
        `Check the updated schedule for ${row.reference} in your dashboard.`,
        `schedule:${eventId}:${row.id}`,
      );
    if (rows.length === 50)
      await tx.outbox.create({
        data: {
          kind: 'schedule',
          payload: { scheduleId, eventId, cursor: rows[49].id },
        },
      });
  });
}
let stopping = false;
let heartbeat = 0;
async function send(to: string, subject: string, text: string, id: string) {
  await smtp.sendMail({
    to,
    subject,
    text,
    from: env(
      'MAIL_FROM',
      production ? undefined : 'ExamDesk <notifications@examdesk.test>',
    ),
    messageId: `<${id}@${new URL(origin()).hostname}>`,
  });
}
async function dispatch() {
  const rows = await db.outbox.findMany({
    where: { dispatchedAt: null, availableAt: { lte: new Date() } },
    orderBy: { availableAt: 'asc' },
    take: 30,
  });
  for (const row of rows)
    await leased(`dispatch:${row.id}`, async () => {
      if (
        (
          await db.outbox.findUniqueOrThrow({
            where: { id: row.id },
            select: { dispatchedAt: true },
          })
        ).dispatchedAt
      )
        return;
      await sqs.send(
        new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify({ id: row.id }),
        }),
      );
      await db.outbox.updateMany({
        where: { id: row.id, dispatchedAt: null },
        data: { dispatchedAt: new Date() },
      });
    });
}
async function leased(key: string, fn: () => Promise<void>) {
  const owner = random();
  if (!(await redis.set(key, owner, 'EX', 120, 'NX'))) return false;
  try {
    await fn();
    return true;
  } finally {
    await redis.eval(
      "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
      1,
      key,
      owner,
    );
  }
}
async function handle(id: string) {
  const row = await db.outbox.findUnique({ where: { id } });
  if (!row || row.processedAt) return;
  if (row.kind === 'scan') {
    await scanDocument(pointer.parse(row.payload).id);
  } else if (row.kind === 'schedule') {
    await notifySchedule(row.payload);
  } else if (row.kind === 'auth-mail') {
    const payload = auth.parse(row.payload);
    const user = await db.user.findUniqueOrThrow({
      where: { id: payload.userId },
      select: { email: true },
    });
    const link = new URL(`/account/${payload.kind}`, origin());
    link.hash = payload.token;
    await send(
      user.email,
      payload.kind === 'verify'
        ? 'Verify your ExamDesk email'
        : 'Reset your ExamDesk password',
      link.toString(),
      id,
    );
  } else if (row.kind === 'notice') {
    const notice = await db.notification.findUnique({
      where: { id: pointer.parse(row.payload).id },
      include: { user: { select: { email: true } } },
    });
    if (notice)
      await send(
        notice.user.email,
        notice.title,
        notice.message + '\n\n' + origin(),
        id,
      );
  } else {
    throw new Error('Unknown job');
  }
  await db.outbox.update({
    where: { id },
    data: {
      processedAt: new Date(),
      ...(row.kind === 'auth-mail' ? { payload: Prisma.JsonNull } : {}),
    },
  });
}
async function receive() {
  const response = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      WaitTimeSeconds: 5,
      MaxNumberOfMessages: 5,
      VisibilityTimeout: 120,
      MessageSystemAttributeNames: ['ApproximateReceiveCount'],
    }),
  );
  for (const message of response.Messages ?? []) {
    if (!message.ReceiptHandle) continue;
    try {
      const { id } = pointer.parse(JSON.parse(message.Body ?? '{}'));
      if (await leased(`outbox:${id}`, () => handle(id))) {
        await sqs.send(
          new DeleteMessageCommand({
            QueueUrl: queueUrl,
            ReceiptHandle: message.ReceiptHandle,
          }),
        );
        jobResults.inc({ result: 'acknowledged' });
      }
    } catch {
      jobResults.inc({ result: 'retry' });
      const delay = Math.min(
        900,
        5 *
          2 **
            Math.min(
              8,
              Number(message.Attributes?.ApproximateReceiveCount ?? 1),
            ),
      );
      await sqs.send(
        new ChangeMessageVisibilityCommand({
          QueueUrl: queueUrl,
          ReceiptHandle: message.ReceiptHandle,
          VisibilityTimeout: delay,
        }),
      );
      process.stderr.write('Background job failed and will retry\n');
    }
  }
}
async function run() {
  const server = createServer((req, res) => {
    if (req.url === '/metrics') {
      if (!canScrape(req.headers.authorization)) {
        res.writeHead(403).end();
        return;
      }
      void register
        .metrics()
        .then((body) =>
          res
            .writeHead(200, { 'Content-Type': register.contentType })
            .end(body),
        )
        .catch(() => res.writeHead(503).end());
      return;
    }
    const ok =
      req.url === '/live' ||
      (req.url === '/ready' && Date.now() - heartbeat < 30000);
    res.writeHead(ok ? 200 : 503).end();
  }).listen(Number(env('WORKER_HEALTH_PORT', '3001')), '0.0.0.0');
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.on(signal, () => {
      stopping = true;
    });
  let nextMaintenance = 0,
    nextReminder = 0;
  while (!stopping) {
    try {
      if (!filingOnly) await dispatch();
      if (Date.now() > nextMaintenance) {
        nextMaintenance = Date.now() + 10000;
        await leased('maintenance:holds', expireHolds);
      }
      if (!filingOnly && Date.now() > nextReminder) {
        nextReminder = Date.now() + 60000;
        await leased('maintenance:reminders', reminders);
      }
      if (filingOnly) await wait(1000);
      else await receive();
      heartbeat = Date.now();
    } catch {
      process.stderr.write('Worker dependency unavailable\n');
      await wait(2000);
    }
  }
  server.close();
  await db.$disconnect();
  redis.disconnect();
}
if (require.main === module) void run();
