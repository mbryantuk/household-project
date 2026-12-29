const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { suggestRecurringCosts } = require('../services/recurring_matcher');
const { subMonths, format } = require('date-fns');

/**
 * Regression coverage for recurring-cost suggestions.
 *
 * The bug cluster: transactions store expenses as NEGATIVE amounts, but the
 * matcher filtered `amount > 0`, so it never saw a single expense — the
 * feature's core use case (spotting Netflix/gym/broadband patterns) was dead.
 * Compounding: the duplicate-check compared the existing recurring cost's
 * positive amount against the raw (negative) transaction amount, and the
 * suggestion/message carried the negative amount through to the UI.
 */
describe('🔁 Recurring matcher', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `recurring_match_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Recurring Match House', email, password: 'Password123!' });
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

  // Three distinct months within the last 6 (query window is date > now-6mo).
  const monthDates = () => {
    const now = new Date();
    return [1, 2, 3].map((i) => `${format(subMonths(now, i), 'yyyy-MM')}-15`);
  };

  const insertTx = async (description, amount, category, date) => {
    await dbRun(
      tenantDb,
      `INSERT INTO transactions (household_id, description, amount, category, date) VALUES (?, ?, ?, ?, ?)`,
      [householdId, description, amount, category, date]
    );
  };

  test('suggests a recurring cost for an expense seen in 3+ months', async () => {
    const dates = monthDates();
    for (let i = 0; i < 3; i++) {
      await insertTx('Netflix', -15.99, 'subscription', dates[i]);
    }

    const suggestions = await suggestRecurringCosts(tenantDb, householdId);

    const netflix = suggestions.find((s) => s.name === 'Netflix');
    expect(netflix).toBeDefined();
    // Suggested amount must be positive (recurring costs are expenses).
    expect(netflix.amount).toBe(15.99);
    expect(netflix.message).toContain('£15.99');
    expect(netflix.message).not.toContain('-15.99');
  });

  test('does not re-suggest an expense already tracked as a recurring cost', async () => {
    await dbRun(
      tenantDb,
      `INSERT INTO recurring_costs (household_id, name, amount, category_id, is_active) VALUES (?, ?, ?, ?, 1)`,
      [householdId, 'Gym', 30, 'utility']
    );

    const dates = monthDates();
    for (let i = 0; i < 3; i++) {
      await insertTx('Gym', -30, 'utility', dates[i]);
    }

    const suggestions = await suggestRecurringCosts(tenantDb, householdId);

    // The existing 'Gym' cost (30) must match the -30 transactions via
    // absolute value, so no duplicate suggestion is produced.
    expect(suggestions.find((s) => s.name === 'Gym')).toBeUndefined();
  });

  test('ignores one-off expenses and income', async () => {
    // Seen in only 2 months — below the 3-month threshold.
    const dates = monthDates();
    await insertTx('OneOff', -50, 'other', dates[0]);
    await insertTx('OneOff', -50, 'other', dates[1]);
    // Income (positive) must not be suggested as a recurring cost.
    await insertTx('Salary', 3000, 'income', dates[0]);
    await insertTx('Salary', 3000, 'income', dates[1]);
    await insertTx('Salary', 3000, 'income', dates[2]);

    const suggestions = await suggestRecurringCosts(tenantDb, householdId);

    expect(suggestions.find((s) => s.name === 'OneOff')).toBeUndefined();
    expect(suggestions.find((s) => s.name === 'Salary')).toBeUndefined();
  });
});
