import { expect, test, type Page } from '@playwright/test';
const password = process.env.DEMO_PASSWORD ?? 'LocalExamDesk2026!';
async function login(page: Page, email: string) {
  await page.goto('/account/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
test('public schedule explorer and language preference work on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Your path to public service' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'English / Filipino' }).click();
  await expect(
    page.getByRole('heading', { name: 'Mga available na pagsusulit' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Filipino / English' }).click();
  const exam = page.getByRole('article').filter({
    has: page.getByRole('heading', {
      name: 'Professional Level',
      exact: true,
    }),
  });
  await exam.getByRole('link', { name: 'View examination' }).click();
  await expect(
    page.getByRole('heading', { name: 'Testing centers and schedules' }),
  ).toBeVisible();
  await expect(
    page.getByText('Quezon City Testing Center', { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
});
test('applicant resumes a database-backed draft and sees access restrictions', async ({
  page,
}) => {
  await login(page, 'applicant@examdesk.test');
  await expect(
    page.getByRole('heading', { name: 'Welcome, Mika' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Examinations', exact: true }).click();
  const exam = page.getByRole('article').filter({
    has: page.getByRole('heading', {
      name: 'Subprofessional Level',
      exact: true,
    }),
  });
  await exam.getByRole('link', { name: 'View examination' }).click();
  await page.getByRole('link', { name: 'Start application' }).first().click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Place of birth').fill('Quezon City');
  await expect(page.getByText('Draft saved', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByLabel('Place of birth')).toHaveValue('Quezon City');
  await page.goto('/staff');
  await expect(page.getByRole('alert')).toContainText(
    'unavailable for your account',
  );
});
test('staff dashboard loads live metrics and switches theme', async ({
  page,
}) => {
  await login(page, 'admin@examdesk.test');
  await expect(
    page.getByRole('heading', { name: 'Administration' }),
  ).toBeVisible();
  await expect(
    page.getByText('Registered applicants', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.getByRole('button', { name: 'Light mode' })).toBeVisible();
  await page.getByRole('link', { name: 'Applications', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Applications', exact: true }),
  ).toBeVisible();
});

test('applicant signs in immediately, uploads scanned requirements, pays, and receives a permit', async ({
  page,
  browser,
}) => {
  test.setTimeout(110000);
  const candidate = `browser-${Date.now()}@example.test`;
  await page.goto('/account/register');
  await page.getByLabel('First name').fill('Test');
  await page.getByLabel('Last name').fill('Applicant');
  await page.getByLabel('Date of birth').fill('1996-07-15');
  await page.getByLabel('Mobile number').fill('09175550101');
  await page.getByLabel('Email address').fill(candidate);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create your account' }).click();
  await expect(page.getByRole('status')).toContainText('You can now sign in');
  await login(page, candidate);
  await expect(
    page.getByRole('heading', { name: 'Welcome, Test' }),
  ).toBeVisible();
  await page.goto('/#examinations');
  const exam = page.getByRole('article').filter({
    has: page.getByRole('heading', {
      name: 'Professional Level',
      exact: true,
    }),
  });
  await exam.getByRole('link', { name: 'View examination' }).click();
  await page
    .locator('.schedule-row')
    .filter({ hasText: 'Quezon City Testing Center' })
    .getByRole('link', { name: 'Start application' })
    .click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Place of birth').fill('Quezon City');
  await page.getByLabel('Sex', { exact: true }).fill('Unspecified');
  await page.getByLabel('Civil status').fill('Single');
  await page.getByLabel('Citizenship').fill('Filipino');
  await page.getByLabel('Residential street address').fill('Synthetic address');
  await page
    .getByRole('combobox', { name: 'Region', exact: true })
    .selectOption('NCR');
  await page
    .getByRole('combobox', { name: 'Province or district', exact: true })
    .selectOption('NCR-MMD');
  await page
    .getByRole('combobox', { name: 'City or municipality', exact: true })
    .selectOption('QC');
  await page
    .getByRole('combobox', { name: 'Barangay', exact: true })
    .selectOption('DIL');
  await page.getByLabel('ZIP code').fill('1101');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Highest educational attainment').fill('Undergraduate');
  await page.getByLabel('Employment status').fill('Student');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page
    .getByRole('combobox', {
      name: 'Have you disclosed any previous examination information?',
      exact: true,
    })
    .selectOption('true');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRzsAAAAASUVORK5CYII=',
    'base64',
  );
  const requirements = [
    'Government-issued identification',
    'Applicant photograph',
    'Signature',
  ];
  for (const [index, requirement] of requirements.entries()) {
    await page.getByLabel(requirement, { exact: true }).setInputFiles({
      name: `file-${index}.png`,
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(page.getByText(`file-${index}.png · Clean`)).toBeVisible({
      timeout: 30000,
    });
  }
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  for (const check of await page.getByRole('checkbox').all())
    await check.check();
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByRole('status')).toContainText('Application recorded');
  await page.getByRole('button', { name: 'Get payment reference' }).click();
  await page.getByRole('button', { name: 'Complete sandbox payment' }).click();
  await expect(page.getByText('Sandbox payment reconciled.')).toBeVisible();
  const reference = await page.getByText(/^Application CSE-/).textContent();
  const ref = reference!.replace('Application ', '');
  const applicationId = page.url().split('/').at(-1)!;
  const staff = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await login(staff, 'admin@examdesk.test');
    await staff
      .getByRole('link', { name: 'Applications', exact: true })
      .click();
    await staff.getByRole('searchbox').fill(ref);
    await staff.getByRole('button', { name: 'Search', exact: true }).click();
    await staff
      .getByRole('row')
      .filter({ hasText: ref })
      .getByRole('button', { name: 'Review', exact: true })
      .click();
    for (const index of [0, 1, 2]) {
      const row = staff
        .locator('.list-item')
        .filter({ hasText: `file-${index}.png` });
      await row.getByRole('button', { name: 'Verify', exact: true }).click();
      await expect(row).toContainText('Verified');
    }
    await staff
      .getByRole('combobox', { name: 'Decision', exact: true })
      .selectOption('APPROVED');
    staff.once('dialog', (dialog) => dialog.accept());
    await staff.getByRole('button', { name: 'Save decision' }).click();
    await expect(staff.getByRole('status')).toContainText(
      'Application updated',
    );
    await staff.getByRole('link', { name: 'Seating', exact: true }).click();
    const seating = staff.locator('form').filter({ hasText: ref });
    await seating
      .getByRole('combobox', { name: 'Examination room', exact: true })
      .selectOption({ index: 1 });
    let assigned = false;
    for (const seat of [75, 76, 77, 78, 79, 80]) {
      await seating.getByLabel('Seat number').fill(String(seat));
      await seating.getByRole('button', { name: 'Assign seat' }).click();
      const notice = await staff.locator('main .notice').textContent();
      if (notice?.includes('Seat assigned')) {
        assigned = true;
        break;
      }
      await expect(staff.getByRole('alert')).toContainText(
        'Seat already assigned',
      );
    }
    expect(assigned).toBe(true);
  } finally {
    await staff.close();
  }
  await page.reload();
  await expect(
    page.getByRole('link', { name: 'Download examination permit' }),
  ).toBeVisible();
  const permit = await page.request.get(
    '/api/exam-operations/permit/' + applicationId,
  );
  expect(permit.status()).toBe(200);
  expect((await permit.body()).subarray(0, 4).toString()).toBe('%PDF');
});
