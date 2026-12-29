const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { getBudgetAdjustmentSuggestions } = require('../services/budget_intelligence');
const { startOfMonth, subMonths, format } = require('date-fns');

/**
 * Regression coverage for budget adjustment suggestions.
 *
 * The bug: transactions store expenses as NEGATIVE amounts (the CommandBar
 * quick-add sends `amount: -parseFloat(...)`, and finance_import treats
 * `avgAmount > 0` as income). The spend query filtered `amount > 0`, so it
 * summed INCOME as "spending". Expenses were excluded entirely, meaning
 * budget suggestions were computed from the wrong numbers (or, since income
 * categories rarely match budget category names, produced nothing at all).
 */
describe('💡 Budget intelligence', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `budget_intel_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Budget Intel House', email, password: 'Password123!' });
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

  // A date in each of the last 3 full months (the query window is
  // [startOfMonth - 3 months, startOfMonth)).
  const monthDates = () => {
    const start = startOfMonth(new Date());
    return [1, 2, 3].map((i) => `${format(subMonths(start, i), 'yyyy-MM')}-15`);
  };

  test('suggests lowering a category whose expense spend is below 70% of the limit', async () => {
    await dbRun(
      tenantDb,
      `INSERT INTO finance_budget_categories (household_id, name, monthly_limit) VALUES (?, ?, ?)`,
      [householdId, 'Groceries', 500]
    );

    // Expenses are negative (CommandBar convention): -100, -120, -110 → avg 110.
    const spends = [-100, -120, -110];
    for (let i = 0; i < 3; i++) {
      await dbRun(
        tenantDb,
        `INSERT INTO transactions (household_id, description, amount, category, date) VALUES (?, ?, ?, ?, ?)`,
        [householdId, `Shop ${i}`, spends[i], 'Groceries', monthDates()[i]]
      );
    }
    // Income (positive) must NOT be counted as spending.
    for (let i = 0; i < 3; i++) {
      await dbRun(
        tenantDb,
        `INSERT INTO transactions (household_id, description, amount, category, date) VALUES (?, ?, ?, ?, ?)`,
        [householdId, `Salary ${i}`, 3000, 'Salary', monthDates()[i]]
      );
    }

    const suggestions = await getBudgetAdjustmentSuggestions(tenantDb, householdId);

    const groceries = suggestions.find((s) => s.categoryName === 'Groceries');
    expect(groceries).toBeDefined();
    expect(groceries.reason).toBe('spending_low');
    // avg 110 * 1.1 = 121
    expect(groceries.suggestedLimit).toBe(121);

    // Income must never surface as a spending suggestion.
    expect(suggestions.find((s) => s.categoryName === 'Salary')).toBeUndefined();
  });

  test('suggests raising a category whose expense spend exceeds 95% of the limit', async () => {
    await dbRun(
      tenantDb,
      `INSERT INTO finance_budget_categories (household_id, name, monthly_limit) VALUES (?, ?, ?)`,
      [householdId, 'Energy', 100]
    );

    // Expenses -98, -99, -97 → avg 98 > 95 (95% of 100).
    const spends = [-98, -99, -97];
    for (let i = 0; i < 3; i++) {
      await dbRun(
        tenantDb,
        `INSERT INTO transactions (household_id, description, amount, category, date) VALUES (?, ?, ?, ?, ?)`,
        [householdId, `Energy bill ${i}`, spends[i], 'Energy', monthDates()[i]]
      );
    }

    const suggestions = await getBudgetAdjustmentSuggestions(tenantDb, householdId);

    const energy = suggestions.find((s) => s.categoryName === 'Energy');
    expect(energy).toBeDefined();
    expect(energy.reason).toBe('spending_high');
    // avg 98 * 1.2 = 117.6 → ceil 118
    expect(energy.suggestedLimit).toBe(118);
  });
});
