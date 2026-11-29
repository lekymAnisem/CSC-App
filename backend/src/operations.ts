import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import writeExcel from 'write-excel-file/node';
import PDF from 'pdfkit';
import QR from 'qrcode';
import type { Response } from 'express';
import { z } from 'zod';
import {
  Actor,
  Current,
  Permission,
  audit,
  db,
  env,
  lockApplication,
  notify,
  origin,
  parse,
  regionFilter,
  secret,
  uuid,
} from './platform';
import { changeStatus } from './applications';
import { getClean } from './documents';

const line = z.string().trim().min(1).max(180);
const long = z.string().trim().min(1).max(3000);
const manila = (date: Date) =>
  date.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'long',
    timeStyle: 'short',
  });
function qrToken(nonce: string) {
  return (
    nonce +
    '.' +
    createHmac('sha256', secret('PERMIT_SECRET'))
      .update(nonce)
      .digest('base64url')
  );
}
const attendanceToken = z.string().regex(/^[a-f0-9-]{36}\.[a-zA-Z0-9_-]{43}$/);
function verifyQr(token: string) {
  const nonce = token.split('.')[0];
  if (!timingSafeEqual(Buffer.from(token), Buffer.from(qrToken(nonce))))
    throw new NotFoundException('Permit QR is invalid');
  return nonce;
}
const permitInclude = {
  assignment: {
    include: {
      room: true,
      attendance: true,
      schedule: { include: { center: true } },
      application: {
        include: { applicant: { include: { profile: true } }, exam: true },
      },
    },
  },
} as const;

@Controller('exam-operations')
export class OperationsController {
  @Permission('coordinate')
  @Get('approved')
  approved(@Current() actor: Actor) {
    return db.application.findMany({
      where: { status: 'APPROVED', schedule: { center: regionFilter(actor) } },
      select: {
        id: true,
        reference: true,
        exam: { select: { title: true } },
        schedule: { include: { center: { include: { rooms: true } } } },
      },
      take: 100,
    });
  }
  @Permission('coordinate')
  @Post('assign')
  async assign(@Current() actor: Actor, @Body() body: unknown) {
    const { applicationId, roomId, seat } = parse(
      z.object({
        applicationId: uuid,
        roomId: uuid,
        seat: z.number().int().positive(),
      }),
      body,
    );
    return db
      .$transaction(async (tx) => {
        await lockApplication(tx, applicationId);
        await tx.$queryRaw`SELECT s.id FROM "Schedule" s JOIN "Application" a ON a."scheduleId"=s.id WHERE a.id=${applicationId}::uuid FOR SHARE OF s`;
        const app = await tx.application.findFirst({
          where: {
            id: applicationId,
            status: 'APPROVED',
            schedule: { center: regionFilter(actor) },
          },
          include: { schedule: true },
        });
        if (!app || app.schedule.date <= new Date())
          throw new NotFoundException('Approved application unavailable');
        const room = await tx.room.findFirst({
          where: { id: roomId, centerId: app.schedule.centerId },
        });
        if (!room || seat > room.capacity)
          throw new ConflictException(
            'Room or seat is outside the schedule capacity',
          );
        await tx.assignment.create({
          data: {
            applicationId,
            scheduleId: app.scheduleId,
            roomId,
            seat,
            startsAt: app.schedule.date,
            permit: { create: { nonce: randomUUID() } },
          },
        });
        await changeStatus(tx, app, 'EXAMINATION_SCHEDULED', actor.id);
        await notify(
          tx,
          app.applicantId,
          'Examination permit available',
          `Download the permit for ${app.reference} from your dashboard.`,
        );
        return { ok: true };
      })
      .catch((error) => {
        if (error?.code === 'P2002')
          throw new ConflictException('Seat already assigned');
        throw error;
      });
  }
  @Get('permit/:id')
  async permit(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Res() res: Response,
  ) {
    const id = parse(uuid, raw);
    const permit = await db.permit.findFirst({
      where: {
        applicationId: id,
        assignment: {
          application: {
            applicantId: actor.id,
            status: { in: ['EXAMINATION_SCHEDULED', 'COMPLETED'] },
          },
        },
      },
      include: permitInclude,
    });
    if (!permit) throw new NotFoundException();
    const { assignment } = permit,
      app = assignment.application,
      profile = app.applicant.profile;
    const picture = await db.document.findFirst({
      where: {
        applicationId: id,
        status: 'VERIFIED',
        requirement: { kind: 'PHOTO' },
        mime: { in: ['image/png', 'image/jpeg'] },
      },
      orderBy: { createdAt: 'desc' },
    });
    const object = picture?.cleanKey ? await getClean(picture.cleanKey) : null;
    const photo = object?.Body
      ? Buffer.from(await object.Body.transformToByteArray())
      : null;
    const qr = await QR.toBuffer(
      `${origin()}/staff/attendance?permit=${qrToken(permit.nonce)}`,
    );
    const pdf = new PDF({ size: 'A4', margin: 55 });
    res.type('application/pdf').attachment(`${app.reference}.pdf`);
    pdf.pipe(res);
    pdf.fillColor('#12294a').fontSize(25).text('Examination permit');
    pdf.moveDown().fontSize(12).fillColor('#222');
    if (photo) {
      try {
        pdf.image(photo, 415, 100, { fit: [110, 115] });
      } catch {
        pdf.text('Applicant photo could not be rendered');
      }
    }
    pdf.text(
      [
        profile?.firstName,
        profile?.middleName,
        profile?.lastName,
        profile?.suffix,
      ]
        .filter(Boolean)
        .join(' '),
      { width: 340 },
    );
    pdf.text(app.reference).text(app.exam.title, { width: 340 }).moveDown();
    pdf.text(manila(assignment.schedule.date) + ' PHT', { width: 340 });
    pdf
      .text(assignment.schedule.center.name, { width: 340 })
      .text(assignment.schedule.center.address, { width: 340 });
    pdf
      .text(
        `${assignment.room.building} / ${assignment.room.name} / Seat ${assignment.seat}`,
        { width: 340 },
      )
      .moveDown();
    pdf
      .text(
        app.exam.instructions ||
          'Present this permit and your original identification at check-in.',
      )
      .moveDown();
    pdf.image(qr, { width: 105 });
    pdf.end();
    await audit(db, actor.id, 'PERMIT_DOWNLOAD', id);
  }
  @Permission('attendance')
  @Get('verify')
  async verify(@Current() actor: Actor, @Query('token') raw: string) {
    const permit = await this.findPermit(actor, raw);
    const app = permit.assignment.application,
      profile = app.applicant.profile;
    await audit(db, actor.id, 'PERMIT_VERIFY', app.id);
    return {
      reference: app.reference,
      name: [
        profile?.firstName,
        profile?.middleName,
        profile?.lastName,
        profile?.suffix,
      ]
        .filter(Boolean)
        .join(' '),
      schedule: permit.assignment.schedule.date,
      room: permit.assignment.room.name,
      seat: permit.assignment.seat,
      present: permit.assignment.attendance?.present,
    };
  }
  @Permission('attendance')
  @Post('attendance')
  async attendance(@Current() actor: Actor, @Body() body: unknown) {
    const input = parse(
      z
        .object({
          token: attendanceToken,
          present: z.boolean(),
          identityChecked: z.boolean(),
        })
        .refine(
          (v) => !v.present || v.identityChecked,
          'Confirm identity before check-in',
        ),
      body,
    );
    const permit = await this.findPermit(actor, input.token);
    return db.$transaction(async (tx) => {
      await lockApplication(tx, permit.applicationId);
      const app = await tx.application.findUniqueOrThrow({
        where: { id: permit.applicationId },
      });
      if (!['EXAMINATION_SCHEDULED', 'COMPLETED'].includes(app.status))
        throw new ConflictException('Permit is inactive');
      if (Date.now() < permit.assignment.schedule.date.getTime() - 2 * 3600000)
        throw new ConflictException('Check-in has not opened');
      const previous = await tx.attendance.findUnique({
        where: { applicationId: app.id },
      });
      if (previous) {
        if (previous.present === input.present) return previous;
        throw new ConflictException('Attendance is already recorded');
      }
      const record = await tx.attendance.create({
        data: {
          applicationId: app.id,
          present: input.present,
          actorId: actor.id,
        },
      });
      if (app.status === 'EXAMINATION_SCHEDULED')
        await changeStatus(tx, app, 'COMPLETED', actor.id);
      await audit(tx, actor.id, 'ATTENDANCE_RECORD', app.id);
      return record;
    });
  }
  private async findPermit(actor: Actor, raw: string) {
    const nonce = verifyQr(parse(attendanceToken, raw));
    const permit = await db.permit.findFirst({
      where: {
        nonce,
        assignment: {
          room: actor.roleId === 'PROCTOR' ? { examinerId: actor.id } : {},
          schedule: { center: regionFilter(actor) },
          application: {
            status: { in: ['EXAMINATION_SCHEDULED', 'COMPLETED'] },
          },
        },
      },
      include: permitInclude,
    });
    if (!permit)
      throw new NotFoundException('Permit unavailable in your assignment');
    return permit;
  }
}

function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
const reportType = z.enum([
  'applicants',
  'rooms',
  'regional',
  'professional',
  'subprofessional',
  'payments',
  'attendance',
  'daily',
  'capacity',
]);
type Report = z.infer<typeof reportType>;
async function report(
  actor: Actor,
  type: Report,
  page = 1,
): Promise<{
  headers: string[];
  rows: (string | number)[][];
  nextPage?: number;
}> {
  const pagination = { take: 1001, skip: (page - 1) * 1000 };
  const pageOf = <T>(rows: T[], map: (record: T) => (string | number)[]) => ({
    rows: rows.slice(0, 1000).map(map),
    nextPage: rows.length > 1000 ? page + 1 : undefined,
  });
  const center = regionFilter(actor),
    scope = { schedule: { center } };
  if (type === 'capacity') {
    const records = await db.inventory.findMany({
      where: scope,
      include: { schedule: { include: { center: true, exam: true } } },
      ...pagination,
      orderBy: { scheduleId: 'asc' },
    });
    return {
      headers: ['Center', 'Examination', 'Date', 'Capacity', 'Remaining'],
      ...pageOf(records, (v) => [
        v.schedule.center.name,
        v.schedule.exam.title,
        manila(v.schedule.date),
        v.capacity,
        v.capacity - v.allocated,
      ]),
    };
  }
  if (type === 'payments') {
    if (
      !actor.permissions.includes('finance') &&
      !actor.permissions.includes('audit')
    )
      throw new ForbiddenException();
    const records = await db.payment.findMany({
      where: { application: scope },
      select: {
        reference: true,
        amount: true,
        state: true,
        method: true,
        createdAt: true,
      },
      ...pagination,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return {
      headers: ['Reference', 'PHP centavos', 'Status', 'Method', 'Created'],
      ...pageOf(records, (v) => [
        v.reference,
        v.amount,
        v.state,
        v.method,
        manila(v.createdAt),
      ]),
    };
  }
  if (type === 'attendance' || type === 'rooms') {
    const records = await db.assignment.findMany({
      where: scope,
      include: { room: true, application: true, attendance: true },
      ...pagination,
      orderBy: [{ roomId: 'asc' }, { seat: 'asc' }, { applicationId: 'asc' }],
    });
    return {
      headers: ['Reference', 'Building', 'Room', 'Seat', 'Attendance'],
      ...pageOf(records, (v) => [
        v.application.reference,
        v.room.building,
        v.room.name,
        v.seat,
        v.attendance
          ? v.attendance.present
            ? 'Present'
            : 'Absent'
          : 'Unrecorded',
      ]),
    };
  }
  const where: Prisma.ApplicationWhereInput = {
    ...scope,
    submittedAt: { not: null },
    ...(type === 'professional' || type === 'subprofessional'
      ? {
          exam: {
            level: type === 'professional' ? 'PROFESSIONAL' : 'SUBPROFESSIONAL',
          },
        }
      : {}),
  };
  if (type === 'regional' || type === 'daily') {
    const region = actor.regional ? actor.regionId : null;
    const rows =
      type === 'regional'
        ? await db.$queryRaw<
            { group: string; count: number }[]
          >`SELECT r.name AS "group",count(*)::int AS count FROM "Application" a JOIN "Schedule" s ON s.id=a."scheduleId" JOIN "Center" c ON c.id=s."centerId" JOIN "Region" r ON r.id=c."regionId" WHERE a."submittedAt" IS NOT NULL AND (${region}::text IS NULL OR r.id=${region}) GROUP BY r.name ORDER BY r.name`
        : await db.$queryRaw<
            { group: string; count: number }[]
          >`SELECT to_char(a."submittedAt"+interval '8 hours','YYYY-MM-DD') AS "group",count(*)::int AS count FROM "Application" a JOIN "Schedule" s ON s.id=a."scheduleId" JOIN "Center" c ON c.id=s."centerId" WHERE a."submittedAt" IS NOT NULL AND (${region}::text IS NULL OR c."regionId"=${region}) GROUP BY 1 ORDER BY 1 DESC`;
    return {
      headers: [type === 'regional' ? 'Region' : 'Date (PHT)', 'Applications'],
      rows: rows.map((v) => [v.group, v.count]),
    };
  }
  const identified =
    actor.permissions.includes('review') ||
    actor.permissions.includes('coordinate');
  const records = await db.application.findMany({
    where,
    orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
    ...pagination,
    include: {
      exam: true,
      schedule: { include: { center: true } },
      applicant: {
        select: { profile: { select: { firstName: true, lastName: true } } },
      },
    },
  });
  return {
    headers: [
      'Reference',
      'Examination',
      'Center',
      'Status',
      'Submitted',
      ...(identified ? ['Applicant'] : []),
    ],
    ...pageOf(records, (v) => [
      v.reference,
      v.exam.title,
      v.schedule.center.name,
      v.status,
      manila(v.submittedAt!),
      ...(identified
        ? [
            [
              v.applicant.profile?.firstName,
              v.applicant.profile?.lastName,
            ].join(' '),
          ]
        : []),
    ]),
  };
}
@Controller('admin/reports')
export class ReportsController {
  @Permission('reports')
  @Get('dashboard')
  async dashboard(@Current() actor: Actor) {
    const center = regionFilter(actor),
      scope = { schedule: { center } },
      where = { ...scope, submittedAt: { not: null } };
    const region = actor.regional ? actor.regionId : null;
    const [
      statuses,
      capacity,
      registered,
      levels,
      regions,
      centers,
      trends,
      payments,
    ] = await Promise.all([
      db.application.groupBy({ by: ['status'], where, _count: { _all: true } }),
      db.inventory.aggregate({
        where: {
          schedule: {
            center,
            exam: {
              published: true,
              suspended: false,
              opensAt: { lte: new Date() },
              closesAt: { gt: new Date() },
            },
            date: { gt: new Date() },
          },
        },
        _sum: { capacity: true, allocated: true },
      }),
      db.user.count({
        where: {
          roleId: 'APPLICANT',
          ...(actor.regional ? { applications: { some: scope } } : {}),
        },
      }),
      db.$queryRaw<
        { label: string; count: number }[]
      >`SELECT e.level::text AS label,count(*)::int AS count FROM "Application" a JOIN "Exam" e ON e.id=a."examId" JOIN "Schedule" s ON s.id=a."scheduleId" JOIN "Center" c ON c.id=s."centerId" WHERE a."submittedAt" IS NOT NULL AND (${region}::text IS NULL OR c."regionId"=${region}) GROUP BY 1`,
      report(actor, 'regional'),
      db.$queryRaw<
        { label: string; count: number }[]
      >`SELECT c.name AS label,count(*)::int AS count FROM "Application" a JOIN "Schedule" s ON s.id=a."scheduleId" JOIN "Center" c ON c.id=s."centerId" WHERE a."submittedAt" IS NOT NULL AND (${region}::text IS NULL OR c."regionId"=${region}) GROUP BY c.name ORDER BY 2 DESC LIMIT 20`,
      db.$queryRaw<
        { label: string; count: number }[]
      >`SELECT to_char(date_trunc('hour',a."submittedAt")+interval '8 hours','YYYY-MM-DD HH24:00') AS label,count(*)::int AS count FROM "Application" a JOIN "Schedule" s ON s.id=a."scheduleId" JOIN "Center" c ON c.id=s."centerId" WHERE a."submittedAt">now()-interval '7 days' AND (${region}::text IS NULL OR c."regionId"=${region}) GROUP BY 1 ORDER BY 1`,
      db.payment.groupBy({
        by: ['state'],
        where: { application: scope },
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);
    return {
      statuses,
      capacity: (capacity._sum.capacity ?? 0) - (capacity._sum.allocated ?? 0),
      registered,
      levels,
      regions: regions.rows,
      centers,
      trends,
      payments,
    };
  }
  @Permission('reports')
  @Get(':type/:format')
  async export(
    @Current() actor: Actor,
    @Param('type') raw: string,
    @Param('format') rawFormat: string,
    @Query('page') rawPage: string,
    @Res() res: Response,
  ) {
    const type = parse(reportType, raw),
      format = parse(z.enum(['csv', 'xlsx', 'pdf']), rawFormat);
    const page = parse(
      z.coerce.number().int().min(1).max(1000).default(1),
      rawPage,
    );
    const { headers, rows, nextPage } = await report(actor, type, page);
    if (nextPage) res.set('X-Next-Page', String(nextPage));
    await audit(db, actor.id, 'REPORT_EXPORT', type);
    res.attachment(`${type}-page-${page}.${format}`);
    if (format === 'csv') {
      res
        .type('text/csv')
        .send(
          '\uFEFF' +
            [headers, ...rows]
              .map((row) => row.map(csvCell).join(','))
              .join('\r\n'),
        );
      return;
    }
    if (format === 'xlsx') {
      const buffer = await writeExcel(
        [
          headers.map((value) => ({ value, fontWeight: 'bold' as const })),
          ...rows,
        ],
        { buffer: true, sheet: type },
      );
      res
        .type(
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        .send(buffer);
      return;
    }
    const pdf = new PDF({ margin: 45 });
    pdf.pipe(res);
    pdf
      .fontSize(20)
      .text(type[0].toUpperCase() + type.slice(1))
      .moveDown();
    pdf.fontSize(9);
    for (const row of rows)
      pdf
        .text(row.map((cell, i) => `${headers[i]}: ${cell}`).join('  |  '))
        .moveDown(0.4);
    pdf.end();
  }
}
@Controller()
export class CommunicationController {
  @Get('notifications')
  notifications(@Current() actor: Actor) {
    return db.notification.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  @Patch('notifications/:id')
  async read(@Current() actor: Actor, @Param('id') raw: string) {
    return db.notification.updateMany({
      where: { id: parse(uuid, raw), userId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
  }
  @Get('tickets')
  tickets(@Current() actor: Actor) {
    return db.ticket.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  @Post('tickets')
  async createTicket(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(z.object({ subject: line, message: long }), body);
    if (
      (await db.ticket.count({
        where: { userId: actor.id, status: 'OPEN' },
      })) >= 10
    )
      throw new ConflictException('You have ten open tickets');
    return db.ticket.create({ data: { ...data, userId: actor.id } });
  }
  @Permission('support')
  @Get('admin/tickets')
  support(@Current() actor: Actor) {
    return db.ticket.findMany({
      where: actor.regional
        ? {
            user: {
              applications: {
                some: { schedule: { center: regionFilter(actor) } },
              },
            },
          }
        : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  @Permission('support')
  @Patch('admin/tickets/:id')
  respond(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, raw),
      data = parse(
        z.object({ response: long, status: z.enum(['OPEN', 'RESOLVED']) }),
        body,
      );
    return db.$transaction(async (tx) => {
      const ticket = await tx.ticket.findFirstOrThrow({
        where: {
          id,
          ...(actor.regional
            ? {
                user: {
                  applications: {
                    some: { schedule: { center: regionFilter(actor) } },
                  },
                },
              }
            : {}),
        },
      });
      await tx.ticket.update({ where: { id }, data });
      await notify(
        tx,
        ticket.userId,
        'Support response',
        'A staff member responded to your support ticket.',
      );
      await audit(tx, actor.id, 'TICKET_RESPONSE', id);
      return { ok: true };
    });
  }
  @Permission('audit')
  @Get('admin/audit')
  async logs(@Current() actor: Actor) {
    if (actor.regional) throw new ForbiddenException();
    const rows = await db.audit.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => ({ ...row, id: row.id.toString() }));
  }
}
