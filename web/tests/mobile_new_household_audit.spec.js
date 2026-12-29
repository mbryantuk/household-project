import { test, expect, devices, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `mobnew_${Date.now()}@example.com`;
const TEST_PASSWORD = 'Mobnew123!';
const TEST_HOUSEHOLD = 'Mobnew House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/mobnew');

// User-reported: "mobile oddities on new household". A freshly registered
// household has empty data + onboarding state, which is exactly where layout
// overflow / blank-content / console-error oddities tend to hide. This sweeps
// every household view on an iPhone-13 viewport and flags:
//   - horizontal overflow (scrollWidth > clientWidth)
//   - error-boundary text
//   - near-blank content
//   - unexpected console / page errors
// TDD: asserts the CORRECT behavior (no oddities), so it fails until fixed.

// Main household views + the house/* subviews.
const VIEWS = [
  'dashboard',
  'onboarding',
  'calendar',
  'people',
  'pets',
  'vehicles',
  'profile',
  'meals',
  'shopping',
  'chores',
  'finance',
  'settings',
  'house',
  'house/assets',
  'house/details',
  'house/energy',
  'house/water',
  'house/waste',
  'house/council',
  'house/security',
  'house/notifications',
];

function attachErrorCapture(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const onConsole = (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  };
  const onPageError = (err) => pageErrors.push(err.message);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  return {
    consoleErrors,
    pageErrors,
    detach() {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    },
    unexpected() {
      return consoleErrors.filter((t) => !/Failed to load resource/i.test(t));
    },
  };
}

test.describe('Mobile oddities on a NEW household', () => {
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

  test('every household view renders cleanly on mobile (new household)', async ({ browser }) => {
    test.setTimeout(240000);
    const context = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await context.newPage();
    const cap = attachErrorCapture(page);
    const oddities = [];

    // Log in via the UI on the mobile viewport.
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('Email').fill(testUser.email);
    await page.getByPlaceholder('Password').fill(testUser.password);
    await page.click('button[type="submit"]');
    await page.waitForURL(`**/household/${householdId}/**`, { timeout: 20000 });
    await page.waitForTimeout(800);

    for (const view of VIEWS) {
      const url = `${BASE_URL}/household/${householdId}/${view}`;
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(1400);
      await page.screenshot({
        path: path.join(SHOT_DIR, `m-${view.replace(/\//g, '-')}.png`),
        fullPage: false,
      });

      const diag = await page.evaluate(() => {
        const bodyText = document.body.innerText || '';
        const de = document.documentElement;
        // Find any element wider than the viewport (overflow culprit).
        let widest = null;
        const vw = de.clientWidth;
        document.querySelectorAll('body *').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > vw + 2 && r.height > 0) {
            if (!widest || r.width > widest.width) {
              widest = {
                width: Math.round(r.width),
                tag: el.tagName,
                cls: (el.className && String(el.className).slice(0, 60)) || '',
              };
            }
          }
        });
        return {
          errorBoundary: /Something went wrong|Reload Application/i.test(bodyText),
          horizontalOverflow: de.scrollWidth > de.clientWidth + 2,
          scrollWidth: de.scrollWidth,
          clientWidth: de.clientWidth,
          textLength: bodyText.trim().length,
          bodyText,
          widest,
        };
      });

      const tag = `[mobile ${view}]`;
      if (diag.errorBoundary) oddities.push(`${tag} ERROR BOUNDARY SHOWN`);
      if (diag.horizontalOverflow)
        oddities.push(
          `${tag} horizontal overflow (scrollW ${diag.scrollWidth} > clientW ${diag.clientWidth}) widest=${JSON.stringify(diag.widest)}`
        );
      if (diag.textLength < 30) oddities.push(`${tag} near-blank (textLength ${diag.textLength})`);
      // Currency oddity: the server stores household.currency as an ISO code ('GBP')
      // but widgets concatenate it as a display symbol, rendering "GBP0" instead of "£0".
      // A bare currency code in visible text is the tell. Note: \bGBP\b does NOT match
      // "GBP0" (P and 0 are both word chars, no boundary), so use a negative lookahead
      // for a following letter instead — that catches "GBP0", "GBP 0", and " GBP ".
      const codeMatch = diag.bodyText.match(/\b(GBP|USD|EUR|JPY)(?![a-zA-Z])/);
      if (codeMatch)
        oddities.push(`${tag} currency CODE rendered in text (expected symbol): "${codeMatch[0]}"`);
      console.log(
        `${tag} textLength ${diag.textLength}, overflow ${diag.horizontalOverflow}, errorBoundary ${diag.errorBoundary}${diag.widest ? `, widest ${JSON.stringify(diag.widest)}` : ''}`
      );
    }

    cap.detach();
    const unexpected = cap.unexpected();
    if (unexpected.length) oddities.push(`CONSOLE ERRORS: ${unexpected.join(' | ')}`);
    if (cap.pageErrors.length) oddities.push(`PAGE ERRORS: ${cap.pageErrors.join(' | ')}`);

    fs.writeFileSync(
      path.join(SHOT_DIR, 'SUMMARY.json'),
      JSON.stringify({ oddities, viewCount: VIEWS.length }, null, 2)
    );
    if (oddities.length) {
      console.log(`\n[ODDITY] mobile new-household: ${oddities.length} found`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else {
      console.log(`\n[OK] mobile new-household: all ${VIEWS.length} views clean`);
    }
    expect(oddities).toEqual([]);
    await context.close();
  });
});
