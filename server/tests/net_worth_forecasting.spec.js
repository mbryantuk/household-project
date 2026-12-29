const request = require('supertest');
const app = require('../App');

/**
 * Net worth projection — frequency normalization.
 *
 * getNetWorthProjection summed finance_income.amount and recurring_costs.amount
 * as if every row were monthly, ignoring the `frequency` column. A yearly salary
 * (£12,000/yr) was counted as £12,000/month and a yearly insurance premium
 * (£1,200/yr) as £1,200/month, producing a wildly wrong projection. Amounts must
 * be normalized to a monthly basis: weekly×52/12, monthly×1, quarterly/3,
 * yearly/12, one_off excluded from the recurring monthly total.
 */
describe('Net worth projection frequency normalization', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    const email = `nwproj_${Date.now()}@example.com`;
    const password = 'Password123!';
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'NW Proj House', email, password, is_test: 1 });
    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household?.id;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  test('normalizes yearly income and expenses to a monthly basis', async () => {
    // Yearly salary: £12,000/yr = £1,000/month.
    const incomeRes = await request(app)
      .post(`/api/households/${householdId}/finance/income`)
      .set(auth())
      .send({ amount: 12000, frequency: 'yearly', is_active: 1, employer: 'Acme' });
    expect(incomeRes.status).toBe(201);

    // Yearly insurance: £1,200/yr = £100/month.
    const costRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set(auth())
      .send({
        name: 'Annual Insurance',
        amount: 1200,
        category_id: 'insurance',
        frequency: 'yearly',
      });
    expect(costRes.status).toBe(201);

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/projection`)
      .set(auth());
    expect(res.status).toBe(200);
    const data = unwrap(res);

    // Monthly income £1,000 - monthly expenses £100 - 10% misc (£100) = £800.
    // The buggy code computed 12000 - 1200 - 1200 = 9600.
    expect(data.estimatedMonthlyGrowth).toBeCloseTo(800, 0);
  });
});
