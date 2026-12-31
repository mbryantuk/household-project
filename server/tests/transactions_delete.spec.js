const request = require('supertest');
const app = require('../App');

/**
 * Coverage for the transaction DELETE path.
 *
 * The transactions ledger had GET / POST / PATCH(batch) / PUT but no DELETE —
 * a transaction could be edited but never removed. This pins the new soft-delete
 * endpoint: DELETE sets deleted_at (the row leaves the list but is retained for
 * audit), a repeat delete 404s, and tenancy holds (one household cannot delete
 * another's transaction).
 */
describe('🗑️ Transaction delete (soft)', () => {
  let householdId;
  let token;
  let txId;
  const email = `txdel_${Date.now()}@test.com`;

  // Second household, for the tenancy-isolation check.
  let otherHouseholdId;
  let otherToken;
  const otherEmail = `txdel_other_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Tx Del House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    const createRes = await request(app)
      .post(`/api/households/${householdId}/transactions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: -5, date: '2026-12-29', description: 'To delete' });
    txId = createRes.body.data.id;

    // Second household (separate tenant SQLite file).
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Tx Del Other House', email: otherEmail, password: 'Password123!' });
    const otherLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: otherEmail, password: 'Password123!' });
    otherToken = otherLogin.body.data.token;
    otherHouseholdId = otherLogin.body.data.household?.id;
    await request(app)
      .post(`/api/households/${otherHouseholdId}/select`)
      .set('Authorization', `Bearer ${otherToken}`);
  });

  afterAll(async () => {
    const pairs = [
      [householdId, token],
      [otherHouseholdId, otherToken],
    ];
    for (const [hh, tk] of pairs) {
      if (hh) {
        await request(app).delete(`/api/households/${hh}`).set('Authorization', `Bearer ${tk}`);
      }
    }
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  test('DELETE /transactions/:id soft-deletes and removes it from the list', async () => {
    const del = await request(app)
      .delete(`/api/households/${householdId}/transactions/${txId}`)
      .set(auth());
    expect(del.status).toBe(200);

    const list = await request(app).get(`/api/households/${householdId}/transactions`).set(auth());
    expect(list.body.data.map((t) => t.id)).not.toContain(txId);
  });

  test('DELETE /transactions/:id returns 404 when the transaction is already gone', async () => {
    const res = await request(app)
      .delete(`/api/households/${householdId}/transactions/${txId}`)
      .set(auth());
    expect(res.status).toBe(404);
  });

  test('cannot delete another household’s transaction (tenancy isolation)', async () => {
    // Fresh transaction in the first household to target.
    const createRes = await request(app)
      .post(`/api/households/${householdId}/transactions`)
      .set(auth())
      .send({ amount: -7, date: '2026-12-30', description: 'Isolation target' });
    const targetId = createRes.body.data.id;

    // Attempt to delete it from the OTHER household's context.
    const res = await request(app)
      .delete(`/api/households/${otherHouseholdId}/transactions/${targetId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(res.status).toBe(404);

    // The first household's transaction must still be present.
    const list = await request(app).get(`/api/households/${householdId}/transactions`).set(auth());
    expect(list.body.data.map((t) => t.id)).toContain(targetId);
  });
});
