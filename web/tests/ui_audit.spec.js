import { test, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `uiaudit_${Date.now()}@example.com`;
const TEST_PASSWORD = 'UiAudit123!';
const TEST_HOUSEHOLD = 'UI Audit House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/ui-audit');

// All household sub-pages to audit
const PAGES = [
  'dashboard',
  'calendar',
  'people',
  'pets',
  'house',
  'house/assets',
  'house/details',
  'house/energy',
  'house/water',
  'house/waste',
  'house/council',
  'house/security',
  'house/notifications',
  'vehicles',
  'profile',
  'meals',
  'shopping',
  'chores',
  'finance',
  'settings',
];

test.describe('UI Audit', () => {
  let householdId;
  let testUser = null;

  test.beforeAll(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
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
    householdId = loginData.data.household.id;
    testUser = {
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      token: loginData.data.token,
      householdId,
    };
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

  // Single test: login ONCE, then visit every page. Avoids exhausting the
  // auth rate limiter (20 logins / IP / 15 min) that 20 separate logins would.
  test('audit all pages for UI oddities', async ({ page }) => {
    // 20 pages need more than the default 30s; one slow page (e.g. a polling
    // endpoint) must not consume the whole budget.
    test.setTimeout(240000);
    const allOddities = [];

    // Login once through the UI
    await page.context().clearCookies();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(testUser.email);
    await page.getByPlaceholder('Password').fill(testUser.password);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`, { timeout: 15000 });

    for (const pageName of PAGES) {
      const consoleErrors = [];
      const consoleWarnings = [];
      const pageErrors = [];
      const onConsole = (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
        if (msg.type() === 'warning') consoleWarnings.push(msg.text());
      };
      const onPageError = (err) => pageErrors.push(err.message);
      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      const slug = pageName.replace(/\//g, '-');
      let diagnostics = null;
      let navError = null;

      try {
        // domcontentloaded + fixed wait: avoids a single page with persistent
        // network activity (polling/websocket) hanging on networkidle forever.
        await page.goto(`${BASE_URL}/household/${householdId}/${pageName}`, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await page.waitForTimeout(2000);
        await page.screenshot({ path: path.join(SHOT_DIR, `${slug}.png`), fullPage: true });

        diagnostics = await page.evaluate(() => {
          const result = {};
          result.horizontalOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth;
          result.scrollWidth = document.documentElement.scrollWidth;
          result.clientWidth = document.documentElement.clientWidth;
          const imgs = Array.from(document.querySelectorAll('img'));
          result.brokenImages = imgs
            .filter((i) => i.complete && i.naturalWidth === 0)
            .map((i) => i.src);
          result.totalImages = imgs.length;
          const vw = document.documentElement.clientWidth;
          const overflowing = [];
          // Ignore intentional off-screen elements: the visually-hidden "skip to
          // content" link (far-negative left) and closed overlay surfaces (drawer /
          // sheet / popover / modal translated off-canvas). Only flag genuine
          // in-flow content that spills past the viewport.
          const isOverlay = (el) => {
            const cls = (el.className || '').toString();
            return /MuiDrawer|MuiSheet|MuiPopover|MuiModal|MuiDialog/.test(cls);
          };
          document.querySelectorAll('body *').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width <= 0) return;
            if (r.left < -50) return; // hidden off-screen (skip link, etc.)
            if (
              isOverlay(el) ||
              el.closest('[class*="MuiDrawer"],[class*="MuiSheet"],[class*="MuiPopover"]')
            )
              return;
            if (r.right > vw + 2) {
              overflowing.push({
                tag: el.tagName,
                cls: (el.className || '').toString().slice(0, 40),
                right: Math.round(r.right),
                left: Math.round(r.left),
              });
            }
          });
          result.overflowingElements = overflowing.slice(0, 10);
          result.textLength = (document.body.innerText || '').trim().length;
          result.h1 = Array.from(document.querySelectorAll('h1'))
            .map((h) => h.innerText.trim())
            .slice(0, 3);
          return result;
        });
      } catch (err) {
        navError = err.message;
      }

      page.off('console', onConsole);
      page.off('pageerror', onPageError);

      const oddities = [];
      if (navError) oddities.push(`NAVIGATION ERROR: ${navError}`);
      if (diagnostics) {
        if (diagnostics.horizontalOverflow)
          oddities.push(
            `HORIZONTAL OVERFLOW (scrollW ${diagnostics.scrollWidth} > clientW ${diagnostics.clientWidth})`
          );
        if (diagnostics.brokenImages.length)
          oddities.push(`BROKEN IMAGES: ${diagnostics.brokenImages.join(', ')}`);
        if (diagnostics.overflowingElements.length)
          oddities.push(`OVERFLOWING ELEMENTS: ${JSON.stringify(diagnostics.overflowingElements)}`);
        if (diagnostics.textLength < 50)
          oddities.push(`NEARLY EMPTY PAGE (textLength ${diagnostics.textLength})`);
      }
      if (consoleErrors.length) oddities.push(`CONSOLE ERRORS: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) oddities.push(`PAGE ERRORS: ${pageErrors.join(' | ')}`);

      const report = {
        page: pageName,
        url: `${BASE_URL}/household/${householdId}/${pageName}`,
        consoleErrors,
        consoleWarnings,
        pageErrors,
        diagnostics,
        navError,
      };
      fs.writeFileSync(path.join(SHOT_DIR, `${slug}.json`), JSON.stringify(report, null, 2));

      if (oddities.length) {
        allOddities.push({ page: pageName, oddities });
        console.log(`\n[UI ODDITY] ${pageName}:`);
        oddities.forEach((o) => console.log(`  - ${o}`));
      } else {
        console.log(`[OK] ${pageName}`);
      }
    }

    // Write a summary of all oddities
    fs.writeFileSync(path.join(SHOT_DIR, 'SUMMARY.json'), JSON.stringify(allOddities, null, 2));
    console.log(
      `\n=== AUDIT COMPLETE: ${allOddities.length} pages with oddities out of ${PAGES.length} ===`
    );
  });
});
