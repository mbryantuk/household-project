const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { invalidateHouseholdCache } = require('../services/cache');

// handleGetDebtList (GET /finance/mortgages|loans|vehicle-finance) runs
// decryptData('recurring_costs', rows) — which TOLERATES malformed metadata by
// keeping the original string — then does an unguarded `JSON.parse(r.metadata)`.
// A legacy/direct-written row with malformed metadata therefore throws a
// SyntaxError → 500, even though the decrypt step deliberately tolerated it.
// (metadata:"null" does NOT crash here — {...r, ...null} is fine — so the
// reachable crash is malformed legacy data.) Same bug class as the
// debt-strategy and net-worth-projection guards.
describe('💳 Debt list — tolerant of malformed legacy metadata', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `debtlist_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Debt List House', email, password: 'Password123!' });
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

  test('GET /finance/mortgages returns 200 with a malformed-metadata legacy row', async () => {
    await dbRun(
      tenantDb,
      `INSERT INTO recurring_costs (household_id, category_id, name, amount, metadata, version)
       VALUES (?, 'mortgage', 'Legacy Bad Meta', 200, 'not json at all', 1)`,
      [householdId]
    );
    await invalidateHouseholdCache(householdId);

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/mortgages`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  test('a healthy mortgage still lists alongside the malformed row', async () => {
    await request(app)
      .post(`/api/households/${householdId}/finance/mortgages`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Healthy Mortgage',
        amount: 300000,
        remaining_balance: 250000,
        interest_rate: 3.2,
      });
    await invalidateHouseholdCache(householdId);

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/mortgages`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const rows = res.body.data || [];
    expect(rows.some((r) => r.name === 'Healthy Mortgage')).toBe(true);
    // The malformed row is still returned (decryptData keeps it) but its
    // metadata is not spread into the response — no crash, no partial merge.
    const bad = rows.find((r) => r.name === 'Legacy Bad Meta');
    expect(bad).toBeDefined();
  });
});
