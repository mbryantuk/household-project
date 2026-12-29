const request = require('supertest');
const app = require('../../App');
const { db } = require('../../db/index');
const { users } = require('../../db/schema');
const { eq } = require('drizzle-orm');

/**
 * Regression coverage for two admin endpoints the frontend calls but the
 * server never implemented:
 *
 * 1. GET /api/admin/backups/download/:filename — the tenant-export flow
 *    (HouseholdDetailsView, HouseholdSettings, AdminSettings) calls
 *    GET /admin/households/:id/export, gets a filename back, then downloads
 *    it from this path. The route did not exist, so every ZIP export 404'd
 *    at the download step.
 *
 * 2. POST /api/admin/health-check/trigger — AdminSettings' "Run Health
 *    Check" button posts here; results surface via GET /admin/nightly-health
 *    (test_results table). The route did not exist, so the button always
 *    failed and nightly-health could never have any rows (nothing ever
 *    wrote to test_results).
 */
describe('🛠️ Admin export download + health-check trigger', () => {
  let adminToken;
  let householdId;
  const email = `admin-missing-${Date.now()}@example.com`;

  beforeAll(async () => {
    await request(app).post('/api/auth/register').send({
      householdName: 'Admin Missing House',
      email,
      password: 'Password123!',
    });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    adminToken = loginRes.body.data.token;
    householdId = loginRes.body.data.household.id;

    // Promote to system admin (the /admin router gates on systemRole).
    await db.update(users).set({ systemRole: 'admin' }).where(eq(users.email, email));
  });

  afterAll(async () => {
    await request(app)
      .delete(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${adminToken}`);
  });

  describe('GET /api/admin/backups/download/:filename', () => {
    test('downloads the zip produced by the tenant export flow', async () => {
      const exportRes = await request(app)
        .get(`/api/admin/households/${householdId}/export`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(exportRes.status).toBe(200);
      const filename = exportRes.body.data.filename;
      expect(filename).toMatch(/^household-\d+-backup-.*\.zip$/);

      const dlRes = await request(app)
        .get(`/api/admin/backups/download/${filename}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers['content-disposition']).toContain(filename);
      // res.download sets Content-Length; supertest doesn't buffer the zip
      // into res.body, so assert on the header.
      expect(Number(dlRes.headers['content-length'])).toBeGreaterThan(0);
    });

    test('rejects path traversal', async () => {
      const res = await request(app)
        .get('/api/admin/backups/download/..%2F..%2Fpackage.json')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
    });

    test('rejects non-zip filenames', async () => {
      const res = await request(app)
        .get('/api/admin/backups/download/evil.txt')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/admin/health/stats', () => {
    test('returns job, redis, and postgres stats (queue.client is a promise)', async () => {
      // Pre-existing bug: `const redis = queue.client` grabs BullMQ's
      // waitUntilReady promise, then `.info('memory')` on it throws
      // "redis.info is not a function" → 500. The route must await it.
      const res = await request(app)
        .get('/api/admin/health/stats')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.jobs).toBeDefined();
      expect(res.body.data.redis.used_memory).toBeDefined();
      expect(res.body.data.postgres.active_connections).toBeGreaterThan(0);
    });
  });

  describe('POST /api/admin/health-check/trigger', () => {
    test('runs the health check and records results in test_results', async () => {
      const res = await request(app)
        .post('/api/admin/health-check/trigger')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ skipDocker: true, skipBackend: false, skipFrontend: false, skipPurge: true });
      expect(res.status).toBe(200);
      const checks = res.body.data.checks;
      expect(Array.isArray(checks)).toBe(true);
      expect(checks.length).toBeGreaterThan(0);

      // The results must land where /admin/nightly-health reads them.
      const nightly = await request(app)
        .get('/api/admin/nightly-health')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(nightly.status).toBe(200);
      expect(nightly.body.data.length).toBeGreaterThan(0);
      // Drizzle rows come back camelCase — the shape AdminSettings renders
      // (r.suiteName, r.passes, r.fails, r.total).
      const suites = nightly.body.data.map((r) => r.suiteName);
      expect(suites).toContain('database');
    });

    test('redis check passes when redis is reachable (queue.client is a promise)', async () => {
      // BullMQ's Queue.client is a promise (waitUntilReady pattern); calling
      // .ping()/.info() on it without awaiting throws TypeError. The trigger
      // route must await it, like the health/stats route fix below.
      const res = await request(app)
        .post('/api/admin/health-check/trigger')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ skipPurge: true });
      expect(res.status).toBe(200);
      const redisCheck = res.body.data.checks.find((c) => c.suite === 'redis');
      expect(redisCheck).toBeDefined();
      expect(redisCheck.pass).toBe(true);
    });

    test('non-system-admins get 403', async () => {
      const email2 = `admin-plain-${Date.now()}@example.com`;
      await request(app)
        .post('/api/auth/register')
        .send({ householdName: 'Plain House', email: email2, password: 'Password123!' });
      const login2 = await request(app)
        .post('/api/auth/login')
        .send({ email: email2, password: 'Password123!' });
      const res = await request(app)
        .post('/api/admin/health-check/trigger')
        .set('Authorization', `Bearer ${login2.body.data.token}`)
        .send({});
      expect(res.status).toBe(403);
      await request(app)
        .delete(`/api/households/${login2.body.data.household.id}`)
        .set('Authorization', `Bearer ${login2.body.data.token}`);
    });
  });
});
