const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');

// getNetWorthProjection (GET /finance/projection, called by FinanceView on
// load) does `JSON.parse(r.metadata)` with no guard for debt-category costs,
// then reads meta.remaining_balance. Same crash class as the debt-strategy
// bug: metadata stored as the string "null" (API-reachable via
// POST /finance/recurring-costs with category_id + metadata:"null") throws
// TypeError on null.remaining_balance; malformed legacy metadata throws
// SyntaxError. Either way the whole projection 500s.
describe('📈 Net worth projection — resilient to null/malformed metadata', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `nwproj_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'NW Proj House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);
    tenantDb = await getTenantDb(householdId);
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  // The endpoint returns 200 even when broken (the service catch swallows the
  // error and returns null → data:null), so asserting only the status code is
  // not enough — each test must assert the projection actually computed.
  test('GET /projection computes valid data when a debt-category cost has metadata "null"', async () => {
    const postRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Null Meta Loan', amount: 100, category_id: 'loan', metadata: 'null' });
    expect(postRes.status).toBe(201);

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/projection`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).not.toBeNull();
    expect(typeof res.body.data.currentNetWorth).toBe('number');
  });

  test('GET /projection computes valid data when a debt-category cost has malformed metadata', async () => {
    await dbRun(
      tenantDb,
      `INSERT INTO recurring_costs (household_id, category_id, name, amount, metadata, version)
       VALUES (?, 'mortgage', 'Legacy Bad Meta', 200, 'not json at all', 1)`,
      [householdId]
    );

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/projection`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).not.toBeNull();
    expect(typeof res.body.data.currentNetWorth).toBe('number');
  });

  test('projection still returns valid numbers alongside bad-metadata rows', async () => {
    const res = await request(app)
      .get(`/api/households/${householdId}/finance/projection`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const data = res.body.data || {};
    expect(typeof data.currentNetWorth).toBe('number');
    expect(Array.isArray(data.projection)).toBe(true);
    expect(data.projection.length).toBeGreaterThan(0);
  });
});
