import {
  Body,
  Controller,
  Get,
  Post,
  Patch,
  Req,
  Res,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import argon from 'argon2';
import { z } from 'zod';
import { JsonBody } from './openapi';
import {
  Actor,
  Current,
  Public,
  audit,
  db,
  emailVerificationRequired,
  env,
  origin,
  parse,
  production,
  random,
  rate,
  redis,
  secret,
  sha,
  sign,
  verify,
} from './platform';

const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
const password = z.string().min(12).max(128);
const name = z.string().trim().min(1).max(100);
const mobile = z.string().regex(/^\+?[0-9]{10,15}$/, 'Enter 10–15 digits');
const date = z.iso
  .date()
  .refine(
    (value) => value >= '1900-01-01' && new Date(value) <= new Date(),
    'Enter a valid birth date',
  );
const identity = z.object({
  firstName: name,
  middleName: z.string().trim().max(100).default(''),
  lastName: name,
  suffix: z.string().trim().max(20).default(''),
  mobile,
  birthDate: date,
});
const registration = identity
  .extend({
    email,
    password,
    confirmPassword: password,
    consent: z.literal(true),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords must match',
  });
const registrationInput = registration.safeExtend({
  bot: z.string().max(4096).optional(),
});
const loginInput = z.object({
  email,
  password: z.string().min(1).max(128),
  code: z.string().max(6).optional(),
});
const cookie = {
  httpOnly: true,
  secure: production,
  sameSite: 'strict' as const,
  path: '/',
};
const lifetime = 604800;
const sessionKey = (user: string, sid: string) => `session:${user}:${sid}`;
const argonOptions = {
  type: argon.argon2id,
  memoryCost: 32768,
  timeCost: 3,
  parallelism: 1,
} as const;
const dummyHash = argon.hash('unavailable-account', argonOptions);
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(bytes: Buffer) {
  const bits = [...bytes].map((n) => n.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) || [])
    .map((b) => alphabet[parseInt(b.padEnd(5, '0'), 2)])
    .join('');
}
export function totpMatches(encoded: string, code: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return false;
  const bits = [...encoded]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const bytes = Buffer.from(
    (bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)),
  );
  for (const offset of [-1, 0, 1]) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000) + offset));
    const hmac = createHmac('sha1', bytes).update(counter).digest();
    const index = hmac[hmac.length - 1] & 15;
    const expected = String(
      (hmac.readUInt32BE(index) & 0x7fffffff) % 1000000,
    ).padStart(6, '0');
    if (timingSafeEqual(Buffer.from(code), Buffer.from(expected))) return true;
  }
  return false;
}
function encryptionKey() {
  return createHash('sha256').update(secret('MFA_SECRET')).digest();
}
function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  return Buffer.concat([
    iv,
    cipher.update(value),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64url');
}
function decrypt(value: string) {
  const raw = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    raw.subarray(0, 12),
  );
  cipher.setAuthTag(raw.subarray(-16));
  return Buffer.concat([
    cipher.update(raw.subarray(12, -16)),
    cipher.final(),
  ]).toString();
}
async function challenge(userId: string, kind: 'verify' | 'reset') {
  const token = random();
  await db.$transaction(async (tx) => {
    await tx.accountToken.create({
      data: {
        hash: sha(token),
        userId,
        kind,
        expiresAt: new Date(
          Date.now() + (kind === 'verify' ? 86400000 : 1800000),
        ),
      },
    });
    await tx.outbox.create({
      data: { kind: 'auth-mail', payload: { userId, kind, token } },
    });
  });
}
async function bot(token: string | undefined) {
  const key = process.env.TURNSTILE_SECRET;
  if (!key && !production) return;
  if (!key || !token)
    throw new ForbiddenException('Complete the bot challenge');
  const response = await fetch(
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    {
      method: 'POST',
      body: new URLSearchParams({ secret: key, response: token }),
      signal: AbortSignal.timeout(3500),
    },
  );
  const result = (await response.json()) as {
    success?: boolean;
    hostname?: string;
  };
  if (
    !response.ok ||
    !result.success ||
    result.hostname !== new URL(origin()).hostname
  )
    throw new ForbiddenException('Bot challenge expired. Try again.');
}
function cookies(
  res: Response,
  id: string,
  sid: string,
  nonce: string,
  version: number,
  role: string,
) {
  res.cookie('access', sign(id, sid, 'access', undefined, version, role), {
    ...cookie,
    maxAge: 600000,
  });
  res.cookie('refresh', sign(id, sid, 'refresh', nonce, version, role), {
    ...cookie,
    maxAge: lifetime * 1000,
  });
}
async function start(res: Response, id: string, version: number, role: string) {
  const sid = random(),
    nonce = random();
  await redis.set(sessionKey(id, sid), sha(nonce), 'EX', lifetime);
  cookies(res, id, sid, nonce, version, role);
}
@Controller('auth')
export class AuthController {
  @Public()
  @Get('registration-policy')
  registrationPolicy() {
    return { requireEmailVerification: emailVerificationRequired() };
  }

  @Public()
  @Post('register')
  @JsonBody(registrationInput)
  async register(@Req() req: Request, @Body() body: unknown) {
    await rate(`register:${req.ip}`, 10, 3600);
    const data = parse(registrationInput, body);
    await bot(data.bot);
    const {
      email: address,
      password: plain,
      confirmPassword,
      consent,
      bot: token,
      birthDate,
      ...profile
    } = data;
    const existing = await db.user.findUnique({
      where: { email: address },
      select: { id: true },
    });
    if (!existing) {
      const hash = await argon.hash(plain, argonOptions);
      try {
        await db.user.create({
          data: {
            email: address,
            password: hash,
            verifiedAt: new Date(),
            consentAt: new Date(),
            profile: { create: { ...profile, birthDate: new Date(birthDate) } },
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code !== 'P2002') throw error;
      }
    }
    return {
      message: 'You can now sign in with your email and password.',
    };
  }
  @Public()
  @Post('resend')
  async resend(@Req() req: Request, @Body() body: unknown) {
    await rate(`resend:${req.ip}`, 6, 900);
    const data = parse(z.object({ email }), body);
    await rate(`resend-account:${sha(data.email)}`, 3, 3600);
    const user = await db.user.findUnique({ where: { email: data.email } });
    if (user && !user.verifiedAt) await challenge(user.id, 'verify');
    return {
      message: 'If the account requires verification, check your email.',
    };
  }
  @Public()
  @Post('verify')
  async verifyEmail(@Body() body: unknown) {
    const { token } = parse(
      z.object({ token: z.string().min(40).max(100) }),
      body,
    );
    await db.$transaction(async (tx) => {
      const record = await tx.accountToken.findUnique({
        where: { hash: sha(token) },
      });
      if (
        !record ||
        record.kind !== 'verify' ||
        record.expiresAt < new Date() ||
        !(await tx.accountToken.deleteMany({ where: { hash: record.hash } }))
          .count
      )
        throw new UnauthorizedException('Verification link expired');
      await tx.user.update({
        where: { id: record.userId },
        data: { verifiedAt: new Date() },
      });
    });
    return { message: 'Email verified. You can now sign in.' };
  }
  @Public()
  @Post('login')
  @JsonBody(loginInput)
  async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
  ) {
    const data = parse(loginInput, body);
    await rate(`login-ip:${req.ip}`, 40, 900);
    await rate(`login-user:${sha(data.email)}`, 10, 900);
    const user = await db.user.findUnique({ where: { email: data.email } });
    const valid = await argon.verify(
      user?.password || (await dummyHash),
      data.password,
    );
    if (!user || !valid)
      throw new UnauthorizedException('Check your email and password');
    if (
      user.mfaSecret &&
      (!data.code || !totpMatches(decrypt(user.mfaSecret), data.code))
    )
      throw new UnauthorizedException('Enter your current authenticator code');
    if (production && user.roleId !== 'APPLICANT' && !user.mfaSecret)
      throw new ForbiddenException(
        'Staff must enroll in MFA before signing in',
      );
    if (
      user.mfaSecret &&
      !(await redis.set(`mfa-use:${user.id}:${data.code}`, '1', 'EX', 90, 'NX'))
    )
      throw new UnauthorizedException('Use a fresh authenticator code');
    await start(res, user.id, user.sessionVersion, user.roleId);
    await redis.del(`rate:login-user:${sha(data.email)}`);
    await audit(db, user.id, 'LOGIN', user.id);
    return { role: user.roleId };
  }
  @Public()
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = verify(req.cookies?.refresh, 'refresh');
    if (!token.nonce) throw new UnauthorizedException();
    const record = await db.user.findUnique({
      where: { id: token.id },
      select: { sessionVersion: true, roleId: true },
    });
    if (!record || record.sessionVersion !== token.version) {
      await redis.del(sessionKey(token.id, token.sid));
      throw new UnauthorizedException('Session expired');
    }
    const nonce = random();
    const rotated = await redis.eval(
      "if redis.call('GET',KEYS[1])==ARGV[1] then redis.call('SET',KEYS[1],ARGV[2],'EX',ARGV[3]); return 1 end return 0",
      1,
      sessionKey(token.id, token.sid),
      sha(token.nonce),
      sha(nonce),
      lifetime,
    );
    if (!rotated) throw new UnauthorizedException('Session expired');
    cookies(res, token.id, token.sid, nonce, token.version, record.roleId);
    return { ok: true };
  }
  @Public()
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    let session: ReturnType<typeof verify> | undefined;
    try {
      session = verify(req.cookies?.refresh, 'refresh');
    } catch {
      /* Cookies may already be expired. */
    }
    if (session) await redis.del(sessionKey(session.id, session.sid));
    res.clearCookie('access', cookie);
    res.clearCookie('refresh', cookie);
    return { ok: true };
  }
  @Public()
  @Post('forgot')
  async forgot(@Req() req: Request, @Body() body: unknown) {
    await rate(`forgot:${req.ip}`, 8, 3600);
    const data = parse(z.object({ email }), body);
    await rate(`forgot-account:${sha(data.email)}`, 3, 3600);
    const user = await db.user.findUnique({ where: { email: data.email } });
    if (user) await challenge(user.id, 'reset');
    return {
      message: 'If the account exists, check your email for a reset link.',
    };
  }
  @Public()
  @Post('reset')
  async reset(@Req() req: Request, @Body() body: unknown) {
    await rate(`reset:${req.ip}`, 8, 900);
    const data = parse(
      z.object({ token: z.string().min(40).max(100), password }),
      body,
    );
    const record = await db.accountToken.findUnique({
      where: { hash: sha(data.token) },
    });
    if (!record || record.kind !== 'reset' || record.expiresAt < new Date())
      throw new UnauthorizedException('Reset link expired');
    const hash = await argon.hash(data.password, argonOptions);
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${record.userId}::uuid FOR UPDATE`;
      if (
        !(
          await tx.accountToken.deleteMany({
            where: { hash: record.hash, expiresAt: { gt: new Date() } },
          })
        ).count
      )
        throw new UnauthorizedException('Reset link already used');
      await tx.accountToken.deleteMany({
        where: { userId: record.userId, kind: 'reset' },
      });
      await tx.user.update({
        where: { id: record.userId },
        data: { password: hash, sessionVersion: { increment: 1 } },
      });
    });
    return { message: 'Password updated. Sign in with your new password.' };
  }
  @Get('me')
  async me(@Current() actor: Actor) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: {
        id: true,
        email: true,
        roleId: true,
        regionId: true,
        profile: true,
        mfaSecret: true,
      },
    });
    const { mfaSecret, ...info } = user;
    return {
      ...info,
      mfaEnabled: Boolean(mfaSecret),
      permissions: actor.permissions,
    };
  }
  @Patch('profile')
  async updateProfile(@Current() actor: Actor, @Body() body: unknown) {
    if (actor.roleId !== 'APPLICANT') throw new ForbiddenException();
    const { mobile: phone } = parse(z.object({ mobile }), body);
    return db.profile.update({
      where: { userId: actor.id },
      data: { mobile: phone },
    });
  }
  @Post('mfa/setup')
  async mfaSetup(@Current() actor: Actor, @Body() body: unknown) {
    const data = parse(
      z.object({ password: z.string().min(1).max(128) }),
      body,
    );
    await rate(`mfa:${actor.id}`, 6, 900);
    const user = await db.user.findUniqueOrThrow({ where: { id: actor.id } });
    if (user.mfaSecret) throw new ConflictException('MFA is already enabled');
    if (!(await argon.verify(user.password, data.password)))
      throw new UnauthorizedException('Password is incorrect');
    const code = encodeBase32(randomBytes(20));
    await redis.set(
      `mfa-setup:${actor.id}:${actor.sid}`,
      encrypt(code),
      'EX',
      600,
    );
    const label = encodeURIComponent(`ExamDesk:${user.email}`);
    return {
      secret: code,
      uri: `otpauth://totp/${label}?secret=${code}&issuer=ExamDesk`,
    };
  }
  @Post('mfa/enable')
  async mfaEnable(@Current() actor: Actor, @Body() body: unknown) {
    await rate(`mfa-enable:${actor.id}`, 6, 900);
    const { code } = parse(
      z.object({ code: z.string().regex(/^\d{6}$/) }),
      body,
    );
    const key = `mfa-setup:${actor.id}:${actor.sid}`;
    const value = await redis.get(key);
    if (!value || !totpMatches(decrypt(value), code))
      throw new UnauthorizedException('Authenticator code is invalid');
    if (
      !(
        await db.user.updateMany({
          where: { id: actor.id, mfaSecret: null },
          data: { mfaSecret: value },
        })
      ).count
    )
      throw new ConflictException('MFA is already enabled');
    await redis.del(key);
    return { ok: true };
  }
}
