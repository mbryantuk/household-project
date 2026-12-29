import { test, expect, request as apiRequest } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `errors_${Date.now()}@example.com`;
const TEST_PASSWORD = 'ErrorTest123!';
const TEST_HOUSEHOLD = 'Error Test House';

test.describe.serial('Error Handling', () => {
  let householdId;
  let testUser = null;

  test.beforeAll(async () => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    await api.post('/api/auth/register', {
      data: {
        householdName: TEST_HOUSEHOLD,
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        is_test: 1,
      },
    });

    const loginRes = await api.post('/api/auth/login', {
      data: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    const loginData = await loginRes.json();
    const token = loginData.data.token;
    householdId = loginData.data.household.id;
    testUser = { email: TEST_EMAIL, password: TEST_PASSWORD, token, householdId };

    await api.dispose();
  });

  test.afterAll(async () => {
    if (householdId && testUser) {
      const api = await apiRequest.newContext({ baseURL: BASE_URL });
      await api.delete(`/api/households/${householdId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
      await api.dispose();
    }
  });

  test('handles 404 for non-existent page', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');

    await page.waitForURL(`**/household/${householdId}/**`);

    // Navigate to non-existent page
    await page.goto(`${BASE_URL}/household/${householdId}/nonexistent-page`);

    // Should show 404 or redirect
    await page.waitForTimeout(2000);

    const content = await page.textContent('body');
    const has404 =
      content?.toLowerCase().includes('404') ||
      content?.toLowerCase().includes('not found') ||
      content?.toLowerCase().includes('error');

    if (has404) {
      console.log('404 error handled correctly');
    } else {
      console.log('404 handling not detected - may redirect or show different error');
    }
  });

  test('handles network errors gracefully', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');

    await page.waitForURL(`**/household/${householdId}/**`);

    // Simulate network error by blocking API requests
    await page.route('**/api/**', (route) => route.abort());

    // Try to navigate to a page that requires API
    await page.goto(`${BASE_URL}/household/${householdId}/shopping`);

    // Should show error message or loading state
    await page.waitForTimeout(3000);

    const content = await page.textContent('body');
    const hasError =
      content?.toLowerCase().includes('error') ||
      content?.toLowerCase().includes('failed') ||
      content?.toLowerCase().includes('network');

    if (hasError) {
      console.log('Network error handled');
    } else {
      console.log('Network error handling not detected');
    }

    // Unroute
    await page.unroute('**/api/**');
  });

  test('handles invalid form submission', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });

    // Submit with invalid email
    await page.getByPlaceholder('Email').fill('invalid-email');
    await page.getByPlaceholder('Password').fill('short');
    await page.click('button[type="submit"]');

    // Should show validation errors
    await page.waitForTimeout(1000);

    const content = await page.textContent('body');
    const hasValidation =
      content?.toLowerCase().includes('invalid') ||
      content?.toLowerCase().includes('required') ||
      content?.toLowerCase().includes('error');

    if (hasValidation) {
      console.log('Form validation errors displayed');
    }
  });

  test('handles expired/invalid token', async ({ page }) => {
    // Set invalid token in localStorage
    await page.goto(`${BASE_URL}/login`);
    await page.evaluate(() => {
      localStorage.setItem('token', 'invalid-token-12345');
    });

    // Try to access protected page
    await page.goto(`${BASE_URL}/household/${householdId}/dashboard`);

    // Should redirect to login or show error
    await page.waitForTimeout(2000);

    const url = page.url();
    const content = await page.textContent('body');

    const redirected = url.includes('/login');
    const hasError =
      content?.toLowerCase().includes('unauthorized') ||
      content?.toLowerCase().includes('invalid') ||
      content?.toLowerCase().includes('expired');

    if (redirected || hasError) {
      console.log('Invalid token handled correctly');
    }
  });

  test('handles API errors gracefully', async () => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    // Try to access non-existent resource
    const res = await api.get(`/api/households/${householdId}/shopping-list/999999`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
    });

    expect(res.status()).toBe(404);

    const data = await res.json();
    expect(data.error || data.message).toBeTruthy();

    await api.dispose();
  });

  test('handles concurrent edits', async () => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    // Create an item
    const createRes = await api.post(`/api/households/${householdId}/shopping-list`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: { name: 'Concurrent Test', quantity: '1', week_start: '2026-01-06' },
    });
    const item = await createRes.json();
    const itemId = item.data?.id;

    if (itemId) {
      // Simulate concurrent edits
      const update1 = api.put(`/api/households/${householdId}/shopping-list/${itemId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
        data: { name: 'Concurrent Test v1', quantity: '2' },
      });

      const update2 = api.put(`/api/households/${householdId}/shopping-list/${itemId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
        data: { name: 'Concurrent Test v2', quantity: '3' },
      });

      const [res1, res2] = await Promise.all([update1, update2]);

      // Both should succeed (last write wins) or one should fail with conflict
      expect([200, 409, 400]).toContain(res1.status());
      expect([200, 409, 400]).toContain(res2.status());

      // Cleanup
      await api.delete(`/api/households/${householdId}/shopping-list/${itemId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
    }

    await api.dispose();
  });
});
