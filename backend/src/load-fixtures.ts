import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { db, production, random, redis, sha, sign } from './platform';

async function generate() {
  if (
    process.env.SYNTHETIC_TARGET !== 'yes' ||
    (production && process.env.ALLOW_SYNTHETIC_LOAD_FIXTURES !== 'true')
  )
    throw new Error(
      'The fixture generator requires an explicitly selected synthetic staging environment',
    );
  const count = Number(process.argv[2] ?? 0),
    output = process.argv[3];
  if (!Number.isSafeInteger(count) || count < 1 || count > 200000 || !output)
    throw new Error(
      'Usage: node dist/src/load-fixtures.js <1..200000> <new-file.json>',
    );
  const regionId = 'SYNTHETIC-REGION';
  const center = await db.$transaction(async (tx) => {
    await tx.region.upsert({
      where: { id: regionId },
      update: {},
      create: { id: regionId, name: 'Synthetic Load Test Region' },
    });
    const addressTree = [
      [regionId, null, 'REGION', 'Synthetic Region'],
      ['SYNTHETIC-PROVINCE', regionId, 'PROVINCE', 'Synthetic Province'],
      ['SYNTHETIC-CITY', 'SYNTHETIC-PROVINCE', 'CITY', 'Synthetic City'],
      [
        'SYNTHETIC-BARANGAY',
        'SYNTHETIC-CITY',
        'BARANGAY',
        'Synthetic Barangay',
      ],
    ] as const;
    for (const [code, parentCode, level, name] of addressTree) {
      await tx.address.upsert({
        where: { code },
        update: {},
        create: { code, parentCode, level, name },
      });
    }
    const name = 'Synthetic Load Testing Center';
    return tx.center.upsert({
      where: { regionId_name: { regionId, name } },
      update: {},
      create: { regionId, name, address: 'Synthetic test venue' },
    });
  });
  const profile = {
    firstName: 'Synthetic',
    middleName: '',
    lastName: 'Applicant',
    suffix: '',
    mobile: '09170000000',
    birthDate: '1995-01-01T00:00:00.000Z',
  };
  const details = {
    birthplace: 'Quezon City',
    sex: 'Unspecified',
    civilStatus: 'Single',
    citizenship: 'Filipino',
    address: 'Synthetic address',
    region: regionId,
    province: 'SYNTHETIC-PROVINCE',
    city: 'SYNTHETIC-CITY',
    barangay: 'SYNTHETIC-BARANGAY',
    zip: '1101',
    education: 'Undergraduate',
    employment: 'Student',
    answers: {},
  };
  const run = randomUUID(),
    now = Date.now();
  const out = createWriteStream(output, { flags: 'wx', mode: 0o600 });
  await once(out, 'open');
  try {
    const exam = await db.exam.create({
      data: {
        title: `Synthetic load run ${run}`,
        description: 'Isolated load-test event',
        level: 'SUBPROFESSIONAL',
        published: true,
        opensAt: new Date(now - 60000),
        closesAt: new Date(now + 2 * 86400000),
        holdMinutes: 1440,
        paymentMethods: [],
        policy: {},
      },
    });
    const schedule = await db.schedule.create({
      data: {
        examId: exam.id,
        centerId: center.id,
        date: new Date(now + 3 * 86400000),
        inventory: { create: { capacity: count } },
      },
    });
    out.write('[');
    for (let start = 0; start < count; start += 1000) {
      const length = Math.min(1000, count - start);
      const rows = await db.$transaction(async (tx) => {
        const accounts = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO "User" (id,email,password,"verifiedAt","consentAt")
          SELECT gen_random_uuid(),${'load-' + run} || '-' || n || '@synthetic.invalid','disabled',now(),now() FROM generate_series(${start}::int,${start + length - 1}::int) n
          RETURNING id`;
        await tx.$executeRaw`
          INSERT INTO "Profile" ("userId","firstName","middleName","lastName",suffix,mobile,"birthDate")
          SELECT id,${profile.firstName},${profile.middleName},${profile.lastName},${profile.suffix},${profile.mobile},${profile.birthDate}::date FROM unnest(${accounts.map((v) => v.id)}::uuid[]) id`;
        return tx.$queryRaw<{ id: string; applicantId: string }[]>`
          INSERT INTO "Application" (id,reference,"applicantId","examId","scheduleId",details,"updatedAt")
          SELECT gen_random_uuid(),'LOAD-'||id,id,${exam.id}::uuid,${schedule.id}::uuid,${JSON.stringify(details)}::jsonb,now() FROM unnest(${accounts.map((v) => v.id)}::uuid[]) id
          RETURNING id,"applicantId"`;
      });
      const pipeline = redis.pipeline();
      const fixtures = rows.map((row) => {
        const sid = random(),
          nonce = random();
        pipeline.set(
          `session:${row.applicantId}:${sid}`,
          sha(nonce),
          'EX',
          604800,
        );
        return {
          applicationId: row.id,
          key: randomUUID(),
          cookie: `access=${sign(row.applicantId, sid, 'access')}; refresh=${sign(row.applicantId, sid, 'refresh', nonce)}`,
        };
      });
      const results = await pipeline.exec();
      if (!results || results.some(([error]) => error))
        throw new Error('Failed to provision staging sessions');
      const json =
        (start ? ',' : '') + fixtures.map((v) => JSON.stringify(v)).join(',');
      if (!out.write(json)) await once(out, 'drain');
    }
    out.end(']');
    await once(out, 'finish');
    process.stdout.write(
      `Created ${count} synthetic applications for examination ${exam.id}.\n`,
    );
  } catch (error) {
    out.destroy();
    throw error;
  }
}
generate()
  .catch(() => {
    process.stderr.write(
      'Synthetic fixture generation failed. Check the isolated test prerequisites and output path.\n',
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
    redis.disconnect();
  });
