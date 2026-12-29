const request = require('supertest');
const express = require('express');
const { authLimiter } = require('../../middleware/rate_limiter');

describe('API Rate Limiting Middleware', () => {
  let testApp;

  beforeAll(() => {
    // Create a dedicated app for this test to avoid interfering with global state
    testApp = express();
    testApp.use(express.json());
    testApp.post('/login', authLimiter, (req, res) => res.status(200).json({ ok: true }));
    testApp.get('/profile', authLimiter, (req, res) => res.status(200).json({ ok: true }));
  });

  it('should block auth requests after too many attempts', async () => {
    // Auth limit is 20 in test environment.
    const attempts = 25;
    let hit429 = false;

    for (let i = 0; i < attempts; i++) {
      const res = await request(testApp)
        .post('/login')
        .send({ email: `rate-${Date.now()}-${i}@limit.com` });

      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }

    expect(hit429).toBe(true);
  }, 30000);

  it('should NOT bypass limit when bypass header is present (security fix)', async () => {
    // SECURITY: The x-bypass-maintenance header was removed as a security backdoor.
    // Rate limits should still apply even with the header present.
    const attempts = 25; // Exceed the limit of 20
    const promises = [];
    for (let i = 0; i < attempts; i++) {
      promises.push(
        request(testApp)
          .post('/login')
          .set('x-bypass-maintenance', 'true')
          .send({ email: 'rate@limit.com' })
      );
    }
    const responses = await Promise.all(promises);
    const blocked = responses.filter((r) => r.status === 429);
    // Should have some blocked requests (rate limit still applies)
    expect(blocked.length).toBeGreaterThan(0);
  });

  it('should NOT rate-limit GET requests (session validation is not a brute-force vector)', async () => {
    // GET /auth/profile (checkAuth) fires on every full page load. The frontend
    // treats ANY error on it as "unauthenticated" and redirects to /login, so a
    // 429 here logs the user out. Rate-limiting read-only session validation at
    // the login-attempt level (20/15min per IP) therefore logs out active users
    // who reload frequently or share an IP (NAT). GETs must be exempt.
    const attempts = 25; // Exceed the limit of 20
    let hit429 = false;

    for (let i = 0; i < attempts; i++) {
      const res = await request(testApp).get('/profile');
      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }

    expect(hit429).toBe(false);
  }, 30000);
});
