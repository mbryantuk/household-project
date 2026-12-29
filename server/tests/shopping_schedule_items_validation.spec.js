const request = require('supertest');
const app = require('../App');

// POST/PUT /shopping-list/schedules store `JSON.stringify(items || [])` with no
// type check. A client sending items as a truthy non-array (string, number,
// object) stores valid-but-non-array JSON. The nightly shopping scheduler then
// does `JSON.parse(schedule.items).forEach(...)` — a non-array has no .forEach,
// so it throws inside an async forEach callback that nobody awaits → unhandled
// rejection → the whole server process crashes (no unhandledRejection handler).
// items must be an array; reject anything else with 400.
describe('🛒 Shopping schedule items validation', () => {
  let householdId;
  let token;
  const email = `shopsched_${Date.now()}@test.com`;

  // Computed lazily: householdId is only assigned in beforeAll, so a top-level
  // `const base = ...` would capture `undefined` (→ /households/undefined/... →
  // requireHouseholdRole parseInt('undefined')=NaN → 400 for every request).
  const schedBase = () => `/api/households/${householdId}/shopping-list/schedules`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Shop Sched House', email, password: 'Password123!' });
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

  test('POST with items as a string returns 400', async () => {
    const res = await request(app)
      .post(schedBase())
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bad String Items', items: 'milk, eggs', frequency: 'weekly', day_of_week: 1 });
    expect(res.status).toBe(400);
  });

  test('POST with items as an object returns 400', async () => {
    const res = await request(app)
      .post(schedBase())
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bad Object Items', items: { milk: 1 }, frequency: 'weekly', day_of_week: 1 });
    expect(res.status).toBe(400);
  });

  test('POST with items as a valid array still succeeds', async () => {
    const res = await request(app)
      .post(schedBase())
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Good Items',
        items: [{ name: 'milk', quantity: 2 }],
        frequency: 'weekly',
        day_of_week: 1,
      });
    expect(res.status).toBe(201);
  });

  test('POST with items omitted still succeeds (optional)', async () => {
    const res = await request(app)
      .post(schedBase())
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'No Items', frequency: 'weekly', day_of_week: 1 });
    expect(res.status).toBe(201);
  });

  test('PUT with items as a string returns 400', async () => {
    const create = await request(app)
      .post(schedBase())
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'To Edit', items: [{ name: 'x' }], frequency: 'weekly', day_of_week: 1 });
    const id = create.body.data?.id;

    const res = await request(app)
      .put(`${schedBase()}/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ items: 'not an array' });
    expect(res.status).toBe(400);
  });
});
