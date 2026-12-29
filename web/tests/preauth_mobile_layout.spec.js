import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://localhost:4001';

// User-reported mobile bugs on /register:
//   1. "on mobile last name is off the page" — the First/Last name flex row
//      overflows narrow viewports (flex items default to min-width:auto, so the
//      inputs can't shrink below their intrinsic width and push Last Name off).
//   2. "and no scroll" — App.jsx GlobalStyles locks html/body/#root to
//      height:100dvh + overflow:hidden (by design, for the app shell's internal
//      scroll containers). Tall PRE-AUTH pages rendered inside that shell get
//      clipped with no way to scroll.
// The existing mobile audit (mobile_new_household_audit.spec.js) registers via
// API and only sweeps authenticated household views, so /register and friends
// were never covered — and its overflow check is horizontal-only, so vertical
// unreachability is invisible to it even on covered views. This spec closes
// both gaps for the pre-auth pages.
// TDD: asserts the CORRECT behavior — fails on the unfixed build.

// Narrow Android-class viewport (360px) — the width class where the user
// reported "last name off the page". Stricter than the audit's iPhone 13.
const MOBILE = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };

// Scroll like a real user: wheel events only move containers that are actually
// user-scrollable. If the page has no scroll mechanism (the bug), the target
// never comes into view. Deliberately NOT using scrollIntoView: overflow:hidden
// containers are still PROGRAMMATICALLY scrollable, which would mask the bug.
async function scrollToMakeVisible(page, locator) {
  const vp = page.viewportSize();
  for (let i = 0; i < 15; i++) {
    const box = await locator.boundingBox();
    if (box && box.y >= 0 && box.y + box.height <= vp.height) return box;
    await page.mouse.move(vp.width / 2, vp.height / 2);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(120);
  }
  return locator.boundingBox();
}

async function expectNoElementPastRightEdge(page, label) {
  const culprits = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    document.querySelectorAll('body *').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.right > vw + 2) {
        out.push({
          tag: el.tagName,
          name: el.getAttribute('name') || '',
          right: Math.round(r.right),
          vw,
        });
      }
    });
    return out.slice(0, 5);
  });
  expect(culprits, `${label}: elements extend past the right viewport edge`).toEqual([]);
}

test.describe('Pre-auth pages on a 360px mobile viewport', () => {
  test('/register: Last Name fits on screen (no horizontal overflow)', async ({ browser }) => {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/register`, { waitUntil: 'networkidle' });

    await expectNoElementPastRightEdge(page, '/register');

    const lastName = page.locator('input[name="lastName"]');
    await expect(lastName).toBeVisible();
    const box = await lastName.boundingBox();
    const vp = page.viewportSize();
    expect(
      box.x + box.width,
      `Last Name input extends past the right edge (right=${Math.round(box.x + box.width)}, vp=${vp.width})`
    ).toBeLessThanOrEqual(vp.width);
    await context.close();
  });

  test('/register: Register button reachable by user scrolling', async ({ browser }) => {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/register`, { waitUntil: 'networkidle' });

    const submit = page.getByRole('button', { name: 'Register' });
    await expect(submit).toBeAttached();
    const box = await scrollToMakeVisible(page, submit);
    const vp = page.viewportSize();
    expect(box, 'Register button not found').not.toBeNull();
    expect(
      box.y + box.height,
      `Register button unreachable after scrolling (y=${Math.round(box.y)}, h=${Math.round(box.height)}, vp=${vp.height}) — page has no scroll mechanism`
    ).toBeLessThanOrEqual(vp.height);
    await context.close();
  });

  test('/login: submit reachable by user scrolling, nothing past right edge', async ({
    browser,
  }) => {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });

    await expectNoElementPastRightEdge(page, '/login');
    const submit = page.locator('button[type="submit"]');
    await expect(submit).toBeAttached();
    const box = await scrollToMakeVisible(page, submit);
    const vp = page.viewportSize();
    expect(box, 'Login submit button not found').not.toBeNull();
    expect(
      box.y + box.height,
      `Login submit unreachable after scrolling (y=${Math.round(box.y)}, h=${Math.round(box.height)}, vp=${vp.height})`
    ).toBeLessThanOrEqual(vp.height);
    await context.close();
  });

  test('/forgot-password: submit reachable by user scrolling, nothing past right edge', async ({
    browser,
  }) => {
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/forgot-password`, { waitUntil: 'networkidle' });

    await expectNoElementPastRightEdge(page, '/forgot-password');
    const submit = page.locator('button[type="submit"]');
    await expect(submit).toBeAttached();
    const box = await scrollToMakeVisible(page, submit);
    const vp = page.viewportSize();
    expect(box, 'Forgot-password submit button not found').not.toBeNull();
    expect(
      box.y + box.height,
      `Forgot-password submit unreachable after scrolling (y=${Math.round(box.y)}, h=${Math.round(box.height)}, vp=${vp.height})`
    ).toBeLessThanOrEqual(vp.height);
    await context.close();
  });
});
