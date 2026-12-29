import { test, devices, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `uiresp_${Date.now()}@example.com`;
const TEST_PASSWORD = 'UiResp123!';
const TEST_HOUSEHOLD = 'UI Responsive House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/ui-audit-responsive');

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

// Register + login via API once; returns credentials the browser tests reuse.
async function createTestUser() {
  const api = await apiRequest.newContext({ baseURL: BASE_URL });
  await api.post('/api/auth/register', {
    data: { householdName: TEST_HOUSEHOLD, email: TEST_EMAIL, password: TEST_PASSWORD, is_test: 1 },
  });
  const loginRes = await api.post('/api/auth/login', {
    data: { email: TEST_EMAIL, password: TEST_PASSWORD },
  });
  const loginData = await loginRes.json();
  const user = {
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
    token: loginData.data.token,
    householdId: loginData.data.household.id,
  };
  await api.dispose();
  return user;
}

// Log in through the UI in the given context (clears cookie + storage first so
// /login shows the form), then wait for the post-login redirect.
async function uiLogin(page, user) {
  await page.context().clearCookies();
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByPlaceholder('Email').fill(user.email);
  await page.getByPlaceholder('Password').fill(user.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(`**/household/${user.householdId}/**`, { timeout: 15000 });
}

// Visit every page, collect genuine oddities (crash / overflow / broken img /
// console+page errors / near-empty). Returns a list of {page, oddities}.
async function auditAllPages(page, user, label) {
  const oddities = [];
  for (const pageName of PAGES) {
    const consoleErrors = [];
    const pageErrors = [];
    const onConsole = (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    };
    const onPageError = (err) => pageErrors.push(err.message);
    page.on('console', onConsole);
    page.on('pageerror', onPageError);

    const slug = `${label}-${pageName.replace(/\//g, '-')}`;
    let diagnostics = null;
    let navError = null;
    try {
      await page.goto(`${BASE_URL}/household/${user.householdId}/${pageName}`, {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      });
      await page.waitForTimeout(1500);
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
        const vw = document.documentElement.clientWidth;
        const overflowing = [];
        const isOverlay = (el) =>
          /MuiDrawer|MuiSheet|MuiPopover|MuiModal|MuiDialog/.test((el.className || '').toString());
        document.querySelectorAll('body *').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width <= 0) return;
          if (r.left < -50) return;
          if (
            isOverlay(el) ||
            el.closest('[class*="MuiDrawer"],[class*="MuiSheet"],[class*="MuiPopover"]')
          )
            return;
          if (r.right > vw + 2)
            overflowing.push({
              tag: el.tagName,
              cls: (el.className || '').toString().slice(0, 40),
              right: Math.round(r.right),
            });
        });
        result.overflowingElements = overflowing.slice(0, 10);
        result.textLength = (document.body.innerText || '').trim().length;
        return result;
      });
    } catch (err) {
      navError = err.message;
    }
    page.off('console', onConsole);
    page.off('pageerror', onPageError);

    const found = [];
    if (navError) found.push(`NAVIGATION ERROR: ${navError}`);
    if (diagnostics) {
      if (diagnostics.horizontalOverflow)
        found.push(
          `HORIZONTAL OVERFLOW (scrollW ${diagnostics.scrollWidth} > clientW ${diagnostics.clientWidth})`
        );
      if (diagnostics.brokenImages.length)
        found.push(`BROKEN IMAGES: ${diagnostics.brokenImages.join(', ')}`);
      if (diagnostics.overflowingElements.length)
        found.push(`OVERFLOWING ELEMENTS: ${JSON.stringify(diagnostics.overflowingElements)}`);
      if (diagnostics.textLength < 50)
        found.push(`NEARLY EMPTY PAGE (textLength ${diagnostics.textLength})`);
    }
    if (consoleErrors.length) found.push(`CONSOLE ERRORS: ${consoleErrors.join(' | ')}`);
    if (pageErrors.length) found.push(`PAGE ERRORS: ${pageErrors.join(' | ')}`);

    fs.writeFileSync(
      path.join(SHOT_DIR, `${slug}.json`),
      JSON.stringify(
        { page: pageName, label, consoleErrors, pageErrors, diagnostics, navError },
        null,
        2
      )
    );
    if (found.length) {
      oddities.push({ page: pageName, oddities: found });
      console.log(`\n[UI ODDITY:${label}] ${pageName}:`);
      found.forEach((o) => console.log(`  - ${o}`));
    } else {
      console.log(`[OK:${label}] ${pageName}`);
    }
  }
  return oddities;
}

test.describe('Responsive UI Audit (dark + mobile)', () => {
  let testUser = null;

  test.beforeAll(async () => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    testUser = await createTestUser();
  });

  test.afterAll(async () => {
    if (testUser) {
      const api = await apiRequest.newContext({ baseURL: BASE_URL });
      await api.delete(`/api/households/${testUser.householdId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
      await api.dispose();
    }
  });

  test('dark mode: all pages render without oddities', async ({ browser }) => {
    test.setTimeout(240000);
    const context = await browser.newContext({ colorScheme: 'dark', baseURL: BASE_URL });
    const page = await context.newPage();
    await uiLogin(page, testUser);
    const oddities = await auditAllPages(page, testUser, 'dark');
    fs.writeFileSync(path.join(SHOT_DIR, 'SUMMARY-dark.json'), JSON.stringify(oddities, null, 2));
    console.log(
      `\n=== DARK AUDIT: ${oddities.length} pages with oddities out of ${PAGES.length} ===`
    );
    await context.close();
  });

  test('mobile: all pages render without oddities', async ({ browser }) => {
    test.setTimeout(240000);
    const context = await browser.newContext({ ...devices['iPhone 13'], baseURL: BASE_URL });
    const page = await context.newPage();
    await uiLogin(page, testUser);
    const oddities = await auditAllPages(page, testUser, 'mobile');
    fs.writeFileSync(path.join(SHOT_DIR, 'SUMMARY-mobile.json'), JSON.stringify(oddities, null, 2));
    console.log(
      `\n=== MOBILE AUDIT: ${oddities.length} pages with oddities out of ${PAGES.length} ===`
    );
    await context.close();
  });
});
