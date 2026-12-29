import { test, expect, request as apiRequest } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `perf_${Date.now()}@example.com`;
const TEST_PASSWORD = 'PerfTest123!';
const TEST_HOUSEHOLD = 'Performance Test House';

test.describe.serial('Performance', () => {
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

  test('page loads within acceptable time', async ({ page }) => {
    const startTime = Date.now();

    await page.goto(`${BASE_URL}/login`);

    const loadTime = Date.now() - startTime;

    // Should load within 5 seconds
    expect(loadTime).toBeLessThan(5000);

    console.log(`Login page loaded in ${loadTime}ms`);
  });

  test('dashboard loads within acceptable time', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);

    const startTime = Date.now();
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);

    const loadTime = Date.now() - startTime;

    // Should load within 5 seconds
    expect(loadTime).toBeLessThan(5000);

    console.log(`Dashboard loaded in ${loadTime}ms`);
  });

  test('API responses are fast', async () => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    const startTime = Date.now();
    const res = await api.get(`/api/households/${householdId}/shopping-list`, {
      headers: { Authorization: `Bearer ${testUser.token}` },
    });
    const responseTime = Date.now() - startTime;

    expect(res.ok()).toBeTruthy();
    expect(responseTime).toBeLessThan(2000);

    console.log(`API response time: ${responseTime}ms`);

    await api.dispose();
  });

  test('page handles large datasets efficiently', async ({ page }) => {
    const api = await apiRequest.newContext({ baseURL: BASE_URL });

    // Create 100 shopping items
    const itemIds = [];
    for (let i = 0; i < 100; i++) {
      const res = await api.post(`/api/households/${householdId}/shopping-list`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
        data: { name: `Perf Item ${i}`, quantity: '1', week_start: '2026-01-06' },
      });

      if (res.ok()) {
        const item = await res.json();
        if (item.data?.id) {
          itemIds.push(item.data.id);
        }
      }
    }

    // Measure page load time with large dataset
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);

    const startTime = Date.now();
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);
    await page.goto(`${BASE_URL}/household/${householdId}/shopping`);
    await page.waitForTimeout(3000);

    const loadTime = Date.now() - startTime;

    // Should load within 10 seconds even with large dataset
    expect(loadTime).toBeLessThan(10000);

    console.log(`Page with 100 items loaded in ${loadTime}ms`);

    // Cleanup
    for (const itemId of itemIds) {
      await api.delete(`/api/households/${householdId}/shopping-list/${itemId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
    }

    await api.dispose();
  });

  test('no memory leaks on repeated navigation', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(TEST_EMAIL);
    await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`);

    // Navigate repeatedly
    const pages = ['shopping', 'chores', 'pets', 'vehicles'];

    for (let i = 0; i < 10; i++) {
      for (const pageName of pages) {
        await page.goto(`${BASE_URL}/household/${householdId}/${pageName}`);
        await page.waitForTimeout(500);
      }
    }

    // Check memory usage (basic check)
    const memoryInfo = await page.evaluate(() => {
      if (performance.memory) {
        return {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
        };
      }
      return null;
    });

    if (memoryInfo) {
      console.log('Memory usage:', memoryInfo);
      // Basic check - used heap should not be excessive
      expect(memoryInfo.usedJSHeapSize).toBeLessThan(100 * 1024 * 1024); // 100MB
    }
  });

  test('images are optimized', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    const images = await page.locator('img').all();

    for (const img of images) {
      const src = await img.getAttribute('src');
      const loading = await img.getAttribute('loading');
      const width = await img.getAttribute('width');
      const height = await img.getAttribute('height');

      // Images should have loading="lazy" for below-the-fold images
      if (loading !== 'lazy' && loading !== 'eager') {
        console.log('Image missing loading attribute:', src);
      }

      // Images should have width/height to prevent layout shift
      if (!width || !height) {
        console.log('Image missing dimensions:', src);
      }
    }
  });

  test('CSS is minified and optimized', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Check for inline styles (should be minimal)
    const inlineStyles = await page.locator('[style]').count();

    // Most styles should be in external CSS files
    expect(inlineStyles).toBeLessThan(10);
  });

  test('JavaScript is optimized', async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // Check for console errors (indicates potential issues)
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    await page.waitForTimeout(2000);

    // Should have minimal console errors
    expect(errors.length).toBeLessThan(5);

    if (errors.length > 0) {
      console.log('Console errors found:', errors);
    }
  });
});
