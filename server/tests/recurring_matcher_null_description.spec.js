const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');

// suggestRecurringCosts groups transactions by description.trim().toUpperCase(),
// but description is nullable (schema.js:273). An unguarded .trim() on NULL would
// throw, and the function-level catch returns [] — silently degrading the feature
// (no suggestions at all) instead of just skipping the NULL-description rows.
describe('🔄 Recurring matcher NULL description', () => {
  let householdId;
  let token;
  const email = `recurring_matcher_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Matcher House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.user?.defaultHouseholdId || loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  test('suggestRecurringCosts skips NULL-description transactions instead of crashing', async () => {
    const tenantDb = await getTenantDb(householdId);

    // Insert transactions: one with NULL description, and Netflix in 3 distinct months
    // (suggestRecurringCosts requires >= 3 months to suggest)
    await dbRun(
      tenantDb,
      `INSERT INTO transactions (household_id, description, amount, category, date)
       VALUES (?, NULL, -50.00, 'shopping', date('now', '-1 month'))`,
      [householdId]
    );
    await dbRun(
      tenantDb,
      `INSERT INTO transactions (household_id, description, amount, category, date)
       VALUES (?, 'Netflix', -15.99, 'subscription', date('now', '-1 month'))`,
      [householdId]
    );
    await dbRun(
      tenantDb,
      `INSERT INTO transactions (household_id, description, amount, category, date)
       VALUES (?, 'Netflix', -15.99, 'subscription', date('now', '-2 months'))`,
      [householdId]
    );
    await dbRun(
      tenantDb,
      `INSERT INTO transactions (household_id, description, amount, category, date)
       VALUES (?, 'Netflix', -15.99, 'subscription', date('now', '-3 months'))`,
      [householdId]
    );

    // Call the insights endpoint that uses suggestRecurringCosts
    const res = await request(app)
      .get(`/api/households/${householdId}/finance/insights`)
      .set('Authorization', `Bearer ${token}`);

    // Should not crash (200), and should suggest Netflix (2 occurrences)
    expect(res.status).toBe(200);
    const suggestions = res.body.data?.suggestions || [];
    const netflix = suggestions.find((s) => s.name === 'Netflix');
    expect(netflix).toBeDefined();
    expect(netflix.amount).toBeCloseTo(15.99, 2);
  });
});
