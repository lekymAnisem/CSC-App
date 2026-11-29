import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  Actor,
  Current,
  Permission,
  audit,
  db,
  parse,
  roles,
} from './platform';

const staffRole = z
  .string()
  .refine((role) => Object.hasOwn(roles, role), 'Role is unavailable');
@Controller('admin/users')
export class StaffUsersController {
  @Permission('users')
  @Get()
  async list(@Query('email') raw: string) {
    const email = parse(
      z.email().transform((v) => v.toLowerCase()),
      raw,
    );
    const user = await db.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        roleId: true,
        regionId: true,
        verifiedAt: true,
        mfaSecret: true,
      },
    });
    if (!user) return null;
    const { mfaSecret, ...result } = user;
    return { ...result, mfaEnabled: Boolean(mfaSecret) };
  }
  @Permission('users')
  @Patch()
  async update(@Current() actor: Actor, @Body() raw: unknown) {
    const { email, roleId, regionId } = parse(
      z.object({
        email: z.email().transform((v) => v.toLowerCase()),
        roleId: staffRole,
        regionId: z.string().max(32).nullable(),
      }),
      raw,
    );
    if (actor.email === email || roleId === 'SUPER_ADMIN')
      throw new ForbiddenException(
        'Use the privileged operator workflow for super administrator accounts',
      );
    return db.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { id: roleId } });
      if (role.regional && !regionId)
        throw new ForbiddenException('Assign a region for this role');
      if (role.regional)
        await tx.region.findUniqueOrThrow({ where: { id: regionId! } });
      const updated = await tx.user.updateMany({
        where: {
          email,
          verifiedAt: { not: null },
          roleId: { not: 'SUPER_ADMIN' },
          ...(roleId === 'APPLICANT' ? {} : { mfaSecret: { not: null } }),
        },
        data: {
          roleId,
          regionId: role.regional ? regionId : null,
          sessionVersion: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new ForbiddenException(
          'The account must be verified and have authenticator verification enabled',
        );
      const { id } = await tx.user.findUniqueOrThrow({
        where: { email },
        select: { id: true },
      });
      await audit(tx, actor.id, 'STAFF_ROLE_CHANGE', id);
      return { id, roleId, regionId: role.regional ? regionId : null };
    });
  }
}
