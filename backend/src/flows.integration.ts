import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { expireHolds } from './applications';
import { createApp } from './main';
import { signature } from './payments';
import { db, origin, redis, secret } from './platform';

const declarations = { declaration: true, privacy: true, terms: true };
const password = 'Integration-only-ExamDesk123!';
const established = process.env.DEMO_PASSWORD ?? 'LocalExamDesk2026!';
const id = () => randomUUID();
const run = process.env.EXAMDESK_INTEGRATION === 'true';
const developmentPng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRzsAAAAASUVORK5CYII=';
test(
  'database-backed examination workflows',
  { skip: !run, timeout: 90000 },
  async (t) => {
    const app = await createApp();
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/api';
    const browser = async (
      path: string,
      method = 'GET',
      body?: unknown,
      cookie?: string,
      headers: Record<string, string> = {},
    ) => {
      const res = await fetch(base + path, {
        method,
        headers: {
          Origin: origin(),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: res.status,
        body: await res.json().catch(() => null),
        cookie: res.headers
          .getSetCookie()
          .map((line) => line.split(';')[0])
          .join('; '),
      };
    };
    const login = async (email: string, plain = established) => {
      const response = await browser('/auth/login', 'POST', {
        email,
        password: plain,
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return response.cookie;
    };
    async function user() {
      const email = `integration-${id()}@example.test`;
      const created = await browser('/auth/register', 'POST', {
        firstName: 'Test',
        middleName: '',
        lastName: 'Applicant',
        suffix: '',
        mobile: '09170000000',
        birthDate: '1998-01-01',
        email,
        password,
        confirmPassword: password,
        consent: true,
      });
      assert.equal(created.status, 201);
      const account = await db.user.findUniqueOrThrow({ where: { email } });
      assert.ok(account.verifiedAt);
      const messages = await db.outbox.count({
        where: {
          kind: 'auth-mail',
          payload: { path: ['userId'], equals: account.id },
        },
      });
      assert.equal(messages, 0);
      return { email, id: account.id, cookie: await login(email, password) };
    }
    const seedCenter = (regionId: string) =>
      db.center.findFirstOrThrow({
        where: { regionId },
        orderBy: { name: 'asc' },
      });
    async function schedule(feeCentavos = 0, regionId = 'NCR', capacity = 1) {
      const center = await seedCenter(regionId);
      const now = Date.now();
      const exam = await db.exam.create({
        data: {
          level: 'SUBPROFESSIONAL',
          title: 'Integration examination',
          description: 'Synthetic scenario',
          published: true,
          opensAt: new Date(now - 60000),
          closesAt: new Date(now + 86400000),
          feeCentavos,
          paymentMethods: feeCentavos ? ['GCASH'] : [],
          holdMinutes: 60,
          policy: {},
        },
      });
      return db.schedule.create({
        data: {
          examId: exam.id,
          centerId: center.id,
          date: new Date(now + 172800000),
          inventory: { create: { capacity } },
        },
      });
    }
    async function draft(cookie: string, scheduleId: string) {
      const result = await browser(
        '/applications',
        'POST',
        { scheduleId },
        cookie,
      );
      assert.equal(result.status, 201, JSON.stringify(result.body));
      const draftId = result.body.id;
      const duplicate = await browser(
        '/applications',
        'POST',
        { scheduleId },
        cookie,
      );
      assert.equal(duplicate.body.id, draftId);
      const saved = await browser(
        '/applications/' + draftId,
        'PATCH',
        {
          details: {
            birthplace: 'Quezon City',
            sex: 'Prefer not to say',
            civilStatus: 'Single',
            citizenship: 'Filipino',
            address: 'Sample address',
            region: 'NCR',
            province: 'NCR-MMD',
            city: 'QC',
            barangay: 'DIL',
            zip: '1101',
            education: 'Undergraduate',
            employment: 'Student',
            answers: {},
          },
        },
        cookie,
      );
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      return draftId;
    }
    const submit = (
      draftId: string,
      cookie: string,
      key: string,
      admission?: string,
    ) =>
      browser(
        '/applications/' + draftId + '/submit',
        'POST',
        declarations,
        cookie,
        {
          'Idempotency-Key': key,
          ...(admission ? { 'X-Admission-Token': admission } : {}),
        },
      );
    try {
      const [a, b] = await Promise.all([user(), user()]);
      await t.test(
        'registered applicants can sign in and use their account',
        async () => {
          const response = await browser(
            '/auth/me',
            'GET',
            undefined,
            a.cookie,
          );
          assert.equal(response.status, 200);
          assert.equal(response.body.email, a.email);
          assert.equal(
            (await browser('/auth/me', 'GET', undefined, a.cookie)).status,
            200,
          );
        },
      );

      await t.test(
        'sessions require origin, rotate once and revoke on logout',
        async () => {
          const cookie = await login(a.email, password);
          assert.equal(
            (await browser('/auth/me', 'GET', undefined, cookie)).status,
            200,
          );
          assert.equal(
            (
              await browser('/auth/logout', 'POST', undefined, cookie, {
                Origin: 'https://another.example',
              })
            ).status,
            403,
          );
          const fresh = await browser(
            '/auth/refresh',
            'POST',
            undefined,
            cookie,
          );
          assert.equal(fresh.status, 201);
          assert.equal(
            (await browser('/auth/refresh', 'POST', undefined, cookie)).status,
            401,
          );
          assert.equal(
            (await browser('/auth/logout', 'POST', undefined, fresh.cookie))
              .status,
            201,
          );
          assert.equal(
            (await browser('/auth/me', 'GET', undefined, fresh.cookie)).status,
            401,
          );
        },
      );
      await t.test(
        'load-test mode accepts a draft with a required unfinished upload',
        async (scenario) => {
          const previous = process.env.SKIP_DOCUMENT_UPLOADS;
          scenario.after(() => {
            if (previous === undefined) delete process.env.SKIP_DOCUMENT_UPLOADS;
            else process.env.SKIP_DOCUMENT_UPLOADS = previous;
          });
          process.env.SKIP_DOCUMENT_UPLOADS = 'false';
          const event = await schedule();
          const draftId = await draft(a.cookie, event.id);
          const requirement = await db.requirement.create({
            data: {
              examId: event.examId,
              kind: 'PHOTO',
              label: 'Photograph',
              mimeTypes: ['image/png'],
              maxBytes: 4000,
            },
          });
          const upload = () =>
            browser(
              '/documents/upload',
              'POST',
              {
                applicationId: draftId,
                requirementId: requirement.id,
                name: 'test.png',
                mime: 'image/png',
                bytes: 68,
              },
              a.cookie,
            );
          const details = () =>
            browser('/applications/' + draftId, 'GET', undefined, a.cookie);
          assert.equal((await details()).body.documentUploadsEnabled, true);
          assert.equal((await upload()).status, 201);
          const key = id();
          assert.equal((await submit(draftId, a.cookie, key)).status, 422);
          process.env.SKIP_DOCUMENT_UPLOADS = 'true';
          assert.equal((await details()).body.documentUploadsEnabled, false);
          assert.equal((await upload()).status, 403);
          assert.equal((await submit(draftId, a.cookie, key)).status, 201);
          assert.equal((await details()).body.documents[0].status, 'UPLOADING');
          assert.ok(
            (await db.application.findUniqueOrThrow({ where: { id: draftId } }))
              .submittedAt,
          );
        },
      );
      await t.test(
        'concurrent last-slot requests commit exactly one application and replay it',
        async () => {
          const event = await schedule();
          const [draftA, draftB] = await Promise.all([
            draft(a.cookie, event.id),
            draft(b.cookie, event.id),
          ]);
          const keyA = id(),
            keyB = id();
          const results = await Promise.all([
            submit(draftA, a.cookie, keyA),
            submit(draftB, b.cookie, keyB),
          ]);
          assert.deepEqual(results.map((v) => v.status).sort(), [201, 409]);
          const winner =
            results[0].status === 201
              ? { who: a, draftId: draftA, key: keyA, result: results[0] }
              : { who: b, draftId: draftB, key: keyB, result: results[1] };
          const other = winner.who.id === a.id ? b : a;
          assert.deepEqual(
            (await submit(winner.draftId, winner.who.cookie, winner.key)).body,
            winner.result.body,
          );
          assert.equal(
            (
              await browser(
                '/applications/' + winner.draftId,
                'GET',
                undefined,
                other.cookie,
              )
            ).status,
            404,
          );
          assert.equal(
            (await browser('/admin/applications', 'GET', undefined, a.cookie))
              .status,
            403,
          );
          assert.equal(
            (
              await db.inventory.findUniqueOrThrow({
                where: { scheduleId: event.id },
              })
            ).allocated,
            1,
          );
          assert.equal(
            await db.statusHistory.count({
              where: { applicationId: winner.draftId },
            }),
            1,
          );
          await db.reservation.update({
            where: { applicationId: winner.draftId },
            data: { expiresAt: new Date(0) },
          });
          await expireHolds();
          assert.equal(
            (
              await db.inventory.findUniqueOrThrow({
                where: { scheduleId: event.id },
              })
            ).allocated,
            0,
          );
          assert.equal(
            (
              await db.application.findUniqueOrThrow({
                where: { id: winner.draftId },
              })
            ).status,
            'EXPIRED',
          );
        },
      );
      await t.test(
        'regional review is scoped and corrections reopen the same application',
        async () => {
          const [remote, local, staff, admin] = await Promise.all([
            schedule(0, 'VII'),
            schedule(),
            login('reviewer@examdesk.test'),
            login('admin@examdesk.test'),
          ]);
          const remoteId = await draft(a.cookie, remote.id),
            localId = await draft(a.cookie, local.id);
          assert.equal((await submit(remoteId, a.cookie, id())).status, 201);
          assert.equal((await submit(localId, a.cookie, id())).status, 201);
          assert.equal(
            (
              await browser(
                '/admin/applications/' + remoteId,
                'GET',
                undefined,
                staff,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await browser(
                '/admin/applications/' + remoteId,
                'GET',
                undefined,
                admin,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await browser(
                '/admin/applications/' + localId,
                'PATCH',
                { status: 'FOR_CORRECTION', remarks: 'Correct the occupation' },
                staff,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await browser(
                '/applications/' + localId,
                'PATCH',
                { details: { occupation: 'Assistant' } },
                a.cookie,
              )
            ).status,
            200,
          );
          assert.equal((await submit(localId, a.cookie, id())).status, 201);
          assert.equal(
            (
              await browser(
                '/admin/applications/' + localId,
                'PATCH',
                { status: 'APPROVED' },
                staff,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await db.reservation.findUniqueOrThrow({
                where: { applicationId: localId },
              })
            ).state,
            'CONFIRMED',
          );
          const room = await db.room.findFirstOrThrow({
            where: { centerId: local.centerId },
          });
          const assigned = await browser(
            '/exam-operations/assign',
            'POST',
            {
              applicationId: localId,
              roomId: room.id,
              seat: Math.floor(Math.random() * 100) + 1,
            },
            admin,
          );
          assert.equal(assigned.status, 201, JSON.stringify(assigned.body));
          const pdf = await fetch(base + '/exam-operations/permit/' + localId, {
            headers: { Cookie: a.cookie },
          });
          assert.equal(pdf.status, 200);
          assert.equal((await pdf.text()).slice(0, 4), '%PDF');
          const permit = await db.permit.findUniqueOrThrow({
            where: { applicationId: localId },
          });
          const digest = createHmac('sha256', secret('PERMIT_SECRET'))
            .update(permit.nonce)
            .digest('base64url');
          const token = permit.nonce + '.' + digest;
          const proctor = await login('proctor@examdesk.test');
          const verify =
            '/exam-operations/verify?token=' + encodeURIComponent(token);
          assert.equal(
            (await browser(verify, 'GET', undefined, a.cookie)).status,
            403,
          );
          assert.equal(
            (await browser(verify, 'GET', undefined, proctor)).body.seat,
            (
              await db.assignment.findUniqueOrThrow({
                where: { applicationId: localId },
              })
            ).seat,
          );
          const checkIn = (present: boolean, identityChecked: boolean) =>
            browser(
              '/exam-operations/attendance',
              'POST',
              { token, present, identityChecked },
              proctor,
            );
          assert.equal((await checkIn(true, false)).status, 400);
          assert.equal((await checkIn(true, true)).status, 409);
          // Move this synthetic examination inside the check-in window.
          await db.schedule.update({
            where: { id: local.id },
            data: { date: new Date(Date.now() + 3600000) },
          });
          const first = await checkIn(true, true),
            replay = await checkIn(true, true);
          assert.equal(first.status, 201);
          assert.deepEqual(replay.body, first.body);
          assert.equal((await checkIn(false, true)).status, 409);
          assert.equal(
            (await db.application.findUniqueOrThrow({ where: { id: localId } }))
              .status,
            'COMPLETED',
          );

          for (const format of ['csv', 'xlsx', 'pdf']) {
            const exported = await fetch(
              base + '/admin/reports/applicants/' + format,
              { headers: { Cookie: admin } },
            );
            assert.equal(exported.status, 200);
            assert((await exported.arrayBuffer()).byteLength > 30);
          }
        },
      );
      await t.test(
        'signed payment reconciles exactly once and rejects bad signatures',
        async () => {
          const event = await schedule(50000),
            draftId = await draft(a.cookie, event.id);
          assert.equal(
            (await submit(draftId, a.cookie, id())).body.status,
            'AWAITING_PAYMENT',
          );
          const checkout = await browser(
            '/payments/start',
            'POST',
            { applicationId: draftId, method: 'GCASH' },
            a.cookie,
          );
          assert.equal(checkout.status, 201, JSON.stringify(checkout.body));
          const data = {
            reference: checkout.body.payment.reference,
            receipt: 'validated-receipt-' + id(),
            amount: 50000,
            currency: 'PHP',
          };
          const time = String(Math.floor(Date.now() / 1000));
          const send = (value: string) =>
            browser('/payments/webhook', 'POST', data, undefined, {
              'X-Payment-Time': time,
              'X-Payment-Signature': value,
            });
          assert.equal((await send('0'.repeat(64))).status, 401);
          const sig = signature(
            Buffer.from(JSON.stringify(data)),
            time,
            secret('PAYMENT_WEBHOOK_SECRET'),
          );
          const replies = await Promise.all([send(sig), send(sig)]);
          assert.deepEqual(
            replies.map((v) => v.body.state),
            ['PAID', 'PAID'],
          );
          assert.equal(
            await db.payment.count({
              where: { applicationId: draftId, state: 'PAID' },
            }),
            1,
          );
          assert.equal(
            await db.statusHistory.count({
              where: { applicationId: draftId, to: 'SUBMITTED' },
            }),
            1,
          );
        },
      );
      await t.test(
        'waiting room rejects unadmitted submissions and isolates tokens by session',
        async () => {
          process.env.WAITING_ROOM = 'true';
          try {
            const event = await schedule(),
              draftId = await draft(a.cookie, event.id);
            assert.equal((await submit(draftId, a.cookie, id())).status, 429);
            const admitted = await browser(
              '/waiting-room',
              'POST',
              undefined,
              a.cookie,
            );
            assert.equal(admitted.status, 201);
            assert(admitted.body.token);
            const reissued = await browser(
              '/waiting-room',
              'POST',
              undefined,
              a.cookie,
            );
            assert.equal(reissued.body.position, 0);
            const secondSession = await login(a.email, password);
            assert.equal(
              (await submit(draftId, secondSession, id(), admitted.body.token))
                .status,
              429,
            );
            assert.equal(
              (await submit(draftId, a.cookie, id(), reissued.body.token))
                .status,
              201,
            );
          } finally {
            process.env.WAITING_ROOM = 'false';
          }
        },
      );
      await t.test(
        'validates signed document grants and ownership',
        { skip: !process.env.S3_ENDPOINT },
        async () => {
          const event = await schedule(),
            draftId = await draft(a.cookie, event.id);
          const requirement = await db.requirement.create({
            data: {
              examId: event.examId,
              label: 'Photo',
              kind: 'PHOTO',
              mimeTypes: ['image/png'],
              maxBytes: 1024,
            },
          });
          const data = Buffer.from(developmentPng, 'base64');
          const grant = await browser(
            '/documents/upload',
            'POST',
            {
              applicationId: draftId,
              requirementId: requirement.id,
              name: 'photo.png',
              mime: 'image/png',
              bytes: data.length,
            },
            a.cookie,
          );
          assert.equal(grant.status, 201);
          assert.equal(
            (
              await browser(
                '/documents/' + grant.body.id + '/complete',
                'POST',
                undefined,
                b.cookie,
              )
            ).status,
            404,
          );
          const put = await fetch(grant.body.url, {
            method: 'PUT',
            headers: { 'Content-Type': 'image/png' },
            body: data,
          });
          assert(put.ok, await put.text());
          assert.equal(
            (
              await browser(
                '/documents/' + grant.body.id + '/complete',
                'POST',
                undefined,
                a.cookie,
              )
            ).body.status,
            'PENDING',
          );
          assert.equal(
            (
              await browser(
                '/documents/' + grant.body.id,
                'GET',
                undefined,
                a.cookie,
              )
            ).status,
            404,
          );
        },
      );
    } finally {
      await app.close();
      await db.$disconnect();
      redis.disconnect();
    }
  },
);
