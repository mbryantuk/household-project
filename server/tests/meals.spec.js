const request = require('supertest');
const app = require('../App');
const { format, startOfWeek, addDays } = require('date-fns');

/**
 * Meals / Meal Planner API — regression coverage for the
 * FRONTEND_DATA_AUDIT_2026-12-26 findings:
 *  - frontend called /meal-plans but the router lives at /meals/plan
 *  - GET /meals/plan did not join meals, so the planner grid had no
 *    meal_name / mealemoji to render
 *  - POST /meals/plan/copy-previous did not exist
 *  - PUT /meals/:id (recipe edit) did not exist
 */
describe('Meals & Meal Planner API', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    const email = `meals_test_${Date.now()}@example.com`;
    const password = 'Password123!';
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Meals Test House', email, password, is_test: 1 });
    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household?.id;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const base = () => `/api/households/${householdId}/meals`;

  let mealId;
  beforeAll(async () => {
    const res = await request(app)
      .post(base())
      .set(auth())
      .send({ name: 'Spaghetti', description: 'With marinara', emoji: '🍝', category: 'pasta' });
    mealId = unwrap(res).id;
  });

  test('POST /meals/plan creates a plan entry', async () => {
    const res = await request(app)
      .post(`${base()}/plan`)
      .set(auth())
      .send({ date: '2026-12-22', member_id: 1, meal_id: mealId, type: 'dinner' });
    expect(res.statusCode).toBe(201);
    expect(unwrap(res).id).toBeDefined();
  });

  test('GET /meals/plan joins meals to expose meal_name and mealemoji', async () => {
    const res = await request(app).get(`${base()}/plan`).set(auth());
    expect(res.statusCode).toBe(200);
    const plans = unwrap(res);
    expect(Array.isArray(plans)).toBe(true);
    const plan = plans.find((p) => p.meal_id === mealId);
    expect(plan).toBeDefined();
    expect(plan.meal_name).toBe('Spaghetti');
    expect(plan.mealemoji).toBe('🍝');
  });

  test('GET /meals/plan honours ?start=&end= filtering', async () => {
    const res = await request(app)
      .get(`${base()}/plan?start=2026-12-22&end=2026-12-22`)
      .set(auth());
    expect(res.statusCode).toBe(200);
    const plans = unwrap(res);
    expect(plans.every((p) => p.date >= '2026-12-22' && p.date <= '2026-12-22')).toBe(true);
    expect(plans.length).toBeGreaterThanOrEqual(1);
  });

  test('POST /meals/plan/copy-previous copies last week into the target week', async () => {
    // '2026-12-22' is in the week before targetDate '2026-12-28'.
    const res = await request(app)
      .post(`${base()}/plan/copy-previous`)
      .set(auth())
      .send({ targetDate: '2026-12-28' });
    expect(res.statusCode).toBe(200);
    expect(unwrap(res).copiedCount).toBe(1);

    // The copied plan should now exist on 2026-12-29 (22 + 7).
    const listRes = await request(app).get(`${base()}/plan`).set(auth());
    const copied = unwrap(listRes).find((p) => p.date === '2026-12-29' && p.meal_id === mealId);
    expect(copied).toBeDefined();
  });

  test('copy-previous skips slots that already have a plan (no duplicates)', async () => {
    const res = await request(app)
      .post(`${base()}/plan/copy-previous`)
      .set(auth())
      .send({ targetDate: '2026-12-28' });
    expect(res.statusCode).toBe(200);
    expect(unwrap(res).copiedCount).toBe(0);
  });

  test('copy-previous requires targetDate', async () => {
    const res = await request(app).post(`${base()}/plan/copy-previous`).set(auth()).send({});
    expect(res.statusCode).toBe(400);
  });

  test('PUT /meals/:id updates a recipe without wiping unsent columns', async () => {
    const res = await request(app)
      .put(`${base()}/${mealId}`)
      .set(auth())
      .send({ name: 'Spaghetti Bolognese', emoji: '🍜' });
    expect(res.statusCode).toBe(200);

    const listRes = await request(app).get(base()).set(auth());
    const meal = unwrap(listRes).find((m) => m.id === mealId);
    expect(meal.name).toBe('Spaghetti Bolognese');
    expect(meal.emoji).toBe('🍜');
    // category was not sent, so it must be preserved (not nulled).
    expect(meal.category).toBe('pasta');
  });

  test('PUT /meals/:id on a missing meal 404s', async () => {
    const res = await request(app).put(`${base()}/999999`).set(auth()).send({ name: 'Ghost' });
    expect(res.statusCode).toBe(404);
  });

  // POST /meals silently dropped `ingredients` even though the column exists and
  // PUT accepts it — so a recipe created with ingredients lost them, and the
  // sync-groceries feature (which reads meals.ingredients) had nothing to work
  // with. POST must persist ingredients like PUT does.
  test('POST /meals persists ingredients (not dropped)', async () => {
    const ingredients = JSON.stringify(['Tomatoes', 'Basil', 'Garlic']);
    const res = await request(app).post(base()).set(auth()).send({
      name: 'Bruschetta',
      description: 'Italian',
      emoji: '🍅',
      category: 'appetizer',
      ingredients,
    });
    expect(res.statusCode).toBe(201);
    const newId = unwrap(res).id;

    const listRes = await request(app).get(base()).set(auth());
    const meal = unwrap(listRes).find((m) => m.id === newId);
    expect(meal.ingredients).toBe(ingredients);
  });

  // Regression: populateGroceriesFromMeals (POST /meals/sync-groceries) inserted
  // shopping items WITHOUT week_start, so they landed with week_start = NULL. The
  // shopping view always filters by the current week's Monday (useShoppingList
  // sends ?week_start=), so auto-generated items were invisible — the "sync from
  // meal plan" feature silently produced nothing the user could see. Generated
  // items must be filed into the current week.
  test('sync-groceries files generated items into the current week', async () => {
    const weekStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
    const planDate = format(addDays(new Date(), 1), 'yyyy-MM-dd');

    // A meal with ingredients (POST /meals doesn't accept ingredients; set via PUT).
    const mealRes = await request(app)
      .post(base())
      .set(auth())
      .send({ name: 'Chili', description: 'Spicy', emoji: '🌶️', category: 'dinner' });
    const chiliId = unwrap(mealRes).id;
    await request(app)
      .put(`${base()}/${chiliId}`)
      .set(auth())
      .send({ ingredients: JSON.stringify(['Auto Milk', 'Auto Bread']) });

    // Plan it within the next 7 days so sync-groceries picks it up.
    const planRes = await request(app)
      .post(`${base()}/plan`)
      .set(auth())
      .send({ date: planDate, meal_id: chiliId, type: 'dinner' });
    expect(planRes.statusCode).toBe(201);

    // Sync groceries from the meal plan.
    const syncRes = await request(app).post(`${base()}/sync-groceries`).set(auth());
    expect(syncRes.statusCode).toBe(200);
    expect(unwrap(syncRes).added).toBeGreaterThanOrEqual(2);

    // The generated items must be visible in the CURRENT week's shopping list.
    const listRes = await request(app)
      .get(`/api/households/${householdId}/shopping-list?week_start=${weekStart}`)
      .set(auth());
    const items = unwrap(listRes).items;
    expect(items.some((i) => i.name === 'auto milk')).toBe(true);
    expect(items.some((i) => i.name === 'auto bread')).toBe(true);
  });
});
