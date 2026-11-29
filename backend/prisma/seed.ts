import 'dotenv/config';
import argon from 'argon2';
import { db, roles } from '../src/platform';
const demoPassword = process.env.DEMO_PASSWORD ?? 'LocalExamDesk2026!';
async function seed() {
  for (const [id, permissions] of Object.entries(roles)) {
    const regional = ![
      'SUPER_ADMIN',
      'APPLICANT',
      'AUDITOR',
      'SUPPORT',
    ].includes(id);
    await db.role.upsert({
      where: { id },
      create: { id, regional },
      update: { regional },
    });
    for (const permissionId of permissions) {
      await db.permission.upsert({
        where: { id: permissionId },
        create: { id: permissionId },
        update: {},
      });
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: id, permissionId } },
        create: { roleId: id, permissionId },
        update: {},
      });
    }
  }
  if (
    process.env.SEED_CATALOG !== 'true' &&
    process.env.NODE_ENV === 'production'
  )
    return;
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demonstration seed is disabled in production');
  const hash = await argon.hash(demoPassword, {
    type: argon.argon2id,
    memoryCost: 32768,
  });
  for (const region of [
    { id: 'NCR', name: 'National Capital Region' },
    { id: 'VII', name: 'Central Visayas' },
  ]) {
    await db.region.upsert({
      where: { id: region.id },
      create: region,
      update: region,
    });
  }
  for (const [code, name, level, parentCode] of [
    ['NCR', 'National Capital Region', 'REGION', null],
    ['NCR-MMD', 'Metro Manila', 'PROVINCE', 'NCR'],
    ['QC', 'Quezon City', 'CITY', 'NCR-MMD'],
    ['DIL', 'Diliman', 'BARANGAY', 'QC'],
    ['VII', 'Central Visayas', 'REGION', null],
    ['CEB-P', 'Cebu', 'PROVINCE', 'VII'],
    ['CEB-C', 'Cebu City', 'CITY', 'CEB-P'],
    ['LAB', 'Lahug', 'BARANGAY', 'CEB-C'],
  ] as const)
    await db.address.upsert({
      where: { code },
      create: { code, name, level, parentCode },
      update: { name },
    });
  for (const [roleId, local] of Object.entries({
    SUPER_ADMIN: 'admin',
    REGIONAL_ADMIN: 'regional',
    REVIEWER: 'reviewer',
    FINANCE: 'finance',
    COORDINATOR: 'coordinator',
    PROCTOR: 'proctor',
    SUPPORT: 'support',
    AUDITOR: 'auditor',
    APPLICANT: 'applicant',
  })) {
    const email = `${local}@examdesk.test`,
      regionId = ['SUPER_ADMIN', 'AUDITOR', 'APPLICANT', 'SUPPORT'].includes(
        roleId,
      )
        ? null
        : 'NCR';
    await db.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        password: hash,
        verifiedAt: new Date(),
        consentAt: new Date(),
        roleId,
        regionId,
        profile: {
          create: {
            firstName: local === 'applicant' ? 'Mika' : 'Demo',
            middleName: '',
            lastName: local === 'applicant' ? 'Santos' : local,
            suffix: '',
            mobile: '09171234567',
            birthDate: new Date('1999-10-10'),
          },
        },
      },
    });
  }
  const proctor = await db.user.findUniqueOrThrow({
    where: { email: 'proctor@examdesk.test' },
  });
  const centers = [];
  for (const [id, regionId, name, address] of [
    [
      'e004229a-4f9d-4cc6-8173-a197b1efd4e1',
      'NCR',
      'Quezon City Testing Center',
      'Diliman, Quezon City',
    ],
    [
      'c273d9a5-65c9-44c0-9c05-351b96ba5e7e',
      'VII',
      'Cebu City Testing Center',
      'Lahug, Cebu City',
    ],
  ]) {
    const center = await db.center.upsert({
      where: { id },
      update: {},
      create: { id, regionId, name, address },
    });
    centers.push(center);
    await db.room.upsert({
      where: {
        centerId_building_name: {
          centerId: id,
          building: 'Main Building',
          name: 'Room 101',
        },
      },
      update: {},
      create: {
        centerId: id,
        building: 'Main Building',
        name: 'Room 101',
        capacity: 150,
        examinerId: regionId === 'NCR' ? proctor.id : null,
      },
    });
  }
  const today = new Date();
  const opensAt = new Date(today.getTime() - 10 * 86400000),
    closesAt = new Date(today.getTime() + 24 * 86400000);
  for (const [id, level, description, capacity, feeCentavos] of [
    [
      '60d7686d-3261-47d9-b969-f4a176ebfa1f',
      'PROFESSIONAL',
      'For applicants pursuing professional and technical positions in the civil service.',
      140,
      50000,
    ],
    [
      'bb17beab-8945-4c15-90ec-fa4eb39b2ced',
      'SUBPROFESSIONAL',
      'For applicants pursuing clerical, trades, crafts, and other first-level positions.',
      110,
      0,
    ],
  ] as const) {
    const title =
      level === 'PROFESSIONAL' ? 'Professional Level' : 'Subprofessional Level';
    const exam = await db.exam.upsert({
      where: { id },
      update: {},
      create: {
        id,
        level,
        title,
        description,
        opensAt,
        closesAt,
        published: true,
        feeCentavos,
        holdMinutes: 4320,
        paymentMethods: feeCentavos
          ? ['GCASH', 'MAYA', 'ONLINE_BANKING', 'GATEWAY', 'OVER_THE_COUNTER']
          : [],
        policy: {
          questions: [
            {
              id: 'history_review',
              label: 'Have you disclosed any previous examination information?',
              expected: true,
            },
          ],
        },
        instructions:
          'Bring your original identification and downloaded examination permit. Arrive 30 minutes before the schedule. This is a demonstration examination.',
      },
    });
    for (const [index, center] of centers.entries()) {
      const scheduleId =
        index === 0 ? id : id.slice(0, -1) + (id.endsWith('f') ? 'e' : 'c');
      const examDay = new Date(
        today.getTime() +
          ((level === 'PROFESSIONAL' ? 75 : 76) + index) * 86400000,
      );
      examDay.setUTCHours(0, 0, 0, 0);
      await db.schedule.upsert({
        where: { id: scheduleId },
        update: {},
        create: {
          id: scheduleId,
          examId: exam.id,
          centerId: center.id,
          date: examDay,
          inventory: { create: { capacity: capacity - index * 30 } },
        },
      });
    }
    for (const [kind, label, mimeTypes] of [
      [
        'ID',
        'Government-issued identification',
        ['image/png', 'image/jpeg', 'application/pdf'],
      ],
      ['PHOTO', 'Applicant photograph', ['image/png', 'image/jpeg']],
      ['SIGNATURE', 'Signature', ['image/png', 'image/jpeg']],
    ] as const)
      await db.requirement.upsert({
        where: { examId_kind: { examId: id, kind } },
        update: {},
        create: {
          examId: id,
          kind,
          label,
          mimeTypes: [...mimeTypes],
          maxBytes: 5 * 1024 * 1024,
        },
      });
  }
  if (!(await db.announcement.count()))
    await db.announcement.create({
      data: {
        title: 'Filing is open for both examination levels',
        body: 'Check the available testing centers and filing windows before starting your application. The schedules on this site are for demonstration.',
      },
    });
}
seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
