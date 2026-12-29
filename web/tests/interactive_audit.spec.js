import { test, expect, request as apiRequest } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const TEST_EMAIL = `interactive_${Date.now()}@example.com`;
const TEST_PASSWORD = 'Interactive123!';
const TEST_HOUSEHOLD = 'Interactive House';
const SHOT_DIR = path.resolve(__dirname, '../test-results/interactive');

// Interactive / global-UI surfaces the page-level audits never touched:
//  1. CommandBar (kbar, Ctrl+K) — open, search, navigate.
//  2. Dark mode (defaultMode="system" + emulateMedia) — views must render cleanly.
//  3. OfflineOverlay — appears on offline, disappears on reconnect.
// LockScreen is intentionally excluded: it requires a registered passkey + WebAuthn
// assertion, which cannot be driven headlessly.

const DARK_VIEWS = ['dashboard', 'people', 'finance', 'settings'];

async function uiLogin(page, testUser, householdId) {
  await page.context().clearCookies();
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByPlaceholder('Email').fill(testUser.email);
  await page.getByPlaceholder('Password').fill(testUser.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(`**/household/${householdId}/**`, { timeout: 15000 });
}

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

test.describe('Interactive & Global UI', () => {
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

  test('CommandBar opens, searches, and navigates', async ({ page }) => {
    test.setTimeout(120000);
    const cap = attachErrorCapture(page);
    const oddities = [];

    await uiLogin(page, testUser, householdId);
    await page.waitForTimeout(800);

    // Open the command palette with Ctrl+K (kbar default trigger = $mod+k).
    await page.keyboard.press('Control+k');
    const searchBox = page.locator('.kbar-search');
    let searchVisible = true;
    try {
      await searchBox.waitFor({ state: 'visible', timeout: 5000 });
    } catch {
      searchVisible = false;
    }
    if (!searchVisible) {
      oddities.push('CommandBar did not open on Ctrl+K (search input not visible)');
    } else {
      await searchBox.fill('finance');
      await page.waitForTimeout(600);
      await page.screenshot({
        path: path.join(SHOT_DIR, 'commandbar-finance.png'),
        fullPage: false,
      });

      const bodyText = await page.evaluate(() => document.body.innerText || '');
      if (!/Finance/i.test(bodyText))
        oddities.push('No "Finance" result rendered for query "finance"');

      // Execute the top result and confirm navigation.
      await page.keyboard.press('Enter');
      try {
        await page.waitForURL('**/finance', { timeout: 6000 });
      } catch {
        oddities.push(`Enter on "finance" result did not navigate to /finance (url=${page.url()})`);
      }
    }

    cap.detach();
    const unexpected = cap.unexpected();
    if (unexpected.length) oddities.push(`CONSOLE ERRORS: ${unexpected.join(' | ')}`);
    if (cap.pageErrors.length) oddities.push(`PAGE ERRORS: ${cap.pageErrors.join(' | ')}`);

    fs.writeFileSync(
      path.join(SHOT_DIR, 'commandbar-SUMMARY.json'),
      JSON.stringify({ oddities }, null, 2)
    );
    if (oddities.length) {
      console.log(`\n[ODDITY] commandbar:`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else console.log(`\n[OK] commandbar: opened, searched, navigated`);
    expect(oddities).toEqual([]);
  });

  test('dark mode renders views without oddities', async ({ page }) => {
    test.setTimeout(120000);
    const cap = attachErrorCapture(page);
    const oddities = [];

    await uiLogin(page, testUser, householdId);
    // defaultMode="system" → emulate the OS preference to resolve dark.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`${BASE_URL}/household/${householdId}/dashboard`, {
      waitUntil: 'networkidle',
      timeout: 20000,
    });
    await page.waitForTimeout(1200);

    // Confirm dark mode actually resolved (otherwise this test is meaningless).
    const schemeProbe = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      const lum = (rgbStr) => {
        const m = rgbStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (!m) return null;
        return 0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3];
      };
      return {
        colorScheme: cs.colorScheme,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        htmlBg: getComputedStyle(document.documentElement).backgroundColor,
        bodyLum: lum(getComputedStyle(document.body).backgroundColor),
        htmlLum: lum(getComputedStyle(document.documentElement).backgroundColor),
        paletteBody: cs.getPropertyValue('--joy-palette-background-body').trim(),
      };
    });
    console.log(`[dark-probe] ${JSON.stringify(schemeProbe)}`);
    const isDark =
      schemeProbe.colorScheme === 'dark' ||
      (schemeProbe.bodyLum !== null && schemeProbe.bodyLum < 100) ||
      (schemeProbe.htmlLum !== null && schemeProbe.htmlLum < 100);
    if (!isDark) oddities.push(`dark mode did not resolve (probe=${JSON.stringify(schemeProbe)})`);

    for (const view of DARK_VIEWS) {
      await page.goto(`${BASE_URL}/household/${householdId}/${view}`, {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(SHOT_DIR, `dark-${view}.png`), fullPage: true });
      const diag = await page.evaluate(() => {
        const bodyText = document.body.innerText || '';
        return {
          errorBoundary: /Something went wrong|Reload Application/i.test(bodyText),
          horizontalOverflow:
            document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
          textLength: bodyText.trim().length,
        };
      });
      const tag = `[dark ${view}]`;
      if (diag.errorBoundary) oddities.push(`${tag} ERROR BOUNDARY SHOWN`);
      if (diag.horizontalOverflow) oddities.push(`${tag} horizontal overflow`);
      if (diag.textLength < 50) oddities.push(`${tag} near-blank (textLength ${diag.textLength})`);
      console.log(
        `${tag} textLength ${diag.textLength}, errorBoundary ${diag.errorBoundary}, overflow ${diag.horizontalOverflow}`
      );
    }

    cap.detach();
    const unexpected = cap.unexpected();
    if (unexpected.length) oddities.push(`CONSOLE ERRORS: ${unexpected.join(' | ')}`);
    if (cap.pageErrors.length) oddities.push(`PAGE ERRORS: ${cap.pageErrors.join(' | ')}`);

    fs.writeFileSync(
      path.join(SHOT_DIR, 'dark-SUMMARY.json'),
      JSON.stringify({ oddities, schemeProbe }, null, 2)
    );
    if (oddities.length) {
      console.log(`\n[ODDITY] dark mode:`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else console.log(`\n[OK] dark mode: all views rendered`);
    expect(oddities).toEqual([]);
  });

  test('offline overlay appears and clears on reconnect', async ({ page }) => {
    test.setTimeout(120000);
    const cap = attachErrorCapture(page);
    const oddities = [];

    await uiLogin(page, testUser, householdId);
    await page.waitForTimeout(500);

    // NOTE: detect the overlay via its unique "Retry Connection" button, NOT the
    // "Connection Lost" heading — NetworkStatusBanner keeps its "Network Connection
    // Lost..." text in innerText even when online (it is pushed off-screen with
    // transform: translateY(-100%), which does not remove it from innerText).
    const overlayVisible = () =>
      page.evaluate(() => (document.body.innerText || '').includes('Retry Connection'));

    await page.context().setOffline(true);
    await page.waitForTimeout(800);
    const overlayShown = await overlayVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'offline-overlay.png'), fullPage: false });
    if (!overlayShown) oddities.push('OfflineOverlay did not appear after going offline');

    await page.context().setOffline(false);
    await page.waitForTimeout(800);
    const overlayGone = !(await overlayVisible());
    if (!overlayGone) oddities.push('OfflineOverlay did not clear after reconnecting');

    cap.detach();
    const unexpected = cap.unexpected();
    // Offline periods legitimately produce failed-resource console errors; only flag
    // errors that are not network-related.
    const nonNetwork = unexpected.filter(
      (t) => !/net::ERR|Failed to fetch|network|offline/i.test(t)
    );
    if (nonNetwork.length) oddities.push(`CONSOLE ERRORS: ${nonNetwork.join(' | ')}`);
    if (cap.pageErrors.length) oddities.push(`PAGE ERRORS: ${cap.pageErrors.join(' | ')}`);

    fs.writeFileSync(
      path.join(SHOT_DIR, 'offline-SUMMARY.json'),
      JSON.stringify({ oddities }, null, 2)
    );
    if (oddities.length) {
      console.log(`\n[ODDITY] offline:`);
      oddities.forEach((o) => console.log(`  - ${o}`));
    } else console.log(`\n[OK] offline: overlay appeared and cleared`);
    expect(oddities).toEqual([]);
  });
});
