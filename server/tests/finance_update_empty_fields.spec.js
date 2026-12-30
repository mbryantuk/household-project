const request = require('supertest');
const app = require('../App');

/**
 * Regression coverage for the generic finance CRUD update handler
 * (handleUpdateItem in routes/finance.js).
 *
 * handleUpdateItem filters body keys against the table's real columns (minus
 * server-managed fields like id/household_id/version) and builds `SET col = ?`
 * clauses from what remains. Unlike the transactions and savings-pot update
 * handlers, it had no guard for the case where nothing remains: a PUT whose body
 * carries only invalid or server-managed keys produced
 * `UPDATE ... SET , updated_at = ...` — a SQL syntax error that surfaced as a
 * 500. It must reject with 400 instead, matching its siblings.
 */
describe('💰 Finance update with no editable fields', () => {
  let householdId;
  let token;
  let incomeId;
  const email = `finupd_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Fin Upd House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    const createRes = await request(app)
      .post(`/api/households/${householdId}/finance/income`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 100, employer: 'Acme' });
    incomeId = createRes.body.data.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  test('PUT /finance/income/:id rejects a body with only server-managed/invalid keys with 400', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}/finance/income/${incomeId}`)
      .set(auth())
      .send({ id: 999, not_a_column: 'x' });
    expect(res.status).toBe(400);
  });

  test('PUT /finance/income/:id still accepts a valid update (200)', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}/finance/income/${incomeId}`)
      .set(auth())
      .send({ employer: 'Acme Corp' });
    expect(res.status).toBe(200);
  });
});
