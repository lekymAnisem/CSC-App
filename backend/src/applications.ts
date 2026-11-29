import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Application, Prisma, Status } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  Actor,
  Current,
  audit,
  db,
  documentUploadsEnabled,
  lockApplication,
  notify,
  parse,
  rate,
  uuid,
} from './platform';
import { ApiCookieAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { JsonBody } from './openapi';
import { admission } from './waiting';

const draftInput = z.object({ scheduleId: uuid });
const declarationInput = z.object({
  declaration: z.literal(true),
  privacy: z.literal(true),
  terms: z.literal(true),
});
const field = z.string().trim().min(1).max(180);
const optional = z.string().trim().max(180).optional();
export const policySchema = z.object({
  minimumAge: z.number().int().min(0).max(120).optional(),
  citizenships: z.array(field).max(20).default([]),
  questions: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
        label: field,
        expected: z.boolean().optional(),
      }),
    )
    .max(20)
    .default([])
    .refine(
      (questions) =>
        new Set(questions.map((q) => q.id)).size === questions.length,
      'Question identifiers must be unique',
    ),
  requiredEducation: z
    .array(
      z.enum([
        'school',
        'course',
        'graduated',
        'employer',
        'occupation',
        'previousExam',
      ]),
    )
    .default([]),
});
export const detailsSchema = z.object({
  birthplace: field,
  sex: field,
  civilStatus: field,
  citizenship: field,
  address: field,
  region: field,
  province: field,
  city: field,
  barangay: field,
  zip: z.string().regex(/^\d{4}$/),
  education: field,
  school: optional,
  course: optional,
  graduated: optional,
  employment: field,
  employer: optional,
  occupation: optional,
  previousExam: optional,
  answers: z
    .record(z.string().max(40), z.boolean())
    .refine((v) => Object.keys(v).length <= 20)
    .default({}),
});
export const transitions: Record<Status, readonly Status[]> = {
  DRAFT: ['SUBMITTED', 'AWAITING_PAYMENT', 'CANCELLED'],
  SUBMITTED: [
    'UNDER_REVIEW',
    'FOR_CORRECTION',
    'APPROVED',
    'REJECTED',
    'AWAITING_PAYMENT',
    'CANCELLED',
    'EXPIRED',
  ],
  UNDER_REVIEW: [
    'FOR_CORRECTION',
    'APPROVED',
    'REJECTED',
    'AWAITING_PAYMENT',
    'CANCELLED',
    'EXPIRED',
  ],
  FOR_CORRECTION: ['SUBMITTED', 'CANCELLED', 'EXPIRED'],
  AWAITING_PAYMENT: [
    'PAYMENT_VERIFICATION',
    'SUBMITTED',
    'APPROVED',
    'CANCELLED',
    'EXPIRED',
  ],
  PAYMENT_VERIFICATION: [
    'SUBMITTED',
    'APPROVED',
    'AWAITING_PAYMENT',
    'CANCELLED',
    'EXPIRED',
  ],
  APPROVED: ['EXAMINATION_SCHEDULED', 'CANCELLED'],
  REJECTED: [],
  EXAMINATION_SCHEDULED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};
export function ageAt(birth: Date, date: Date) {
  const local = new Date(date.getTime() + 8 * 3600000);
  const birthdayPending =
    local.getUTCMonth() < birth.getUTCMonth() ||
    (local.getUTCMonth() === birth.getUTCMonth() &&
      local.getUTCDate() < birth.getUTCDate());
  return (
    local.getUTCFullYear() - birth.getUTCFullYear() - Number(birthdayPending)
  );
}
export async function changeStatus(
  tx: Prisma.TransactionClient,
  app: Application,
  to: Status,
  actor: string | null,
  remarks?: string,
  internal = false,
) {
  if (!transitions[app.status].includes(to))
    throw new ConflictException('This status change is unavailable');
  if (['CANCELLED', 'REJECTED', 'EXPIRED'].includes(to)) {
    const released = await tx.reservation.updateMany({
      where: { applicationId: app.id, state: { in: ['HELD', 'CONFIRMED'] } },
      data: { state: 'RELEASED' },
    });
    if (released.count)
      await tx.inventory.update({
        where: { scheduleId: app.scheduleId },
        data: { allocated: { decrement: 1 } },
      });
  }
  if (to === 'APPROVED') {
    const now = new Date();
    const hold = await tx.reservation.updateMany({
      where: { applicationId: app.id, state: 'HELD', expiresAt: { gt: now } },
      data: { state: 'CONFIRMED' },
    });
    if (!hold.count)
      throw new ConflictException('The slot reservation has expired');
  }
  const updated = await tx.application.update({
    where: { id: app.id },
    data: { status: to },
  });
  await tx.statusHistory.create({
    data: {
      applicationId: app.id,
      actorId: actor,
      from: app.status,
      to,
      remarks,
      internal,
    },
  });
  await audit(tx, actor, `APPLICATION_${to}`, app.id);
  const label = to.toLowerCase().replaceAll('_', ' ');
  await notify(
    tx,
    app.applicantId,
    'Application update',
    `Application ${app.reference} is now ${label}.`,
  );
  return updated;
}
export async function expireHolds() {
  const overdue = await db.reservation.findMany({
    where: { state: 'HELD', expiresAt: { lte: new Date() } },
    take: 100,
    orderBy: { expiresAt: 'asc' },
  });
  for (const item of overdue)
    await db.$transaction(async (tx) => {
      await lockApplication(tx, item.applicationId);
      const current = await tx.reservation.findUnique({
        where: { applicationId: item.applicationId },
        include: { application: true },
      });
      if (current?.state === 'HELD' && current.expiresAt <= new Date())
        await changeStatus(tx, current.application, 'EXPIRED', null);
    });
}
export function applicant(actor: Actor) {
  if (actor.roleId !== 'APPLICANT') throw new ForbiddenException();
}
export function latestDocuments<T extends { requirementId: string }>(
  rows: T[],
) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.requirementId)) return false;
    seen.add(row.requirementId);
    return true;
  });
}
const publicSchedule = {
  include: { inventory: true, center: { include: { region: true } } },
} as const;
const applicantView = {
  exam: { include: { requirements: true } },
  schedule: publicSchedule,
  reservation: true,
  documents: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      requirementId: true,
      name: true,
      status: true,
      remarks: true,
      createdAt: true,
    },
  },
  history: {
    where: { internal: false },
    orderBy: { createdAt: 'desc' },
    select: { from: true, to: true, remarks: true, createdAt: true },
  },
  payments: {
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      reference: true,
      method: true,
      amount: true,
      state: true,
      paidAt: true,
    },
  },
  assignment: {
    include: {
      room: { select: { building: true, name: true } },
      permit: { select: { issuedAt: true } },
      attendance: { select: { present: true } },
    },
  },
} satisfies Prisma.ApplicationInclude;

@ApiTags('Applicant applications')
@ApiCookieAuth()
@Controller('applications')
export class ApplicationsController {
  @Get()
  list(@Current() actor: Actor) {
    applicant(actor);
    return db.application.findMany({
      where: { applicantId: actor.id },
      include: applicantView,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
  @Get(':id')
  async get(@Current() actor: Actor, @Param('id') raw: string) {
    applicant(actor);
    const app = await db.application.findFirst({
      where: { id: parse(uuid, raw), applicantId: actor.id },
      include: applicantView,
    });
    if (!app) throw new NotFoundException();
    return { ...app, documentUploadsEnabled: documentUploadsEnabled() };
  }
  @Post()
  @JsonBody(draftInput)
  async draft(@Current() actor: Actor, @Body() body: unknown) {
    applicant(actor);
    const { scheduleId } = parse(draftInput, body);
    const schedule = await db.schedule.findFirst({
      where: {
        id: scheduleId,
        date: { gt: new Date() },
        exam: {
          published: true,
          suspended: false,
          opensAt: { lte: new Date() },
          closesAt: { gt: new Date() },
        },
      },
    });
    if (!schedule) throw new NotFoundException('This schedule is unavailable');
    return db.application.upsert({
      where: {
        applicantId_examId: { applicantId: actor.id, examId: schedule.examId },
      },
      update: {},
      create: {
        applicantId: actor.id,
        examId: schedule.examId,
        scheduleId,
        reference: `CSE-${randomBytes(10).toString('hex').toUpperCase()}`,
      },
    });
  }
  @Patch(':id')
  async save(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    applicant(actor);
    const id = parse(uuid, raw);
    const textFields = Object.fromEntries(
      Object.keys(detailsSchema.shape)
        .filter((key) => key !== 'answers')
        .map((key) => [key, z.string().trim().max(180).optional()]),
    );
    const draftDetails = z.object({
      ...textFields,
      answers: detailsSchema.shape.answers.optional(),
    });
    const data = parse(
      z.object({
        details: draftDetails.optional(),
        scheduleId: uuid.optional(),
      }),
      body,
    );
    return db.$transaction(async (tx) => {
      await lockApplication(tx, id);
      const app = await tx.application.findFirst({
        where: { id, applicantId: actor.id },
      });
      if (!app) throw new NotFoundException();
      if (!['DRAFT', 'FOR_CORRECTION'].includes(app.status))
        throw new ConflictException('Application is read-only');
      if (
        data.scheduleId &&
        (app.status !== 'DRAFT' ||
          !(await tx.schedule.findFirst({
            where: {
              id: data.scheduleId,
              examId: app.examId,
              date: { gt: new Date() },
            },
          })))
      )
        throw new BadRequestException(
          'Select an available schedule for this examination',
        );
      return tx.application.update({
        where: { id },
        data: {
          scheduleId: data.scheduleId,
          details: { ...(app.details as object), ...data.details },
        },
      });
    });
  }
  @Post(':id/submit')
  @JsonBody(declarationInput)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique UUID for this submission attempt. Reuse for a retry.',
  })
  @ApiHeader({
    name: 'X-Admission-Token',
    required: false,
    description: 'Signed token from the waiting room when enabled.',
  })
  async submit(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string,
    @Headers('x-admission-token') token?: string,
  ) {
    applicant(actor);
    const id = parse(uuid, raw),
      requestKey = parse(uuid, key);
    parse(declarationInput, body);
    const previous = await db.idempotency.findUnique({
      where: { userId_key: { userId: actor.id, key: requestKey } },
    });
    if (previous) {
      if (previous.target !== id)
        throw new ConflictException(
          'Submission key was used for another application',
        );
      return previous.result;
    }
    await rate(`submit:${actor.id}`, 20, 60);
    await admission(actor, id, token);
    return db
      .$transaction(async (tx) => {
        await lockApplication(tx, id);
        await tx.$queryRaw`SELECT s.id FROM "Schedule" s JOIN "Application" a ON a."scheduleId"=s.id WHERE a.id=${id}::uuid AND a."applicantId"=${actor.id}::uuid FOR SHARE OF s`;
        await tx.$queryRaw`SELECT e.id FROM "Exam" e JOIN "Application" a ON a."examId"=e.id WHERE a.id=${id}::uuid AND a."applicantId"=${actor.id}::uuid FOR SHARE OF e`;
        const app = await tx.application.findFirst({
          where: { id, applicantId: actor.id },
          include: {
            exam: { include: { requirements: true } },
            schedule: true,
            reservation: true,
            documents: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
            applicant: { include: { profile: true } },
          },
        });
        if (!app) throw new NotFoundException();
        const replay = await tx.idempotency.findUnique({
          where: { userId_key: { userId: actor.id, key: requestKey } },
        });
        if (replay) {
          if (replay.target !== id)
            throw new ConflictException(
              'Submission key was used for another application',
            );
          return replay.result;
        }
        if (!['DRAFT', 'FOR_CORRECTION'].includes(app.status))
          throw new ConflictException('Application has already been submitted');
        const now = new Date();
        if (
          app.schedule.date <= now ||
          (app.status === 'DRAFT' &&
            (!app.exam.published ||
              app.exam.suspended ||
              app.exam.opensAt > now ||
              app.exam.closesAt <= now))
        )
          throw new ConflictException('Applications are closed');
        const details = parse(detailsSchema, app.details);
        const address = await tx.address.findMany({
          where: {
            code: {
              in: [
                details.region,
                details.province,
                details.city,
                details.barangay,
              ],
            },
          },
        });
        const path = [
          details.region,
          details.province,
          details.city,
          details.barangay,
        ];
        if (
          !path.every((code, index) =>
            address.some(
              (a) =>
                a.code === code &&
                a.level === ['REGION', 'PROVINCE', 'CITY', 'BARANGAY'][index] &&
                a.parentCode === (path[index - 1] ?? null),
            ),
          )
        )
          throw new UnprocessableEntityException(
            'Select a valid residential address',
          );
        const profile = app.applicant.profile;
        if (!profile)
          throw new UnprocessableEntityException(
            'Complete your applicant profile',
          );
        const policy = parse(policySchema, app.exam.policy);
        if (
          policy.minimumAge !== undefined &&
          ageAt(profile.birthDate, app.schedule.date) < policy.minimumAge
        )
          throw new UnprocessableEntityException(
            'The configured minimum age is unmet',
          );
        if (
          policy.citizenships.length &&
          !policy.citizenships.some(
            (v) => v.toLowerCase() === details.citizenship.toLowerCase(),
          )
        )
          throw new UnprocessableEntityException(
            'The configured citizenship requirement is unmet',
          );
        if (policy.requiredEducation.some((name) => !details[name]))
          throw new UnprocessableEntityException(
            'Complete the required education and employment fields',
          );
        if (
          policy.questions.some(
            (q) => typeof details.answers[q.id] !== 'boolean',
          )
        )
          throw new UnprocessableEntityException(
            'Answer all eligibility questions',
          );
        if (documentUploadsEnabled()) {
          const documents = latestDocuments(app.documents);
          if (
            app.exam.requirements.some(
              (req) =>
                req.required &&
                !documents.some(
                  (doc) =>
                    doc.requirementId === req.id &&
                    ['CLEAN', 'VERIFIED'].includes(doc.status),
                ),
            ) ||
            documents.some((doc) => !['CLEAN', 'VERIFIED'].includes(doc.status))
          )
            throw new UnprocessableEntityException(
              'Finish uploading requirements and wait for document checks',
            );
        }
        if (app.status === 'DRAFT') {
          const allocated =
            await tx.$executeRaw`UPDATE "Inventory" SET allocated=allocated+1 WHERE "scheduleId"=${app.scheduleId}::uuid AND allocated<capacity`;
          if (!allocated)
            throw new ConflictException(
              'This schedule is full. Choose another testing schedule.',
            );
          const expiresAt = new Date(
            Math.min(
              now.getTime() + app.exam.holdMinutes * 60000,
              app.schedule.date.getTime(),
            ),
          );
          await tx.reservation.create({
            data: { applicationId: id, state: 'HELD', expiresAt },
          });
          await tx.profile.updateMany({
            where: { userId: actor.id, lockedAt: null },
            data: { lockedAt: now },
          });
        } else if (
          app.reservation?.state !== 'HELD' ||
          app.reservation.expiresAt <= now
        )
          throw new ConflictException('The slot reservation expired');
        const eligibilityConcern = policy.questions.some(
          (q) =>
            q.expected !== undefined && details.answers[q.id] !== q.expected,
        );
        const status =
          app.status === 'DRAFT' &&
          app.exam.feeCentavos > 0 &&
          app.exam.paymentTiming === 'BEFORE_REVIEW'
            ? 'AWAITING_PAYMENT'
            : 'SUBMITTED';
        const updated = await changeStatus(
          tx,
          app,
          status,
          actor.id,
          eligibilityConcern
            ? 'Eligibility response requires manual review'
            : undefined,
          eligibilityConcern,
        );
        const submittedAt = app.submittedAt ?? now;
        await tx.application.update({
          where: { id },
          data: {
            submittedAt,
            termsAt: now,
            feeCentavos: app.feeCentavos ?? app.exam.feeCentavos,
          },
        });
        const result = {
          id,
          reference: app.reference,
          status: updated.status,
          submittedAt: submittedAt.toISOString(),
        };
        await tx.idempotency.create({
          data: { userId: actor.id, key: requestKey, target: id, result },
        });
        return result;
      })
      .catch((error) => {
        if (error?.code === 'P2002')
          throw new ConflictException('Submission key has already been used');
        throw error;
      });
  }
  @Post(':id/cancel')
  async cancel(@Current() actor: Actor, @Param('id') raw: string) {
    applicant(actor);
    const id = parse(uuid, raw);
    return db.$transaction(async (tx) => {
      await lockApplication(tx, id);
      await tx.$queryRaw`SELECT s.id FROM "Schedule" s JOIN "Application" a ON a."scheduleId"=s.id WHERE a.id=${id}::uuid AND a."applicantId"=${actor.id}::uuid FOR SHARE OF s`;
      await tx.$queryRaw`SELECT e.id FROM "Exam" e JOIN "Application" a ON a."examId"=e.id WHERE a.id=${id}::uuid AND a."applicantId"=${actor.id}::uuid FOR SHARE OF e`;
      const app = await tx.application.findFirst({
        where: { id, applicantId: actor.id },
        include: { payments: true, reservation: true },
      });
      if (!app) throw new NotFoundException();
      if (
        app.payments.some((p) => p.state === 'PAID') ||
        app.reservation?.state === 'CONFIRMED'
      )
        throw new ConflictException('Contact support for cancellation');
      return changeStatus(tx, app, 'CANCELLED', actor.id);
    });
  }
}
