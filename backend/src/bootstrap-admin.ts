import { db, audit, parse } from './platform';
import { z } from 'zod';

async function bootstrap() {
  const email = parse(
    z.email().transform((v) => v.toLowerCase()),
    process.argv[2],
  );
  await db.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({
      where: { email },
      select: { id: true, verifiedAt: true, mfaSecret: true },
    });
    if (!user.verifiedAt || !user.mfaSecret)
      throw new Error(
        'Verify the account and enroll its authenticator before elevation',
      );
    await tx.user.update({
      where: { id: user.id },
      data: {
        roleId: 'SUPER_ADMIN',
        regionId: null,
        sessionVersion: { increment: 1 },
      },
    });
    await audit(tx, null, 'OPERATOR_BOOTSTRAP_SUPER_ADMIN', user.id);
  });
  process.stdout.write(
    'Super administrator permission granted. Sign in again with MFA.\n',
  );
}
bootstrap()
  .catch(() => {
    process.stderr.write(
      'Super administrator enrollment failed. Check account verification, MFA, and database access.\n',
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
