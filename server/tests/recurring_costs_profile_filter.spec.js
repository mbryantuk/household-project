const request = require('supertest');
const app = require('../App');

/**
 * Regression coverage for the financial_profile_id filter on
 * GET /finance/recurring-costs.
 *
 * The bug: the generic finance table routes (handleGetList in finance.js)
 * honour `?financial_profile_id=`, but the recurring_costs router's GET
 * ignored it and always returned every cost in the household. ChargesView
 * passes the selected profile's id, so with multiple financial profiles the
 * Charges tab showed the same list regardless of which profile was selected —
 * the profile selector silently did nothing.
 */
describe('💰 Recurring costs profile filter', () => {
  let householdId;
  let token;
  let profileA;
  let profileB;
  const email = `rc_filter_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Rc Filter House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    const pa = await request(app)
      .post(`/api/households/${householdId}/finance/profiles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Profile A', emoji: '🅰️' });
    expect(pa.status).toBe(201);
    profileA = pa.body.data.id;

    const pb = await request(app)
      .post(`/api/households/${householdId}/finance/profiles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Profile B', emoji: '🅱️' });
    expect(pb.status).toBe(201);
    profileB = pb.body.data.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  const createCost = async (name, profileId) => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name, amount: 100, frequency: 'monthly', financial_profile_id: profileId });
    expect(res.status).toBe(201);
    return res.body.data.id;
  };

  test("GET with financial_profile_id returns only that profile's costs", async () => {
    await createCost('Cost A1', profileA);
    await createCost('Cost A2', profileA);
    await createCost('Cost B1', profileB);

    const res = await request(app)
      .get(
        `/api/households/${householdId}/finance/recurring-costs?financial_profile_id=${profileA}`
      )
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const names = (res.body.data || []).map((c) => c.name);
    expect(names).toContain('Cost A1');
    expect(names).toContain('Cost A2');
    expect(names).not.toContain('Cost B1');
  });

  test('GET without the filter still returns all costs (no behaviour change)', async () => {
    const res = await request(app)
      .get(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const names = (res.body.data || []).map((c) => c.name);
    expect(names).toContain('Cost A1');
    expect(names).toContain('Cost B1');
  });
});
