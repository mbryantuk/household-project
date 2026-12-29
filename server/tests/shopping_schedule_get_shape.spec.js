const request = require('supertest');
const app = require('../App');

// GET /shopping-list/schedules returned the raw `items` TEXT column (a JSON
// string), while POST/PUT return `items` as an array. The only consumer,
// ShoppingSchedules.jsx, treats items as an array (s.items.reduce(...) in its
// render path), so `'[...]'.reduce` threw a TypeError and crashed the whole
// component whenever ANY schedule existed. GET must parse items to an array,
// matching the POST/PUT contract.
describe('🛒 Shopping schedule GET — items returned as array', () => {
  let householdId;
  let token;
  const email = `shopschedshape_${Date.now()}@test.com`;
  const schedBase = () => `/api/households/${householdId}/shopping-list/schedules`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Sched Shape House', email, password: 'Password123!' });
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

  test('GET returns items as a parsed array (not a JSON string)', async () => {
    await request(app)
      .post(schedBase())
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Shape Test',
        items: [{ name: 'milk', quantity: 2, estimated_cost: 1.5 }],
        frequency: 'weekly',
        day_of_week: 1,
      });

    const res = await request(app).get(schedBase()).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const rows = res.body.data || [];
    const row = rows.find((r) => r.name === 'Shape Test');
    expect(row).toBeDefined();
    expect(Array.isArray(row.items)).toBe(true);
    expect(row.items[0]).toMatchObject({ name: 'milk', quantity: 2 });
  });

  test('GET tolerates a legacy row with malformed items (returns [] not crash)', async () => {
    const { getTenantDb, dbRun } = require('../db');
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO shopping_schedules (household_id, name, items, frequency, day_of_week)
       VALUES (?, 'Legacy Bad Items', 'not json at all', 'weekly', 1)`,
      [householdId]
    );

    const res = await request(app).get(schedBase()).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const rows = res.body.data || [];
    const row = rows.find((r) => r.name === 'Legacy Bad Items');
    expect(row).toBeDefined();
    expect(Array.isArray(row.items)).toBe(true);
    expect(row.items).toEqual([]);
  });
});
