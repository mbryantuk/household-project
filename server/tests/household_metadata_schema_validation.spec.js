const request = require('supertest');
const app = require('../App');

// PUT /households/:id accepts `metadataSchema` as a raw TEXT field with no JSON
// validation. RecurringChargesWidget.jsx JSON.parses it in its render path
// (unguarded), so a malformed value stored here crashes the component. The edge
// must reject non-JSON so the stored value is always parseable (null/empty clear
// it, which the frontend treats as "no custom schema").
describe('🏠 Household metadataSchema validation', () => {
  let householdId;
  let token;
  const email = `hhmetaschema_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Meta Schema House', email, password: 'Password123!' });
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

  const put = (body) =>
    request(app)
      .put(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  test('rejects malformed JSON metadataSchema with 400', async () => {
    const res = await put({ metadataSchema: 'not valid json {{{' });
    expect(res.status).toBe(400);
  });

  test('rejects a non-string metadataSchema with 400', async () => {
    // The column is TEXT and the client sends JSON.stringify(...); a raw object
    // would reach Drizzle unserializable. Reject at the edge.
    const res = await put({ metadataSchema: { fields: [] } });
    expect(res.status).toBe(400);
  });

  test('accepts valid JSON object metadataSchema', async () => {
    const res = await put({ metadataSchema: JSON.stringify({ fields: [{ name: 'x' }] }) });
    expect(res.status).toBe(200);
  });

  test('accepts null (clears the schema)', async () => {
    const res = await put({ metadataSchema: null });
    expect(res.status).toBe(200);
  });
});
