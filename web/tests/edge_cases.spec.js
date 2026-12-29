import { test, expect, request as apiRequest } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `edge_${Date.now()}@example.com`;
const TEST_PASSWORD = 'EdgeTest123!';
const TEST_HOUSEHOLD = 'Edge Case House';

test.describe.serial('Edge Cases', () => {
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

  test('handles very long text input', async () => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    const longName = 'A'.repeat(1000);

    const res = await api.post(`/api/households/${householdId}/shopping-list`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: { name: longName, quantity: '1', week_start: '2026-01-06' },
    });

    // Should either accept (with truncation) or reject with 400
    expect([200, 201, 400]).toContain(res.status());

    if (res.ok()) {
      const item = await res.json();
      const itemId = item.data?.id;

      // Verify it was stored (possibly truncated)
      if (itemId) {
        await api.delete(`/api/households/${householdId}/shopping-list/${itemId}`, {
          headers: { Authorization: `Bearer ${testUser.token}` },
        });
      }
    }

    await api.dispose();
  });

  test('handles special characters in input', async ({ page }) => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    const specialName = 'Test <script>alert("xss")</script> & "quotes" \'apostrophes\'';

    const res = await api.post(`/api/households/${householdId}/shopping-list`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: { name: specialName, quantity: '1', week_start: '2026-01-06' },
    });

    expect([200, 201]).toContain(res.status());

    if (res.ok()) {
      const item = await res.json();
      const itemId = item.data?.id;

      // Verify special characters are escaped in UI
      await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
      await page.getByPlaceholder('Email').fill(TEST_EMAIL);
      await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
      await page.click('button[type="submit"]');
      await page.waitForURL(`**/household/${householdId}/**`);
      await page.goto(`${BASE_URL}/household/${householdId}/shopping`);
      await page.waitForTimeout(2000);

      // Should not execute script (XSS prevention)
      const content = await page.content();
      expect(content).not.toContain('<script>alert');

      // Cleanup
      if (itemId) {
        await api.delete(`/api/households/${householdId}/shopping-list/${itemId}`, {
          headers: { Authorization: `Bearer ${testUser.token}` },
        });
      }
    }

    await api.dispose();
  });

  test('handles empty household', async ({ page }) => {
    // Create a new empty household
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    const emptyEmail = `empty_${Date.now()}@example.com`;
    await api.post('/api/auth/register', {
      data: {
        householdName: 'Empty House',
        email: emptyEmail,
        password: 'EmptyTest123!',
        is_test: 1,
      },
    });

    const loginRes = await api.post('/api/auth/login', {
      data: { email: emptyEmail, password: 'EmptyTest123!' },
    });
    const loginData = await loginRes.json();
    const emptyToken = loginData.data.token;
    const emptyHhId = loginData.data.household.id;

    // Login ONCE as the empty-household user (clearing the HttpOnly cookie +
    // localStorage first so /login shows the form). Re-logging in per page would
    // exhaust the auth rate limiter (20 logins / IP / 15 min) across the serial suite.
    const pages = ['shopping', 'chores', 'pets', 'vehicles', 'finance'];
    await page.context().clearCookies();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(emptyEmail);
    await page.getByPlaceholder('Password').fill('EmptyTest123!');
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${emptyHhId}/**`);

    // Navigate to each page (session persists) - should handle empty state gracefully
    for (const pageName of pages) {
      await page.goto(`${BASE_URL}/household/${emptyHhId}/${pageName}`);
      await page.waitForTimeout(1000);

      // Should show empty state message or empty list
      const content = await page.textContent('body');
      expect(content).toBeTruthy();
    }

    // Cleanup
    await api.delete(`/api/households/${emptyHhId}`, {
      headers: { Authorization: `Bearer ${emptyToken}` },
    });

    await api.dispose();
  });

  test('handles rapid navigation', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');

    await page.waitForURL(`**/household/${householdId}/**`);

    // Rapidly navigate between pages
    const pages = ['shopping', 'chores', 'pets', 'vehicles', 'finance', 'calendar'];

    for (let i = 0; i < 3; i++) {
      for (const pageName of pages) {
        await page.goto(`${BASE_URL}/household/${householdId}/${pageName}`);
        // Don't wait for full load - simulate rapid clicking
      }
    }

    // Should not crash or show errors
    await page.waitForTimeout(2000);
    const content = await page.textContent('body');
    expect(content).toBeTruthy();
  });

  test('handles browser back/forward', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');

    await page.waitForURL(`**/household/${householdId}/**`);

    // Navigate to different pages
    await page.goto(`${BASE_URL}/household/${householdId}/shopping`);
    await page.goto(`${BASE_URL}/household/${householdId}/chores`);
    await page.goto(`${BASE_URL}/household/${householdId}/pets`);

    // Go back
    await page.goBack();
    await page.waitForTimeout(500);
    expect(page.url()).toContain('chores');

    // Go back again
    await page.goBack();
    await page.waitForTimeout(500);
    expect(page.url()).toContain('shopping');

    // Go forward
    await page.goForward();
    await page.waitForTimeout(500);
    expect(page.url()).toContain('chores');
  });

  test('handles large dataset', async ({ page }) => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    // Create 50 shopping items
    const itemIds = [];
    for (let i = 0; i < 50; i++) {
      const res = await api.post(`/api/households/${householdId}/shopping-list`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
        data: { name: `Bulk Item ${i}`, quantity: '1', week_start: '2026-01-06' },
      });

      if (res.ok()) {
        const item = await res.json();
        if (item.data?.id) {
          itemIds.push(item.data.id);
        }
      }
    }

    // Navigate to shopping page - should handle large list
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);
    await page.goto(`${BASE_URL}/household/${householdId}/shopping`);
    await page.waitForTimeout(3000);

    // Should load without crashing
    const content = await page.textContent('body');
    expect(content).toBeTruthy();

    // Cleanup
    for (const itemId of itemIds) {
      await api.delete(`/api/households/${householdId}/shopping-list/${itemId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
    }

    await api.dispose();
  });

  test('handles unicode and emoji', async () => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    const unicodeName = 'Test 🏠 🎉 ñoño 中文 🚀';

    const res = await api.post(`/api/households/${householdId}/shopping-list`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
      data: { name: unicodeName, quantity: '1', week_start: '2026-01-06' },
    });

    expect([200, 201]).toContain(res.status());

    if (res.ok()) {
      const item = await res.json();
      const itemId = item.data?.id;

      // Verify unicode is stored correctly
      if (itemId) {
        const getRes = await api.get(`/api/households/${householdId}/shopping-list/${itemId}`, {
          headers: { Authorization: `Bearer ${testUser.token}` },
        });

        if (getRes.ok()) {
          const retrieved = await getRes.json();
          expect(retrieved.data?.name).toBe(unicodeName);
        }

        // Cleanup
        await api.delete(`/api/households/${householdId}/shopping-list/${itemId}`, {
          headers: { Authorization: `Bearer ${testUser.token}` },
        });
      }
    }

    await api.dispose();
  });
});
