import { test, expect, devices } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';
const SHOT_ROOT = path.resolve(__dirname, '../test-results/surfaces');

// Definitive surface sweep (see surfaces.md): every route in the app, on BOTH
// desktop and mobile, swept for oddities and screenshotted for visual review.
//
// Oddity classes checked per surface:
//   - error boundary text / near-blank content
//   - document-level horizontal overflow
//   - per-element right-edge clipping (partially visible past the viewport;
//     fully off-screen elements are off-canvas by design and excluded)
//   - broken images (complete but naturalWidth === 0)
//   - interactive elements with no accessible name (a11y / AI-generated smell)
//   - AI artifacts in visible text: undefined / NaN / [object Object] / lorem /
//     TODO / FIXME placeholders
//   - bare currency CODES rendered where a symbol belongs ("GBP0")
//   - unexpected console / page errors
// TDD: asserts the CORRECT behavior (zero oddities), so it fails until fixed.

const STAMP = Date.now();
const TEST_EMAIL = `sweep_${STAMP}@example.com`;
const TEST_PASSWORD = 'Sweep123!';
const TEST_HOUSEHOLD = `SweepHouse${STAMP}`;

const VIEWPORTS = [
  { name: 'desktop', contextOpts: { viewport: { width: 1440, height: 900 } } },
  { name: 'mobile', contextOpts: { ...devices['iPhone 13'] } },
];

// Pre-auth surfaces (swept before logging in).
const PREAUTH = [
  { label: 'login', route: '/login' },
  { label: 'register', route: '/register' },
  { label: 'forgot-password', route: '/forgot-password' },
  { label: 'reset-password-invalid', route: '/reset-password?token=invalid-token-xyz' },
];

// Household views (nested under /household/:id/).
const HOUSEHOLD_VIEWS = [
  'dashboard',
  'calendar',
  'people',
  'pets',
  'vehicles',
  'profile',
  'meals',
  'shopping',
  'chores',
  'onboarding',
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

// Finance: overview + every tab key from FinanceView.jsx renderContent.
const FINANCE_TABS = [
  '',
  'budget',
  'ledger',
  'charges',
  'income',
  'banking',
  'savings',
  'invest',
  'pensions',
  'credit',
  'loans',
  'mortgage',
  'car',
  'goals',
  'plaid',
];

// Settings tabs (TabList order = TabPanel value order).
const SETTINGS_TABS = [0, 1, 2, 3, 4, 5];

// UtilityBar pop-out window targets.
const POPOUTS = [
  'calculator',
  'note-window',
  'savings-window',
  'investments-window',
  'pensions-window',
  'calendar-window',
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
      // Filter 429 rate-limit flood from machine-speed sweep navigation (test noise, not app bug)
      return consoleErrors.filter((t) => !/Failed to load resource/i.test(t) && !/429/i.test(t));
    },
  };
}

// Runs in the page: structural + a11y + AI-artifact oddity scan.
function scanPage() {
  const vw = document.documentElement.clientWidth;
  const bodyText = document.body.innerText || '';

  // Right-edge clipping: partially visible elements past the viewport edge.
  // Fully off-screen (left >= vw) = off-canvas by design (closed drawer).
  // Elements in horizontally-scrollable containers are reachable by scrolling, so excluded.
  const clipped = [];
  document.querySelectorAll('body *').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.left < vw && r.right > vw + 2) {
      // Check if element has a horizontally-scrollable ancestor
      let hasScrollableAncestor = false;
      let parent = el.parentElement;
      while (parent && parent !== document.body) {
        const style = window.getComputedStyle(parent);
        const overflowX = style.overflowX;
        if (
          (overflowX === 'auto' || overflowX === 'scroll') &&
          parent.scrollWidth > parent.clientWidth
        ) {
          hasScrollableAncestor = true;
          break;
        }
        parent = parent.parentElement;
      }
      if (!hasScrollableAncestor) {
        clipped.push({
          tag: el.tagName,
          name: el.getAttribute('name') || '',
          cls: String(el.className).slice(0, 40) || '',
          left: Math.round(r.left),
          right: Math.round(r.right),
        });
      }
    }
  });

  // Broken images: loaded (complete) but zero intrinsic width.
  const brokenImages = [...document.images]
    .filter((img) => img.complete && img.naturalWidth === 0 && (img.src || '').length > 0)
    .map((img) => (img.getAttribute('alt') || img.src).slice(0, 60));

  // Interactive elements with no accessible name.
  const nameless = [];
  document.querySelectorAll('button, a[href], [role="button"]').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return; // hidden, skip
    const name =
      (el.textContent || '').trim() ||
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.getAttribute('aria-labelledby') ||
      '';
    if (!name) nameless.push({ tag: el.tagName, cls: String(el.className).slice(0, 40) || '' });
  });

  // AI artifacts in visible text.
  const artifacts = [];
  const artifactPatterns = [
    [/\bundefined\b/, 'undefined'],
    [/\bNaN\b/, 'NaN'],
    [/\[object Object\]/, '[object Object]'],
    [/lorem ipsum/i, 'lorem ipsum'],
    [/\bTODO\b|\bFIXME\b/, 'TODO/FIXME'],
    [/\b(GBP|USD|EUR|JPY)(?![a-zA-Z])/, 'currency code'],
  ];
  artifactPatterns.forEach(([re, label]) => {
    const m = bodyText.match(re);
    if (m) artifacts.push(`${label}:"${m[0]}"`);
  });

  return {
    errorBoundary: /Something went wrong|Reload Application/i.test(bodyText),
    textLength: bodyText.trim().length,
    docOverflow: document.documentElement.scrollWidth > vw + 2,
    scrollWidth: document.documentElement.scrollWidth,
    clipped: clipped.slice(0, 5),
    brokenImages: brokenImages.slice(0, 5),
    nameless: nameless.slice(0, 5),
    artifacts,
  };
}

async function sweepSurface(page, shotDir, label, url, oddities, waitMs = 1200) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(waitMs);
  await page.screenshot({ path: path.join(shotDir, `${label}.png`), fullPage: false });
  const diag = await page.evaluate(scanPage);
  const tag = `[${label}]`;
  if (diag.errorBoundary) oddities.push(`${tag} ERROR BOUNDARY SHOWN`);
  if (diag.textLength < 30) oddities.push(`${tag} near-blank (textLength ${diag.textLength})`);
  if (diag.docOverflow)
    oddities.push(`${tag} document horizontal overflow (scrollW ${diag.scrollWidth})`);
  if (diag.clipped.length)
    oddities.push(`${tag} right-edge clipping ${JSON.stringify(diag.clipped)}`);
  if (diag.brokenImages.length)
    oddities.push(`${tag} broken images ${JSON.stringify(diag.brokenImages)}`);
  if (diag.nameless.length)
    oddities.push(`${tag} nameless interactive ${JSON.stringify(diag.nameless)}`);
  if (diag.artifacts.length)
    oddities.push(`${tag} text artifacts ${JSON.stringify(diag.artifacts)}`);
  console.log(
    `${tag} textLen ${diag.textLength} overflow ${diag.docOverflow} clipped ${diag.clipped.length} brokenImg ${diag.brokenImages.length} nameless ${diag.nameless.length} artifacts ${diag.artifacts.length}`
  );
}

test.describe('Definitive surface sweep (desktop + mobile)', () => {
  let householdId;
  let testUser = null;

  test.beforeAll(async ({ request }) => {
    const api = request;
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
    testUser = { token: loginData.data.token, householdId };
  });

  test.afterAll(async ({ request }) => {
    if (householdId && testUser) {
      await request.delete(`/api/households/${householdId}`, {
        headers: { Authorization: `Bearer ${testUser.token}` },
      });
    }
  });

  for (const vp of VIEWPORTS) {
    test(`${vp.name}: every surface renders cleanly`, async ({ browser }) => {
      test.setTimeout(600000);
      const shotDir = path.join(SHOT_ROOT, vp.name);
      fs.mkdirSync(shotDir, { recursive: true });
      const context = await browser.newContext(vp.contextOpts);
      const page = await context.newPage();
      const cap = attachErrorCapture(page);
      const oddities = [];

      // 1. Pre-auth surfaces (unauthenticated).
      for (const s of PREAUTH) {
        await sweepSurface(page, shotDir, s.label, `${BASE_URL}${s.route}`, oddities);
      }

      // 2. Log in via the UI.
      await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
      await page.getByPlaceholder('Email').fill(TEST_EMAIL);
      await page.getByPlaceholder('Password').fill(TEST_PASSWORD);
      await page.click('button[type="submit"]');
      await page.waitForURL(`**/household/${householdId}/**`, { timeout: 20000 });

      // 3. Household selector.
      await sweepSurface(
        page,
        shotDir,
        'select-household',
        `${BASE_URL}/select-household`,
        oddities
      );

      // 4. Household views.
      for (const view of HOUSEHOLD_VIEWS) {
        await sweepSurface(
          page,
          shotDir,
          view.replace(/\//g, '-'),
          `${BASE_URL}/household/${householdId}/${view}`,
          oddities
        );
      }

      // 5. Finance overview + tabs (tabs need the profile auto-set effect: extra wait).
      for (const tab of FINANCE_TABS) {
        const label = tab ? `finance-${tab}` : 'finance-overview';
        const qs = tab ? `?tab=${tab}` : '';
        await sweepSurface(
          page,
          shotDir,
          label,
          `${BASE_URL}/household/${householdId}/finance${qs}`,
          oddities,
          1800
        );
      }

      // 6. Settings tabs.
      for (const tab of SETTINGS_TABS) {
        await sweepSurface(
          page,
          shotDir,
          `settings-tab-${tab}`,
          `${BASE_URL}/household/${householdId}/settings?tab=${tab}`,
          oddities
        );
      }

      // 7. Pop-out window targets.
      for (const pop of POPOUTS) {
        await sweepSurface(page, shotDir, `popout-${pop}`, `${BASE_URL}/${pop}`, oddities);
      }

      cap.detach();
      const unexpected = cap.unexpected();
      if (unexpected.length) oddities.push(`CONSOLE ERRORS: ${unexpected.join(' | ')}`);
      if (cap.pageErrors.length) oddities.push(`PAGE ERRORS: ${cap.pageErrors.join(' | ')}`);

      fs.writeFileSync(
        path.join(shotDir, 'SUMMARY.json'),
        JSON.stringify({ viewport: vp.name, oddities }, null, 2)
      );
      if (oddities.length) {
        console.log(`\n[ODDITY] ${vp.name}: ${oddities.length} found`);
        oddities.forEach((o) => console.log(`  - ${o}`));
      } else {
        console.log(`\n[OK] ${vp.name}: all surfaces clean`);
      }
      expect(oddities).toEqual([]);
      await context.close();
    });
  }
});
