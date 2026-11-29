import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  Actor,
  Current,
  Permission,
  Public,
  audit,
  db,
  parse,
  regionFilter,
  uuid,
} from './platform';
import { policySchema } from './applications';
import { maxUpload, permittedMime } from './documents';

const label = z.string().trim().min(1).max(180);
const message = z.string().trim().min(1).max(5000);
const code = z.string().regex(/^[\w-]{1,32}$/);
const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
export const level = z.enum(['PROFESSIONAL', 'SUBPROFESSIONAL']);
export const methods = z.enum([
  'GCASH',
  'MAYA',
  'ONLINE_BANKING',
  'GATEWAY',
  'OVER_THE_COUNTER',
]);
const examInput = z
  .object({
    level,
    title: label,
    description: message,
    opensAt: instant,
    closesAt: instant,
    published: z.boolean().default(false),
    suspended: z.boolean().default(false),
    feeCentavos: z.number().int().min(0).max(10000000).default(0),
    holdMinutes: z.number().int().min(1).max(43200).default(60),
    paymentMethods: z.array(methods).max(5).default([]),
    paymentTiming: z
      .enum(['BEFORE_REVIEW', 'AFTER_REVIEW'])
      .default('BEFORE_REVIEW'),
    policy: policySchema.default({
      citizenships: [],
      questions: [],
      requiredEducation: [],
    }),
    instructions: z.string().max(5000).default(''),
  })
  .refine((v) => v.opensAt < v.closesAt, 'Opening must precede closing')
  .refine(
    (v) => !v.feeCentavos || v.paymentMethods.length > 0,
    'Select a payment method for paid examinations',
  );
const examInclude = {
  requirements: true,
  schedules: {
    orderBy: { date: 'asc' as const },
    include: { center: { include: { region: true } }, inventory: true },
  },
};

@Public()
@Controller('public')
export class CatalogController {
  @Get('exams')
  async exams() {
    const rows = await db.exam.findMany({
      where: {
        published: true,
        schedules: { some: { date: { gt: new Date() } } },
      },
      include: {
        ...examInclude,
        schedules: {
          ...examInclude.schedules,
          where: { date: { gt: new Date() } },
        },
      },
      orderBy: { opensAt: 'asc' },
      take: 100,
    });
    const now = new Date();
    return rows.map((exam) => ({
      ...exam,
      open: !exam.suspended && exam.opensAt <= now && exam.closesAt > now,
    }));
  }
  @Get('announcements')
  announcements() {
    return db.announcement.findMany({
      where: { publishedAt: { lte: new Date() } },
      orderBy: { publishedAt: 'desc' },
      take: 20,
    });
  }
  @Get('addresses')
  addresses(@Query('parent') raw?: string) {
    const parentCode = raw ? parse(code, raw) : null;
    return db.address.findMany({
      where: { parentCode },
      orderBy: { name: 'asc' },
      take: 300,
    });
  }
}

@Controller('admin/catalog')
export class ManageCatalogController {
  @Permission('catalog')
  @Get()
  async list(@Current() actor: Actor) {
    const center = regionFilter(actor);
    const [exams, regions, centers] = await Promise.all([
      db.exam.findMany({
        include: {
          ...examInclude,
          schedules: { ...examInclude.schedules, where: { center } },
        },
        orderBy: { opensAt: 'desc' },
        take: 100,
      }),
      db.region.findMany({
        where: actor.regional ? { id: actor.regionId! } : {},
        orderBy: { name: 'asc' },
      }),
      db.center.findMany({
        where: center,
        include: { region: true, rooms: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { exams, regions, centers };
  }
  @Permission('users')
  @Post('exam')
  createExam(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(examInput, body);
    return db.$transaction(async (tx) => {
      const exam = await tx.exam.create({ data });
      await audit(tx, actor.id, 'EXAM_CREATE', exam.id);
      return exam;
    });
  }
  @Permission('users')
  @Patch('exam/:id')
  changeExam(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, raw);
    const data = parse(
      z.object({
        published: z.boolean().optional(),
        suspended: z.boolean().optional(),
        instructions: z.string().max(5000).optional(),
        opensAt: instant.optional(),
        closesAt: instant.optional(),
        feeCentavos: z.number().int().min(0).max(10000000).optional(),
        holdMinutes: z.number().int().min(1).max(43200).optional(),
        paymentMethods: z.array(methods).max(5).optional(),
        paymentTiming: z.enum(['BEFORE_REVIEW', 'AFTER_REVIEW']).optional(),
        policy: policySchema.optional(),
      }),
      body,
    );
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Exam" WHERE id=${id}::uuid FOR UPDATE`;
      const exam = await tx.exam.findUniqueOrThrow({ where: { id } });
      if ((data.opensAt ?? exam.opensAt) >= (data.closesAt ?? exam.closesAt))
        throw new BadRequestException('Opening must precede closing');
      if (
        (data.feeCentavos ?? exam.feeCentavos) > 0 &&
        !(data.paymentMethods ?? exam.paymentMethods).length
      )
        throw new BadRequestException('Select a payment method');
      if (
        (data.feeCentavos !== undefined ||
          data.paymentMethods ||
          data.paymentTiming ||
          data.policy) &&
        (await tx.application.count({
          where: { examId: id, submittedAt: { not: null } },
        }))
      )
        throw new ConflictException(
          'Fee and eligibility configuration is locked after first submission',
        );
      if (
        data.published &&
        !(await tx.schedule.count({ where: { examId: id } }))
      )
        throw new BadRequestException(
          'Add an examination schedule before publishing',
        );
      if (
        data.closesAt &&
        (await tx.schedule.count({
          where: { examId: id, date: { lte: data.closesAt } },
        }))
      )
        throw new BadRequestException(
          'Closing must precede every examination schedule',
        );
      const updated = await tx.exam.update({ where: { id }, data });
      await audit(tx, actor.id, 'EXAM_UPDATE', id);
      return updated;
    });
  }
  @Permission('users')
  @Post('requirement')
  requirement(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(
      z.object({
        examId: uuid,
        label,
        kind: code,
        required: z.boolean(),
        mimeTypes: z.array(z.enum(permittedMime)).min(1).max(3),
        maxBytes: z.number().int().min(1).max(maxUpload),
      }),
      body,
    );
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Exam" WHERE id=${data.examId}::uuid FOR UPDATE`;
      const received = await tx.application.count({
        where: { examId: data.examId, submittedAt: { not: null } },
      });
      if (received)
        throw new ConflictException(
          'Requirements are locked after first submission',
        );
      const req = await tx.requirement.create({ data });
      await audit(tx, actor.id, 'REQUIREMENT_CREATE', req.id);
      return req;
    });
  }
  @Permission('users')
  @Post('region')
  region(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(z.object({ id: code, name: label }), body);
    return db.$transaction(async (tx) => {
      const record = await tx.region.create({ data });
      await audit(tx, actor.id, 'REGION_CREATE', record.id);
      return record;
    });
  }
  @Permission('users')
  @Post('addresses')
  address(@Current() actor: Actor, @Body() body: unknown) {
    const levels = ['REGION', 'PROVINCE', 'CITY', 'BARANGAY'] as const;
    const data = parse(
      z
        .array(
          z.object({
            code,
            parentCode: code.nullable(),
            level: z.enum(levels),
            name: label,
          }),
        )
        .min(1)
        .max(500),
      body,
    );
    return db.$transaction(async (tx) => {
      for (const address of data.sort(
        (a, b) => levels.indexOf(a.level) - levels.indexOf(b.level),
      )) {
        const expected = levels[levels.indexOf(address.level) - 1];
        const parent = address.parentCode
          ? await tx.address.findUnique({ where: { code: address.parentCode } })
          : null;
        if (expected ? parent?.level !== expected : address.parentCode !== null)
          throw new BadRequestException('Address parent is invalid');
        await tx.address.upsert({
          where: { code: address.code },
          create: address,
          update: { name: address.name },
        });
      }
      await audit(tx, actor.id, 'ADDRESS_IMPORT', 'addresses');
      return { count: data.length };
    });
  }
  @Permission('catalog')
  @Post('center')
  center(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(
      z.object({ regionId: code, name: label, address: label }),
      body,
    );
    const own = regionFilter(actor);
    if (own.regionId && own.regionId !== data.regionId)
      throw new BadRequestException('Select an assigned region');
    return db.$transaction(async (tx) => {
      const record = await tx.center.create({ data });
      await audit(tx, actor.id, 'CENTER_CREATE', record.id);
      return record;
    });
  }
  @Permission('catalog')
  @Post('room')
  room(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(
      z.object({
        centerId: uuid,
        name: label,
        building: label,
        capacity: z.number().int().min(1).max(2000),
        examinerId: uuid.optional(),
      }),
      body,
    );
    return db.$transaction(async (tx) => {
      const center = await tx.center.findFirstOrThrow({
        where: { id: data.centerId, ...regionFilter(actor) },
      });
      if (data.examinerId)
        await tx.user.findFirstOrThrow({
          where: {
            id: data.examinerId,
            regionId: center.regionId,
            roleId: 'PROCTOR',
          },
        });
      const record = await tx.room.create({ data });
      await audit(tx, actor.id, 'ROOM_CREATE', record.id);
      return record;
    });
  }
  @Permission('catalog')
  @Post('schedule')
  schedule(@Current() actor: Actor, @Body() body: unknown) {
    const { capacity, ...data } = parse(
      z.object({
        examId: uuid,
        centerId: uuid,
        date: instant,
        capacity: z.number().int().min(1).max(1000000),
      }),
      body,
    );
    if (data.date <= new Date())
      throw new BadRequestException('Schedule must be in the future');
    return db.$transaction(async (tx) => {
      await tx.center.findFirstOrThrow({
        where: { id: data.centerId, ...regionFilter(actor) },
      });
      const exam = await tx.exam.findUniqueOrThrow({
        where: { id: data.examId },
      });
      if (data.date <= exam.closesAt)
        throw new BadRequestException(
          'Examination must follow the filing window',
        );
      const schedule = await tx.schedule.create({
        data: { ...data, inventory: { create: { capacity } } },
      });
      await audit(tx, actor.id, 'SCHEDULE_CREATE', schedule.id);
      return schedule;
    });
  }
  @Permission('catalog')
  @Patch('schedule/:id')
  reviseSchedule(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, raw);
    const data = parse(
      z.object({
        date: instant.optional(),
        capacity: z.number().int().min(1).max(1000000).optional(),
      }),
      body,
    );
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Schedule" WHERE id=${id}::uuid FOR UPDATE`;
      const schedule = await tx.schedule.findFirstOrThrow({
        where: { id, center: regionFilter(actor) },
        include: { exam: true },
      });
      if (data.date) {
        if (
          schedule.date <= new Date() ||
          data.date <= new Date() ||
          data.date <= schedule.exam.closesAt
        )
          throw new BadRequestException(
            'Select a future date after the filing window',
          );
        if (
          await tx.assignment.count({
            where: { scheduleId: id, attendance: { isNot: null } },
          })
        )
          throw new ConflictException(
            'A schedule with recorded attendance cannot move',
          );
        await tx.schedule.update({ where: { id }, data: { date: data.date } });
        await tx.outbox.create({
          data: {
            kind: 'schedule',
            payload: { scheduleId: id, eventId: randomUUID() },
          },
        });
      }
      if (data.capacity !== undefined) {
        const changed = await tx.inventory.updateMany({
          where: { scheduleId: id, allocated: { lte: data.capacity } },
          data: { capacity: data.capacity },
        });
        if (!changed.count)
          throw new ConflictException(
            'Capacity cannot fall below current allocations',
          );
      }
      await audit(tx, actor.id, 'SCHEDULE_UPDATE', id);
      return { ok: true };
    });
  }
  @Permission('users')
  @Post('announcement')
  announcement(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(
      z.object({
        title: label,
        body: message,
        publishedAt: instant.optional(),
      }),
      body,
    );
    return db.$transaction(async (tx) => {
      const record = await tx.announcement.create({ data });
      await audit(tx, actor.id, 'ANNOUNCEMENT_CREATE', record.id);
      return record;
    });
  }
}
