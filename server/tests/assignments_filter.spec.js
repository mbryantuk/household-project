const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { invalidateHouseholdCache } = require('../services/cache');

/**
 * Regression coverage for the finance-assignments list filter.
 *
 * The bug: every finance view fetches assignments with
 * `GET /finance/assignments?entity_type=<type>`, but handleGetList only ever
 * honored `financial_profile_id` — it IGNORED entity_type and returned EVERY
 * assignment for the household. The frontend's getAssignees() then filters
 * only by entity_id (not entity_type), and each entity table (mortgages,
 * vehicle_finance, savings, …) has its own AUTOINCREMENT id sequence, so an
 * id collision across entity types leaked assignees: a mortgage with id=5 also
 * showed members assigned to a loan/savings with id=5.
 */
describe('🔗 Finance assignments entity_type filter', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `assign_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Assign House', email, password: 'Password123!' });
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

  const insertAssignment = async (entityType, entityId, memberId) => {
    await dbRun(
      tenantDb,
      `INSERT INTO finance_assignments (household_id, entity_type, entity_id, member_id) VALUES (?, ?, ?, ?)`,
      [householdId, entityType, entityId, memberId]
    );
  };

  test('GET /assignments?entity_type=X returns ONLY that entity type', async () => {
    // Same entity_id (5) under two entity types — a realistic collision since
    // each entity table has its own AUTOINCREMENT sequence.
    await insertAssignment('finance_mortgages', 5, 1);
    await insertAssignment('vehicle_finance', 5, 2);

    // Redis persists across Jest runs while the test Postgres resets
    // household_id to 1, so a prior run's response can be cached under the
    // identical key. Invalidate so this GET exercises the real query.
    await invalidateHouseholdCache(householdId);

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/assignments?entity_type=finance_mortgages`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const rows = res.body.data;
    // Only the finance_mortgages row — the vehicle_finance row sharing
    // entity_id=5 must NOT leak in.
    expect(rows.length).toBe(1);
    expect(rows[0].entity_type).toBe('finance_mortgages');
    expect(rows[0].entity_id).toBe(5);
  });

  test('GET /assignments without entity_type still returns all (back-compat)', async () => {
    // The filter is opt-in; a bare list must keep returning every assignment.
    const res = await request(app)
      .get(`/api/households/${householdId}/finance/assignments`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const types = res.body.data.map((r) => r.entity_type).sort();
    expect(types).toContain('finance_mortgages');
    expect(types).toContain('vehicle_finance');
  });
});
