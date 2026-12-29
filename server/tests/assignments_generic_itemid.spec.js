const request = require('supertest');
const app = require('../App');

/**
 * Regression coverage for the generic /assignments/:itemId CRUD routes.
 *
 * finance_assignments has NO surrogate `id` column — its primary key is
 * (entity_type, entity_id, member_id) — but FINANCE_TABLES registered the
 * generic GET/PUT/DELETE /:itemId routes for it anyway. Those handlers query
 * `WHERE id = ?`, so SQLite throws "no such column: id" and the request 500s.
 * The routes can never address a row (unassigning uses the natural-key DELETE
 * route), so they should not be exposed at all — they must 404, not 500.
 */
describe('🔒 Generic /assignments/:itemId routes', () => {
  let householdId;
  let token;
  const email = `trap_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Trap House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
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

  test('GET /assignments/:itemId returns 404, not 500', async () => {
    const res = await request(app)
      .get(`/api/households/${householdId}/finance/assignments/5`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  test('PUT /assignments/:itemId returns 404, not 500', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}/finance/assignments/5`)
      .set('Authorization', `Bearer ${token}`)
      .send({ member_id: 1 });
    expect(res.status).toBe(404);
  });

  test('DELETE /assignments/:itemId returns 404, not 500', async () => {
    const res = await request(app)
      .delete(`/api/households/${householdId}/finance/assignments/5`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});
