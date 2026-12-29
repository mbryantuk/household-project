const request = require('supertest');
const app = require('../App');

// autoEncrypt('recurring_costs') does `JSON.parse(value)` on a string `metadata`
// with no try/catch. A client sending a plain (non-JSON) string — e.g.
// metadata: "annual policy note" — makes JSON.parse throw a SyntaxError inside
// the middleware, which Express turns into a 500. It should be a 400 (invalid
// input), not a server error. The frontend never sends metadata, so this is
// only reachable by direct API clients — but a malformed request must not 500.
describe('🔐 Recurring-cost metadata validation', () => {
  let householdId;
  let token;
  let seedId;
  const email = `rcmeta_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Rc Meta House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);
    // Seed a valid recurring cost to PUT against.
    const seedRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Seed Cost', amount: 5 });
    seedId = seedRes.body.data?.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  test('POST with a plain-string metadata returns 400, not 500', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bad Meta', amount: 10, metadata: 'annual policy note' });
    expect(res.status).toBe(400);
  });

  test('PUT with a plain-string metadata returns 400, not 500', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}/finance/recurring-costs/${seedId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ metadata: 'not json at all' });
    expect(res.status).toBe(400);
  });

  test('POST with a valid JSON-string metadata still succeeds', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Good Meta',
        amount: 10,
        metadata: JSON.stringify({ policy_number: 'ABC123' }),
      });
    expect(res.status).toBe(201);
  });
});
