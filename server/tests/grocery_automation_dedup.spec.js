const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun, dbAll } = require('../db');
const { populateGroceriesFromMeals } = require('../services/grocery_automation');
const { format, addDays, startOfWeek, subDays } = require('date-fns');
const { v4: uuidv4 } = require('uuid');

/**
 * Regression coverage for week-scoped dedup in grocery automation.
 *
 * populateGroceriesFromMeals files auto-generated items into the CURRENT week
 * (week_start = this Monday) because the shopping view filters by week_start.
 * But its duplicate check queried ALL unchecked shopping_items regardless of
 * week_start. So a stale, never-checked item from a PREVIOUS week blocked the
 * same item from being added to this week's list — and since the old row is
 * invisible to the week-filtered view, the user saw the item missing entirely.
 *
 * The dedup must be scoped to the current week only.
 */
describe('🛒 Grocery automation week-scoped dedup', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `grocer_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Grocer House', email, password: 'Password123!' });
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

  const thisMonday = () => format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
  const lastMonday = () =>
    format(subDays(startOfWeek(new Date(), { weekStartsOn: 1 }), 7), 'yyyy-MM-dd');

  const seedMealWithIngredient = async (ingredient) => {
    const { id: mealId } = await dbRun(
      tenantDb,
      `INSERT INTO meals (household_id, name, ingredients) VALUES (?, ?, ?)`,
      [householdId, 'Test Meal', JSON.stringify([ingredient])]
    );
    await dbRun(
      tenantDb,
      `INSERT INTO meal_plans (household_id, date, meal_id, type) VALUES (?, ?, ?, 'dinner')`,
      [householdId, format(addDays(new Date(), 1), 'yyyy-MM-dd'), mealId]
    );
  };

  const insertShoppingItem = async (name, weekStart) => {
    await dbRun(
      tenantDb,
      `INSERT INTO shopping_items (id, household_id, name, category, quantity, week_start, is_checked) VALUES (?, ?, ?, 'general', '1', ?, 0)`,
      [uuidv4(), householdId, name, weekStart]
    );
  };

  test('adds an item needed this week despite a stale unchecked item from a previous week', async () => {
    // Stale "milk" from last week, never checked off — invisible to this week's
    // view but (before the fix) wrongly blocking this week's milk.
    await insertShoppingItem('milk', lastMonday());
    await seedMealWithIngredient('Milk');

    const result = await populateGroceriesFromMeals(householdId);

    expect(result.added).toBe(1);
    const rows = await dbAll(
      tenantDb,
      `SELECT week_start FROM shopping_items WHERE household_id = ? AND name = 'milk' AND is_checked = 0`,
      [householdId]
    );
    // A fresh row filed into the CURRENT week must now exist.
    expect(rows.some((r) => r.week_start === thisMonday())).toBe(true);
  });

  test("does not duplicate an item already on this week's list", async () => {
    // "bread" is already on this week's list (unchecked) — the meal plan needs
    // it again, but it must NOT be added a second time.
    await insertShoppingItem('bread', thisMonday());
    await seedMealWithIngredient('Bread');

    const result = await populateGroceriesFromMeals(householdId);

    expect(result.added).toBe(0);
    const rows = await dbAll(
      tenantDb,
      `SELECT id FROM shopping_items WHERE household_id = ? AND name = 'bread' AND is_checked = 0`,
      [householdId]
    );
    expect(rows.length).toBe(1);
  });
});
