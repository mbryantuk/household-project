const request = require('supertest');
const app = require('../App');

/**
 * Regression coverage for amount/date validation on transaction UPDATE paths.
 *
 * The CREATE path (POST /transactions) validates that `amount` is finite and
 * `date` is parseable, because the transactions table has no CHECK/NOT NULL
 * constraints — without validation SQLite happily stores NaN amounts and
 * unparseable dates that later break balance math and date sorting.
 *
 * The two UPDATE paths — batch PATCH /transactions/batch and PUT
 * /transactions/:id — filtered body keys against the EDITABLE whitelist (so no
 * SQL injection) but never validated the VALUES. A member could PATCH
 * {amount: "abc"} or PUT {date: "not-a-date"} and corrupt the ledger, the exact
 * outcome CREATE guards against. Both must reject with 400.
 */
describe('🧮 Transaction update validation', () => {
  let householdId;
  let token;
  let txId;
  const email = `txval_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Tx Val House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    // Create one valid transaction to update/delete against.
    const createRes = await request(app)
      .post(`/api/households/${householdId}/transactions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: -12.5, date: '2026-12-28', description: 'Seeding' });
    txId = createRes.body.data.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  test('PATCH /transactions/batch rejects a non-numeric amount with 400', async () => {
    const res = await request(app)
      .patch(`/api/households/${householdId}/transactions/batch`)
      .set(auth())
      .send({ ids: [txId], updates: { amount: 'abc' } });
    expect(res.status).toBe(400);
  });

  test('PATCH /transactions/batch rejects an unparseable date with 400', async () => {
    const res = await request(app)
      .patch(`/api/households/${householdId}/transactions/batch`)
      .set(auth())
      .send({ ids: [txId], updates: { date: 'not-a-date' } });
    expect(res.status).toBe(400);
  });

  test('PUT /transactions/:id rejects a non-numeric amount with 400', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}/transactions/${txId}`)
      .set(auth())
      .send({ amount: 'abc' });
    expect(res.status).toBe(400);
  });

  test('PUT /transactions/:id rejects an unparseable date with 400', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}/transactions/${txId}`)
      .set(auth())
      .send({ date: 'not-a-date' });
    expect(res.status).toBe(400);
  });

  test('PATCH /transactions/batch still accepts valid amount/date (200)', async () => {
    const res = await request(app)
      .patch(`/api/households/${householdId}/transactions/batch`)
      .set(auth())
      .send({ ids: [txId], updates: { amount: -20, date: '2026-12-27', description: 'Fixed' } });
    expect(res.status).toBe(200);
  });
});
