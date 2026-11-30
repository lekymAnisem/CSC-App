import 'dotenv/config';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import Redis from 'ioredis';
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import type { Request } from 'express';
import { z } from 'zod';

export const production = process.env.NODE_ENV === 'production';
export const filingOnly = !production && process.env.FILING_ONLY === 'true';
export const emailVerificationRequired = () => false;
export const documentUploadsEnabled = () =>
  process.env.SKIP_DOCUMENT_UPLOADS !== 'true' ||
  (production && process.env.ALLOW_SYNTHETIC_LOAD_FIXTURES !== 'true');
export function env(key: string, fallback?: string): string {
  const value = process.env[key] || fallback;
  if (!value) throw new Error(`Missing configuration: ${key}`);
  return value;
}
export const origin = () =>
  new URL(env('APP_ORIGIN', 'http://localhost:5173')).origin;
const databaseUrl = env(
  'DATABASE_URL',
  production ? undefined : 'postgresql://examdesk@127.0.0.1:5432/examdesk',
);
const cacheUrl = env('REDIS_URL', 'redis://127.0.0.1:6379');
if (
  production &&
  (new URL(databaseUrl).searchParams.get('sslmode') !== 'verify-full' ||
    (process.env.REDIS_URL && new URL(cacheUrl).protocol !== 'rediss:'))
) {
  throw new Error(
    'Production requires verified PostgreSQL TLS and encrypted Redis',
  );
}
export const db = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: databaseUrl,
    max: Number(env('DATABASE_POOL_SIZE', '10')),
    connectionTimeoutMillis: 3000,
  }),
});
export const redis = new Redis(cacheUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
  ...(cacheUrl.startsWith('rediss:')
    ? { tls: { servername: new URL(cacheUrl).hostname } }
    : {}),
});
export const sha = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const random = () => randomBytes(32).toString('base64url');
export const uuid = z.uuid();
export function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success)
    throw new BadRequestException({
      message: result.error.issues.map((i) =>
        [i.path.join('.'), i.message].filter(Boolean).join(' — '),
      ),
    });
  return result.data;
}
export function secret(key: string): string {
  const value = env(
    key,
    production
      ? undefined
      : `local-only-development-secret-change-before-deployment-${key}`,
  );
  if (value.length < 32) throw new Error(`Secret too short: ${key}`);
  return value;
}
export function sign(
  user: string,
  session: string,
  kind: 'access' | 'refresh',
  nonce?: string,
  version = 0,
  role = 'APPLICANT',
) {
  return jwt.sign(
    { sid: session, kind, nonce, version, role },
    secret(kind === 'access' ? 'ACCESS_SECRET' : 'REFRESH_SECRET'),
    {
      algorithm: 'HS256',
      subject: user,
      issuer: 'examdesk',
      audience: kind,
      expiresIn: kind === 'access' ? '10m' : '7d',
    },
  );
}
export function verify(token: string, kind: 'access' | 'refresh') {
  try {
    const value = jwt.verify(
      token,
      secret(kind === 'access' ? 'ACCESS_SECRET' : 'REFRESH_SECRET'),
      { algorithms: ['HS256'], issuer: 'examdesk', audience: kind },
    );
    if (
      typeof value === 'string' ||
      !value.sub ||
      typeof value.sid !== 'string' ||
      value.kind !== kind ||
      !Number.isSafeInteger(value.version)
    )
      throw new Error();
    return {
      id: value.sub,
      sid: value.sid,
      nonce: value.nonce as string | undefined,
      version: value.version as number,
      role: value.role as string | undefined,
    };
  } catch {
    throw new UnauthorizedException('Sign in to continue');
  }
}
export const roles: Record<string, string[]> = {
  SUPER_ADMIN: [
    'catalog',
    'review',
    'finance',
    'coordinate',
    'attendance',
    'support',
    'audit',
    'reports',
    'users',
  ],
  REGIONAL_ADMIN: ['catalog', 'review', 'coordinate', 'reports'],
  REVIEWER: ['review'],
  FINANCE: ['finance', 'reports'],
  COORDINATOR: ['coordinate', 'reports'],
  PROCTOR: ['attendance'],
  SUPPORT: ['support'],
  AUDITOR: ['audit', 'reports'],
  APPLICANT: [],
};
export type Actor = {
  id: string;
  email: string;
  roleId: string;
  regionId: string | null;
  regional: boolean;
  permissions: string[];
  sid: string;
};
export const Current = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<Request & { actor: Actor }>().actor,
);
export const Public = () => SetMetadata('public', true);
export const Permission = (permission: string) =>
  SetMetadata('permission', permission);
export const QueueAccess = () => SetMetadata('queue-access', true);
@Injectable()
export class Access implements CanActivate {
  constructor(private readonly metadata: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.metadata.getAllAndOverride('public', targets)) return true;
    const req = ctx.switchToHttp().getRequest<Request & { actor: Actor }>();
    const token = verify(req.cookies?.access, 'access');
    if (!(await redis.get(`session:${token.id}:${token.sid}`)))
      throw new UnauthorizedException('Session expired');
    if (this.metadata.getAllAndOverride('queue-access', targets)) {
      if (token.role !== 'APPLICANT') throw new ForbiddenException();
      // Admission alone carries no authority to mutate an application. Submission loads the live account.
      req.actor = {
        id: token.id,
        sid: token.sid,
        email: '',
        roleId: 'APPLICANT',
        regionId: null,
        regional: false,
        permissions: [],
      };
      return true;
    }
    const user = await db.user.findUnique({
      where: { id: token.id },
      select: {
        id: true,
        email: true,
        roleId: true,
        regionId: true,
        verifiedAt: true,
        mfaSecret: true,
        sessionVersion: true,
        role: { include: { grants: true } },
      },
    });
    if (
      !user ||
      token.version !== user.sessionVersion ||
      (production && user.roleId !== 'APPLICANT' && !user.mfaSecret)
    )
      throw new UnauthorizedException('Account unavailable');
    const permissions = user.role.grants.map((grant) => grant.permissionId);
    req.actor = {
      id: user.id,
      email: user.email,
      roleId: user.roleId,
      regionId: user.regionId,
      regional: user.role.regional,
      permissions,
      sid: token.sid,
    };
    const required = this.metadata.getAllAndOverride<string>(
      'permission',
      targets,
    );
    if (
      required &&
      (!permissions.includes(required) ||
        (user.role.regional && !user.regionId))
    )
      throw new ForbiddenException();
    return true;
  }
}
export function regionFilter(actor: Actor): Prisma.CenterWhereInput {
  if (!actor.regional) return {};
  if (!actor.regionId) throw new ForbiddenException();
  return { regionId: actor.regionId };
}
export async function rate(key: string, limit: number, seconds: number) {
  const count = (await redis.eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
    1,
    `rate:${key}`,
    seconds,
  )) as number;
  if (count > limit)
    throw new HttpException('Too many requests. Try again later.', 429);
}
export function audit(
  tx: Prisma.TransactionClient,
  actorId: string | null,
  action: string,
  target: string,
) {
  return tx.audit.create({ data: { actorId, action, target } });
}
export async function notify(
  tx: Prisma.TransactionClient,
  userId: string,
  title: string,
  message: string,
  dedupeKey?: string,
) {
  if (!dedupeKey) {
    const notice = await tx.notification.create({
      data: { userId, title, message },
    });
    if (!filingOnly)
      await tx.outbox.create({
        data: { kind: 'notice', payload: { id: notice.id } },
      });
    return;
  }
  const id = randomUUID();
  const inserted = await tx.notification.createMany({
    data: { id, userId, title, message, dedupeKey },
    skipDuplicates: true,
  });
  if (inserted.count && !filingOnly)
    await tx.outbox.create({ data: { kind: 'notice', payload: { id } } });
}
export function lockApplication(tx: Prisma.TransactionClient, id: string) {
  return tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${id}::uuid FOR UPDATE`;
}
