const request = require('supertest');
const app = require('../App');

/**
 * Regression test for the unmounted shopping_import.js router.
 *
 * Before the fix, routes/shopping_import.js defined POST /analyze-receipt but nothing
 * mounted it, so ReceiptImporter.jsx's call to
 *   POST /households/:id/shopping-list/import/analyze-receipt
 * permanently 404'd. These tests pin that the route is mounted and parses receipt text.
 */
describe('🛒 Shopping Receipt Import', () => {
  let householdId;
  let token;
  const adminEmail = `shopimport_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app).post('/api/auth/register').send({
      householdName: 'Shop Import House',
      email: adminEmail,
      password: 'Password123!',
    });
    const loginRes = await request(app).post('/api/auth/login').send({
      email: adminEmail,
      password: 'Password123!',
    });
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

  test('POST /shopping-list/import/analyze-receipt is mounted (not 404)', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/import/analyze-receipt`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Milk 1.20\nBread 0.80\nEggs 2.50' });

    expect(res.status).not.toBe(404);
    expect(res.status).toBe(200);
  });

  test('POST /shopping-list/import/analyze-receipt parses items from text', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/import/analyze-receipt`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Milk 1.20\nBread 0.80\nEggs 2.50' })
      .expect(200);

    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.items.length).toBeGreaterThanOrEqual(3);
    expect(res.body.items.some((i) => i.name === 'Milk')).toBe(true);
    expect(res.body.items.some((i) => i.name === 'Bread')).toBe(true);
  });

  test('POST /shopping-list/import/analyze-receipt rejects empty content', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/import/analyze-receipt`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: '' })
      .expect(400);

    expect(res.body.error).toBeDefined();
  });

  test('POST /shopping-list/import/analyze-receipt parses quantities and skips totals', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/import/analyze-receipt`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: '2 x Milk 1.20\nTOTAL 4.50\nBread 0.80' })
      .expect(200);

    const milk = res.body.items.find((i) => i.name === 'Milk');
    expect(milk).toBeDefined();
    expect(milk.quantity).toBe('2');
    expect(milk.estimated_cost).toBe(1.2);
    // TOTAL line should be skipped, not treated as an item
    expect(res.body.items.some((i) => i.name.toUpperCase().includes('TOTAL'))).toBe(false);
  });
});
