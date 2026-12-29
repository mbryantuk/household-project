const request = require('supertest');
const app = require('../App');

/**
 * Recurring Costs — field-mapping regression (FRONTEND_DATA_AUDIT_2026-12-26).
 *
 * The ChargesView form previously sent `category` and `payment_day`, which are
 * not columns on recurring_costs (the real columns are `category_id` and
 * `day_of_month`). POST silently dropped them and PUT crashed with
 * "no such column". These tests pin that the real columns round-trip, and that
 * adjust_for_working_day persists on create.
 */
describe('Recurring Costs — ChargesView field mapping', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    const email = `rc_fields_${Date.now()}@example.com`;
    const password = 'Password123!';
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'RC Fields House', email, password, is_test: 1 });
    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household?.id;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const base = () => `/api/households/${householdId}/finance/recurring-costs`;

  test('POST persists category_id, day_of_month and adjust_for_working_day', async () => {
    const res = await request(app).post(base()).set(auth()).send({
      name: 'Council Tax',
      amount: 180.0,
      category_id: 'council_tax',
      frequency: 'monthly',
      day_of_month: 1,
      adjust_for_working_day: 0,
      financial_profile_id: 1,
    });
    expect(res.statusCode).toBe(201);
    const id = unwrap(res).id;

    const getRes = await request(app).get(`${base()}/${id}`).set(auth());
    const row = unwrap(getRes);
    expect(row.category_id).toBe('council_tax');
    expect(row.day_of_month).toBe(1);
    expect(row.adjust_for_working_day).toBe(0);
  });

  test('PUT updates category_id / day_of_month without a no-such-column error', async () => {
    const postRes = await request(app).post(base()).set(auth()).send({
      name: 'Broadband',
      amount: 45,
      category_id: 'utility',
      frequency: 'monthly',
      day_of_month: 15,
    });
    const id = unwrap(postRes).id;

    const putRes = await request(app)
      .put(`${base()}/${id}`)
      .set(auth())
      .send({ category_id: 'subscription', day_of_month: 28, amount: 52.5 });
    expect(putRes.statusCode).toBe(200);

    const getRes = await request(app).get(`${base()}/${id}`).set(auth());
    const row = unwrap(getRes);
    expect(row.category_id).toBe('subscription');
    expect(row.day_of_month).toBe(28);
    expect(row.amount).toBe(52.5);
  });

  test('POST defaults adjust_for_working_day to 1 when omitted', async () => {
    const res = await request(app)
      .post(base())
      .set(auth())
      .send({ name: 'Netflix', amount: 15, category_id: 'subscription', frequency: 'monthly' });
    expect(res.statusCode).toBe(201);
    const getRes = await request(app)
      .get(`${base()}/${unwrap(res).id}`)
      .set(auth());
    expect(unwrap(getRes).adjust_for_working_day).toBe(1);
  });

  // BudgetView's quick-add (and the PUT EDITABLE whitelist) both include
  // start_date and emoji, but POST never destructured them — so a one-off
  // expense's start date and icon were silently dropped on create.
  test('POST persists start_date and emoji', async () => {
    const res = await request(app).post(base()).set(auth()).send({
      name: 'Car Insurance',
      amount: 300,
      category_id: 'insurance',
      frequency: 'one_off',
      start_date: '2026-01-15',
      emoji: '🚗',
      object_type: 'household',
      adjust_for_working_day: 1,
    });
    expect(res.statusCode).toBe(201);
    const id = unwrap(res).id;

    const getRes = await request(app).get(`${base()}/${id}`).set(auth());
    const row = unwrap(getRes);
    expect(row.start_date).toBe('2026-01-15');
    expect(row.emoji).toBe('🚗');
  });

  test('POST persists month_of_year, day_of_week and notes', async () => {
    const res = await request(app).post(base()).set(auth()).send({
      name: 'Annual Bonus Tax',
      amount: 500,
      category_id: 'other',
      frequency: 'yearly',
      month_of_year: 4,
      day_of_week: 1,
      notes: 'Estimated payment',
    });
    expect(res.statusCode).toBe(201);
    const getRes = await request(app)
      .get(`${base()}/${unwrap(res).id}`)
      .set(auth());
    const row = unwrap(getRes);
    expect(row.month_of_year).toBe(4);
    expect(row.day_of_week).toBe(1);
    expect(row.notes).toBe('Estimated payment');
  });
});
