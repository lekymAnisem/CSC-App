import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  Actor,
  Current,
  Permission,
  audit,
  db,
  documentUploadsEnabled,
  lockApplication,
  parse,
  regionFilter,
  uuid,
} from './platform';
import { changeStatus, latestDocuments } from './applications';

const status = z.enum([
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'FOR_CORRECTION',
  'AWAITING_PAYMENT',
  'PAYMENT_VERIFICATION',
  'APPROVED',
  'REJECTED',
  'EXAMINATION_SCHEDULED',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
]);
const reviewInput = z
  .object({
    status: z.enum(['UNDER_REVIEW', 'FOR_CORRECTION', 'APPROVED', 'REJECTED']),
    remarks: z.string().trim().max(1000).optional(),
  })
  .refine(
    (v) =>
      !['FOR_CORRECTION', 'REJECTED'].includes(v.status) || Boolean(v.remarks),
    'A reason is required',
  );
async function review(
  actor: Actor,
  id: string,
  data: z.infer<typeof reviewInput>,
) {
  return db.$transaction(async (tx) => {
    await lockApplication(tx, id);
    const app = await tx.application.findFirst({
      where: {
        id,
        schedule: { center: regionFilter(actor) },
        status: { in: ['SUBMITTED', 'UNDER_REVIEW'] },
      },
      include: {
        exam: { include: { requirements: true } },
        payments: true,
        documents: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      },
    });
    if (!app)
      throw new NotFoundException('Application is unavailable for review');
    if (data.status === 'APPROVED') {
      const docs = latestDocuments(app.documents);
      if (
        documentUploadsEnabled() &&
        (app.exam.requirements.some(
          (req) =>
            req.required &&
            !docs.some(
              (doc) =>
                doc.requirementId === req.id && doc.status === 'VERIFIED',
            ),
        ) ||
          docs.some((doc) => doc.status !== 'VERIFIED'))
      )
        throw new ConflictException(
          'Verify every uploaded requirement before approval',
        );
      if (app.feeCentavos && !app.payments.some((p) => p.state === 'PAID')) {
        if (app.exam.paymentTiming === 'AFTER_REVIEW')
          return changeStatus(
            tx,
            app,
            'AWAITING_PAYMENT',
            actor.id,
            data.remarks,
          );
        throw new ConflictException(
          'Payment must be reconciled before approval',
        );
      }
    }
    return changeStatus(tx, app, data.status, actor.id, data.remarks);
  });
}
@Controller('admin/applications')
export class ReviewController {
  @Get()
  @Permission('review')
  async list(@Current() actor: Actor, @Query() raw: unknown) {
    const query = parse(
      z.object({
        page: z.coerce.number().int().min(1).max(10000).default(1),
        search: z.string().trim().max(100).optional(),
        status: status.optional(),
      }),
      raw,
    );
    const where: Prisma.ApplicationWhereInput = {
      status: query.status ?? { not: 'DRAFT' },
      schedule: { center: regionFilter(actor) },
      submittedAt: { not: null },
      ...(query.search
        ? { reference: { contains: query.search, mode: 'insensitive' } }
        : {}),
    };
    const [rows, total] = await db.$transaction([
      db.application.findMany({
        where,
        select: {
          id: true,
          reference: true,
          status: true,
          submittedAt: true,
          exam: { select: { title: true, level: true } },
          schedule: {
            select: {
              date: true,
              center: { select: { name: true, regionId: true } },
            },
          },
        },
        skip: (query.page - 1) * 25,
        take: 25,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      }),
      db.application.count({ where }),
    ]);
    return { rows, total, page: query.page };
  }
  @Get(':id')
  @Permission('review')
  async detail(@Current() actor: Actor, @Param('id') raw: string) {
    const id = parse(uuid, raw);
    const app = await db.application.findFirst({
      where: {
        id,
        submittedAt: { not: null },
        schedule: { center: regionFilter(actor) },
      },
      include: {
        exam: { include: { requirements: true } },
        schedule: { include: { center: true } },
        reservation: true,
        applicant: { select: { email: true, profile: true } },
        documents: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            name: true,
            requirementId: true,
            status: true,
            remarks: true,
          },
        },
        history: {
          orderBy: { createdAt: 'desc' },
          select: {
            from: true,
            to: true,
            remarks: true,
            internal: true,
            createdAt: true,
          },
        },
        payments: { select: { reference: true, state: true, amount: true } },
        assignment: { include: { room: true } },
      },
    });
    if (!app) throw new NotFoundException();
    await audit(db, actor.id, 'REVIEW_APPLICATION_VIEW', id);
    return { ...app, documents: latestDocuments(app.documents) };
  }
  @Patch(':id')
  @Permission('review')
  status(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    return review(actor, parse(uuid, raw), parse(reviewInput, body));
  }
  @Post('bulk')
  @Permission('review')
  async bulk(@Current() actor: Actor, @Body() body: unknown) {
    const { ids } = parse(
      z.object({ ids: z.array(uuid).min(1).max(25) }),
      body,
    );
    const results = [];
    for (const id of new Set(ids)) {
      try {
        await review(actor, id, { status: 'UNDER_REVIEW' });
        results.push({ id, ok: true });
      } catch (error) {
        if (
          !(
            error instanceof NotFoundException ||
            error instanceof ConflictException
          )
        )
          throw error;
        results.push({
          id,
          ok: false,
          message: 'Application cannot move to review',
        });
      }
    }
    return results;
  }
  @Post(':id/internal-note')
  @Permission('review')
  async note(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, raw);
    const { remarks } = parse(
      z.object({ remarks: z.string().trim().min(1).max(1000) }),
      body,
    );
    return db.$transaction(async (tx) => {
      await lockApplication(tx, id);
      const app = await tx.application.findFirstOrThrow({
        where: {
          id,
          submittedAt: { not: null },
          schedule: { center: regionFilter(actor) },
        },
      });
      await tx.statusHistory.create({
        data: {
          applicationId: id,
          actorId: actor.id,
          from: app.status,
          to: app.status,
          remarks,
          internal: true,
        },
      });
      await audit(tx, actor.id, 'REVIEW_INTERNAL_NOTE', id);
      return { ok: true };
    });
  }
  @Patch(':id/documents/:documentId')
  @Permission('review')
  async document(
    @Current() actor: Actor,
    @Param('id') raw: string,
    @Param('documentId') docRaw: string,
    @Body() body: unknown,
  ) {
    const id = parse(uuid, raw),
      documentId = parse(uuid, docRaw);
    const data = parse(
      z
        .object({
          status: z.enum(['VERIFIED', 'REJECTED']),
          remarks: z.string().trim().min(1).max(500).optional(),
        })
        .refine(
          (v) => v.status !== 'REJECTED' || v.remarks,
          'Provide a correction reason',
        ),
      body,
    );
    return db.$transaction(async (tx) => {
      await lockApplication(tx, id);
      const app = await tx.application.findFirst({
        where: {
          id,
          schedule: { center: regionFilter(actor) },
          status: { in: ['SUBMITTED', 'UNDER_REVIEW'] },
        },
        include: {
          documents: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
        },
      });
      const doc =
        app &&
        latestDocuments(app.documents).find(
          (d) => d.id === documentId && d.cleanKey,
        );
      if (!doc)
        throw new NotFoundException('Current scanned document is unavailable');
      await tx.document.update({ where: { id: documentId }, data });
      await audit(tx, actor.id, `DOCUMENT_${data.status}`, documentId);
      return { ok: true };
    });
  }
}
