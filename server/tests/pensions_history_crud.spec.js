const request = require('supertest');
const app = require('../App');

/**
 * Coverage for the finance_pensions_history CRUD API (REQ-010).
 *
 * finance_pensions_history existed in the schema (and is read by nothing yet)
 * but had no write path at all — pension values could never be tracked over
 * time. This pins the new nested routes under /pensions/:itemId/history:
 * create, list (scoped to the pension), update, soft-delete, plus tenancy.
 * The history table has no household_id of its own, so tenancy is enforced
 * through the parent pension (mirroring the savings-pots pattern).
 */
describe('📈 Pension value history CRUD', () => {
  let householdId;
  let token;
  let pensionId;
  const email = `pens_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Pension Hist House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    const pRes = await request(app)
      .post(`/api/households/${householdId}/finance/pensions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'Test Provider', plan_name: 'Default', current_value: 5000 });
    pensionId = pRes.body.data.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const base = () => `/api/households/${householdId}/finance/pensions/${pensionId}/history`;

  test('POST creates a history entry and GET list returns it', async () => {
    const create = await request(app)
      .post(base())
      .set(auth())
      .send({ value: 5100, recorded_at: '2026-12-01' });
    expect(create.status).toBe(201);
    const historyId = create.body.data.id;

    const list = await request(app).get(base()).set(auth());
    expect(list.status).toBe(200);
    expect(list.body.data.map((h) => h.id)).toContain(historyId);
    const entry = list.body.data.find((h) => h.id === historyId);
    expect(entry.value).toBe(5100);
  });

  test('PUT updates a history entry', async () => {
    const create = await request(app).post(base()).set(auth()).send({ value: 6000 });
    const historyId = create.body.data.id;

    const upd = await request(app).put(`${base()}/${historyId}`).set(auth()).send({ value: 6500 });
    expect(upd.status).toBe(200);

    const list = await request(app).get(base()).set(auth());
    const entry = list.body.data.find((h) => h.id === historyId);
    expect(entry.value).toBe(6500);
  });

  test('DELETE soft-deletes and removes the entry from the list', async () => {
    const create = await request(app).post(base()).set(auth()).send({ value: 7000 });
    const historyId = create.body.data.id;

    const del = await request(app).delete(`${base()}/${historyId}`).set(auth());
    expect(del.status).toBe(200);

    const list = await request(app).get(base()).set(auth());
    expect(list.body.data.map((h) => h.id)).not.toContain(historyId);
  });

  test('history is scoped to its own pension (no cross-pension leak)', async () => {
    const p2 = await request(app)
      .post(`/api/households/${householdId}/finance/pensions`)
      .set(auth())
      .send({ provider: 'Second Provider', current_value: 1000 });
    const p2Id = p2.body.data.id;

    // A history entry on the first pension...
    await request(app).post(base()).set(auth()).send({ value: 8000 });

    // ...must not appear under the second pension.
    const list2 = await request(app)
      .get(`/api/households/${householdId}/finance/pensions/${p2Id}/history`)
      .set(auth());
    expect(list2.status).toBe(200);
    expect(list2.body.data).toHaveLength(0);
  });

  test('cannot create history on another household’s pension (tenancy)', async () => {
    const otherEmail = `pens_other_${Date.now()}@test.com`;
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Pension Hist Other', email: otherEmail, password: 'Password123!' });
    const oLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: otherEmail, password: 'Password123!' });
    const oToken = oLogin.body.data.token;
    const oHh = oLogin.body.data.household?.id;
    await request(app)
      .post(`/api/households/${oHh}/select`)
      .set('Authorization', `Bearer ${oToken}`);

    // Attempt to attach history to OUR pension from the OTHER household.
    const res = await request(app)
      .post(`/api/households/${oHh}/finance/pensions/${pensionId}/history`)
      .set('Authorization', `Bearer ${oToken}`)
      .send({ value: 999 });
    expect(res.status).toBe(404);

    await request(app).delete(`/api/households/${oHh}`).set('Authorization', `Bearer ${oToken}`);
  });
});
