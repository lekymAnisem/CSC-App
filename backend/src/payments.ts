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
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { JsonBody } from './openapi';
import {
  Actor,
  Current,
  Permission,
  Public,
  audit,
  db,
  env,
  lockApplication,
  notify,
  parse,
  production,
  regionFilter,
  secret,
  uuid,
} from './platform';
import { applicant, changeStatus } from './applications';
import { methods } from './catalog';

function paymentUrl(reference: string, method: string, amount: number) {
  const url = new URL(env('PAYMENT_CHECKOUT_URL'));
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Invalid checkout origin');
  url.searchParams.set('reference', reference);
  url.searchParams.set('method', method);
  url.searchParams.set('amount_centavos', String(amount));
  return url.toString();
}
export function signature(body: Buffer, time: string, key: string) {
  return createHmac('sha256', key)
    .update(time + '.')
    .update(body)
    .digest('hex');
}
export function validSignature(
  body: Buffer,
  time: string,
  sig: string,
  key: string,
  now = Date.now(),
) {
  if (
    !/^\d{10}$/.test(time) ||
    !/^\w{64}$/.test(sig) ||
    Math.abs(now / 1000 - Number(time)) > 300 ||
    !/^[a-f0-9]+$/.test(sig)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(signature(body, time, key)),
    Buffer.from(sig),
  );
}
const receiptSchema = z.object({
  reference: z.string().regex(/^PAY-[A-F0-9]{24}$/),
  receipt: z.string().trim().min(6).max(100),
  amount: z.number().int().positive(),
  currency: z.literal('PHP'),
});
type Receipt = z.infer<typeof receiptSchema>;
async function settle(
  tx: Prisma.TransactionClient,
  input: Receipt,
  actor: Actor | null,
  channel: 'gateway' | 'manual' | 'sandbox',
) {
  const lookup = await tx.payment.findFirst({
    where: {
      reference: input.reference,
      application: actor ? { schedule: { center: regionFilter(actor) } } : {},
    },
  });
  if (!lookup) throw new NotFoundException('Payment reference not found');
  if (
    (channel === 'manual' && lookup.method !== 'OVER_THE_COUNTER') ||
    (channel === 'gateway' && lookup.method === 'OVER_THE_COUNTER')
  )
    throw new ForbiddenException();
  await lockApplication(tx, lookup.applicationId);
  const payment = await tx.payment.findUniqueOrThrow({
    where: { reference: input.reference },
    include: { application: { include: { reservation: true, exam: true } } },
  });
  const app = payment.application;
  if (payment.amount !== input.amount)
    throw new ConflictException('Amount does not match');
  if (
    ['PAID', 'RECONCILIATION_REQUIRED'].includes(payment.state) &&
    payment.receipt === input.receipt
  )
    return { state: payment.state };
  if (payment.state !== 'PENDING')
    throw new ConflictException('Payment has already been reconciled');
  const validHold =
    app.reservation?.state === 'HELD' && app.reservation.expiresAt > new Date();
  if (
    !validHold ||
    !['AWAITING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(app.status)
  ) {
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        state: 'RECONCILIATION_REQUIRED',
        receipt: input.receipt,
        paidAt: new Date(),
      },
    });
    await audit(
      tx,
      actor?.id ?? null,
      'PAYMENT_REQUIRES_RECONCILIATION',
      payment.id,
    );
    return { state: 'RECONCILIATION_REQUIRED' };
  }
  await tx.payment.update({
    where: { id: payment.id },
    data: { state: 'PAID', receipt: input.receipt, paidAt: new Date() },
  });
  await changeStatus(
    tx,
    app,
    app.exam.paymentTiming === 'AFTER_REVIEW' ? 'APPROVED' : 'SUBMITTED',
    actor?.id ?? null,
  );
  await audit(tx, actor?.id ?? null, 'PAYMENT_RECONCILED', payment.id);
  await notify(
    tx,
    app.applicantId,
    'Payment confirmed',
    `Payment ${payment.reference} has been reconciled.`,
  );
  return { state: 'PAID' };
}
function reconcile(
  input: Receipt,
  actor: Actor | null,
  channel: 'gateway' | 'manual' | 'sandbox',
) {
  return db
    .$transaction((tx) => settle(tx, input, actor, channel))
    .catch((error) => {
      if (error?.code === 'P2002')
        throw new ConflictException('Payment receipt has already been used');
      throw error;
    });
}
@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  @Post('start')
  async begin(@Current() actor: Actor, @Body() body: unknown) {
    applicant(actor);
    const input = parse(
      z.object({ applicationId: uuid, method: methods }),
      body,
    );
    const mock = !production && process.env.MOCK_PAYMENTS === 'true';
    return db.$transaction(async (tx) => {
      await lockApplication(tx, input.applicationId);
      const app = await tx.application.findFirst({
        where: { id: input.applicationId, applicantId: actor.id },
        include: { exam: true, reservation: true },
      });
      if (!app) throw new NotFoundException();
      if (
        !['AWAITING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(app.status) ||
        !app.feeCentavos ||
        app.reservation?.state !== 'HELD' ||
        app.reservation.expiresAt <= new Date()
      )
        throw new ConflictException(
          'An active payable reservation is required',
        );
      if (!app.exam.paymentMethods.includes(input.method))
        throw new BadRequestException('Payment method unavailable');
      if (
        !mock &&
        input.method !== 'OVER_THE_COUNTER' &&
        !process.env.PAYMENT_CHECKOUT_URL
      )
        throw new ConflictException('Online checkout is unavailable');
      const existing = await tx.payment.findFirst({
        where: { applicationId: app.id, state: 'PENDING' },
      });
      if (existing && existing.method !== input.method)
        throw new ConflictException(
          'Continue using the existing payment method',
        );
      const payment =
        existing ??
        (await tx.payment.create({
          data: {
            applicationId: app.id,
            amount: app.feeCentavos,
            method: input.method,
            reference: `PAY-${randomBytes(12).toString('hex').toUpperCase()}`,
          },
        }));
      if (!existing && app.status === 'AWAITING_PAYMENT')
        await changeStatus(tx, app, 'PAYMENT_VERIFICATION', actor.id);
      const checkoutUrl =
        !mock && payment.method !== 'OVER_THE_COUNTER'
          ? paymentUrl(payment.reference, payment.method, payment.amount)
          : undefined;
      return { payment, checkoutUrl, sandbox: mock };
    });
  }
  @Public()
  @Post('webhook')
  @JsonBody(receiptSchema)
  @ApiHeader({
    name: 'X-Payment-Time',
    required: true,
    description: 'Unix time in seconds',
  })
  @ApiHeader({
    name: 'X-Payment-Signature',
    required: true,
    description: 'Lowercase hex HMAC-SHA256',
  })
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-payment-time') time: string,
    @Headers('x-payment-signature') sig: string,
    @Body() body: unknown,
  ) {
    if (
      !req.rawBody ||
      !validSignature(
        req.rawBody,
        time ?? '',
        sig ?? '',
        secret('PAYMENT_WEBHOOK_SECRET'),
      )
    )
      throw new UnauthorizedException('Invalid payment signature');
    return reconcile(parse(receiptSchema, body), null, 'gateway');
  }
  @Post('sandbox')
  async sandbox(@Current() actor: Actor, @Body() body: unknown) {
    applicant(actor);
    if (production || process.env.MOCK_PAYMENTS !== 'true')
      throw new NotFoundException();
    const { reference } = parse(receiptSchema.pick({ reference: true }), body);
    const payment = await db.payment.findFirst({
      where: { reference, application: { applicantId: actor.id } },
    });
    if (!payment) throw new NotFoundException();
    return reconcile(
      {
        reference,
        amount: payment.amount,
        currency: 'PHP',
        receipt: `sandbox-${payment.id}`,
      },
      null,
      'sandbox',
    );
  }
  @Permission('finance')
  @Post('reconcile')
  manual(@Current() actor: Actor, @Body() body: unknown) {
    return reconcile(parse(receiptSchema, body), actor, 'manual');
  }
  @Permission('finance')
  @Get('transactions')
  transactions(@Current() actor: Actor) {
    return db.payment.findMany({
      where: { application: { schedule: { center: regionFilter(actor) } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}
