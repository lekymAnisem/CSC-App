import { expect, test } from '@playwright/test';

test('submits without uploads in load-test mode and reuses the UUID on retry', async ({
  page,
}) => {
  const id = '01c18f13-8c82-41fc-8f73-dfe10e2889f8';
  const appPath = '/api/applications/' + id;
  const keys: (string | undefined)[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(window.crypto, 'randomUUID', { value: undefined });
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/api/auth/me')
      return route.fulfill({
        json: { roleId: 'APPLICANT', email: 'applicant@example.test' },
      });
    if (pathname === '/api/public/exams') return route.fulfill({ json: [] });
    if (pathname === '/api/public/addresses') {
      const children: Record<string, string> = {
        '': 'NCR',
        NCR: 'District',
        District: 'City',
        City: 'Barangay',
      };
      const code = children[searchParams.get('parent') ?? ''];
      return route.fulfill({ json: [{ code, name: code }] });
    }
    if (pathname === appPath && request.method() === 'GET')
      return route.fulfill({
        json: {
          id,
          status: 'DRAFT',
          documentUploadsEnabled: false,
          details: {
            birthplace: 'City',
            sex: 'Unspecified',
            civilStatus: 'Single',
            citizenship: 'Filipino',
            address: 'Test address',
            region: 'NCR',
            province: 'District',
            city: 'City',
            barangay: 'Barangay',
            zip: '1101',
            education: 'Undergraduate',
            employment: 'Student',
          },
          exam: {
            title: 'Test exam',
            closesAt: '2027-01-15T00:00:00Z',
            feeCentavos: 0,
            policy: {},
            requirements: [],
          },
          schedule: {
            id: 'test-schedule',
            date: '2027-02-15T00:00:00Z',
            center: { name: 'Test center', region: { name: 'Test region' } },
          },
        },
      });
    if (pathname === appPath && request.method() === 'PATCH')
      return route.fulfill({ json: {} });
    if (pathname === '/api/waiting-room')
      return route.fulfill({ json: { position: 0 } });
    if (pathname === appPath + '/submit') {
      keys.push(request.headers()['idempotency-key']);
      return route.fulfill({
        status: 503,
        json: { message: 'Retry submission' },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/apply/' + id);
  const progress = page.getByRole('navigation', { name: 'Application progress' });
  await expect(progress.getByRole('button')).toHaveCount(5);
  await expect(progress.getByRole('button', { name: 'Requirements' })).toHaveCount(0);
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await next.click();
  await expect(page.getByRole('combobox', { name: 'Barangay' })).toHaveValue(
    'Barangay',
  );
  for (let step = 1; step < 4; step++) await next.click();
  const declarations = page.getByRole('checkbox');
  await expect(declarations).toHaveCount(3);
  for (const checkbox of await declarations.all()) await checkbox.check();
  const submit = page.getByRole('button', { name: 'Submit application' });
  for (let attempt = 0; attempt < 2; attempt++) {
    await submit.click();
    await expect.poll(() => keys.length).toBe(attempt + 1);
    await expect(page.getByRole('alert')).toHaveText('Retry submission');
  }
  expect(keys[0]).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(keys[1]).toBe(keys[0]);
});
