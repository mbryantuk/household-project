const request = require('supertest');
const app = require('../App');

// GET /households/:id/finance/recurring-costs returns metadata as a JSON string,
// but RecurringChargesWidget.jsx:193 treats it as an object (charge.metadata || {}).
// MetadataFormFields then spreads it, corrupting the data into char-keyed objects.
// The API must parse metadata to an object so the frontend receives the expected shape.
describe('💰 Recurring costs metadata object', () => {
  let householdId;
  let token;
  const email = `recurring_meta_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Recurring Meta House', email, password: 'Password123!' });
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

  test('GET returns metadata as a parsed object, not a string', async () => {
    // Create a recurring cost with metadata
    const createRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Test Subscription',
        amount: 9.99,
        category_id: 'subscription',
        frequency: 'monthly',
        start_date: '2026-01-01',
        day_of_month: 15,
        metadata: { plan_tier: 'Premium', login_email: 'user@example.com' },
      });
    expect(createRes.status).toBe(201);
    const costId = createRes.body.data.id;

    // GET it back
    const getRes = await request(app)
      .get(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);

    const cost = getRes.body.data.find((c) => c.id === costId);
    expect(cost).toBeDefined();

    // metadata must be an object, not a string
    expect(typeof cost.metadata).toBe('object');
    expect(cost.metadata).not.toBeNull();
    expect(cost.metadata.plan_tier).toBe('Premium');
    expect(cost.metadata.login_email).toBe('user@example.com');
  });

  test('GET by id returns metadata as a parsed object', async () => {
    const createRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Test Bill',
        amount: 50.0,
        category_id: 'household_bill',
        frequency: 'monthly',
        start_date: '2026-01-01',
        day_of_month: 1,
        metadata: { account_number: '12345' },
      });
    expect(createRes.status).toBe(201);
    const costId = createRes.body.data.id;

    const getRes = await request(app)
      .get(`/api/households/${householdId}/finance/recurring-costs/${costId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);

    const cost = getRes.body.data;
    expect(typeof cost.metadata).toBe('object');
    expect(cost.metadata.account_number).toBe('12345');
  });
});
