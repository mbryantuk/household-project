const request = require('supertest');
const app = require('../App');

describe('Shopping List API', () => {
  let token;
  let householdId;
  let otherToken;
  let otherHhId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    // Setup Primary User & Household
    const email = `shopping_test_${Date.now()}@example.com`;
    const password = 'Password123!';

    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Shopping Test House', email, password, is_test: 1 });

    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household?.id;

    // Setup Secondary User & Household
    const otherEmail = `other_shopping_${Date.now()}@example.com`;
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Other House', email: otherEmail, password, is_test: 1 });

    const otherLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: otherEmail, password });
    const otherData = unwrap(otherLoginRes);
    otherToken = otherData.token;
    otherHhId = otherData.household?.id;
  });

  test('should add a shopping item', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Milk',
        quantity: '2L',
        category: 'dairy',
        estimated_cost: 2.5,
      });

    expect(res.statusCode).toBe(201);
    const data = unwrap(res);
    expect(data.name).toBe('Milk');
    expect(data.estimated_cost).toBe(2.5);
  });

  test('should list shopping items and calculate budget', async () => {
    // Add another item
    await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bread', estimated_cost: 1.5 });

    const res = await request(app)
      .get(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.statusCode).toBe(200);
    const data = unwrap(res);
    expect(data.items.length).toBeGreaterThanOrEqual(2);
    expect(data.summary.total_estimated_cost).toBeGreaterThanOrEqual(4.0);
  });

  test('should update an item', async () => {
    const listRes = await request(app)
      .get(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`);

    const item = unwrap(listRes).items[0];

    const updateRes = await request(app)
      .put(`/api/households/${householdId}/shopping-list/${item.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ is_checked: true, quantity: '12' });

    expect(updateRes.statusCode).toBe(200);
    const data = unwrap(updateRes);
    expect(data.is_checked).toBe(1);
    expect(data.quantity).toBe('12');
  });

  test('should NOT see items from another household (Tenancy Rule)', async () => {
    // Create item in HH 1
    await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Primary Secret' });

    // Try to list from HH 2
    const res = await request(app)
      .get(`/api/households/${otherHhId}/shopping-list`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(res.statusCode).toBe(200);
    const data = unwrap(res);
    const secretItem = data.items.find((i) => i.name === 'Primary Secret');
    expect(secretItem).toBeUndefined();
  });

  test('should clear checked items', async () => {
    const clearRes = await request(app)
      .delete(`/api/households/${householdId}/shopping-list/clear`)
      .set('Authorization', `Bearer ${token}`);

    expect(clearRes.statusCode).toBe(200);

    const listRes = await request(app)
      .get(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`);

    const data = unwrap(listRes);
    const checkedItems = data.items.filter((i) => i.is_checked);
    expect(checkedItems.length).toBe(0);
  });

  test('should perform bulk actions (Item 108)', async () => {
    // 1. Add items
    const i1 = await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bulk 1' });
    const i2 = await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bulk 2' });

    // 2. Bulk Delete
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/bulk`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        actions: [
          { type: 'delete', id: unwrap(i1).id },
          { type: 'delete', id: unwrap(i2).id },
        ],
      });

    expect(res.statusCode).toBe(200);
  });

  test('should filter shopping items by week_start', async () => {
    const week1 = '2026-12-20';
    const week2 = '2026-12-27';

    // Add item to week 1
    await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Week1 Item', week_start: week1 });

    // Add item to week 2
    await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Week2 Item', week_start: week2 });

    // Query week 1
    const res1 = await request(app)
      .get(`/api/households/${householdId}/shopping-list?week_start=${week1}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res1.statusCode).toBe(200);
    const data1 = unwrap(res1);
    expect(data1.items.some((i) => i.name === 'Week1 Item')).toBe(true);
    expect(data1.items.some((i) => i.name === 'Week2 Item')).toBe(false);

    // Query week 2
    const res2 = await request(app)
      .get(`/api/households/${householdId}/shopping-list?week_start=${week2}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res2.statusCode).toBe(200);
    const data2 = unwrap(res2);
    expect(data2.items.some((i) => i.name === 'Week2 Item')).toBe(true);
    expect(data2.items.some((i) => i.name === 'Week1 Item')).toBe(false);
  });

  // Regression: POST /copy-previous used dbAll/dbRun but shopping.js never
  // imported them from ../db, so every call threw ReferenceError -> 500. The
  // ShoppingListView "Copy from last week" button hits this endpoint.
  test('should copy items from a previous week (copy-previous)', async () => {
    const prevWeek = '2026-01-05';
    const targetWeek = '2026-01-12';

    // Seed an item in the previous week.
    await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Prev Week Milk',
        category: 'dairy',
        quantity: '2L',
        estimated_cost: 2.5,
        week_start: prevWeek,
      });

    // Copy previous week -> target week.
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/copy-previous`)
      .set('Authorization', `Bearer ${token}`)
      .send({ target_week: targetWeek, previous_week: prevWeek });

    expect(res.statusCode).toBe(201);
    expect(unwrap(res).copiedCount).toBeGreaterThanOrEqual(1);

    // The copied item should now appear in the target week.
    const listRes = await request(app)
      .get(`/api/households/${householdId}/shopping-list?week_start=${targetWeek}`)
      .set('Authorization', `Bearer ${token}`);
    const data = unwrap(listRes);
    expect(data.items.some((i) => i.name === 'Prev Week Milk')).toBe(true);
  });

  // Regression: SqliteShoppingRepository.bulk() interpolated Object.keys(action.data)
  // straight into the UPDATE column list with no whitelist, and ran the statement with
  // no error callback. A non-column key (or an injection payload used as a key) produced
  // invalid SQL; sqlite3 then emitted an 'error' event with no listener, crashing the
  // whole server process (remote DoS by any household member). Valid keys must still be
  // applied, and a payload with no valid keys must be rejected — not crash.
  test('bulk update applies valid keys and rejects non-column keys without crashing', async () => {
    const addRes = await request(app)
      .post(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bulk Target', category: 'misc' });
    expect(addRes.statusCode).toBe(201);
    const itemId = unwrap(addRes).id;

    // Valid key mixed with a bogus (non-column) key: the valid update must apply.
    const res = await request(app)
      .post(`/api/households/${householdId}/shopping-list/bulk`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        actions: [{ type: 'update', id: itemId, data: { name: 'Renamed OK', bogus_column: 'x' } }],
      });
    expect(res.statusCode).toBe(200);

    const listRes = await request(app)
      .get(`/api/households/${householdId}/shopping-list`)
      .set('Authorization', `Bearer ${token}`);
    const item = unwrap(listRes).items.find((i) => i.id === itemId);
    expect(item.name).toBe('Renamed OK');

    // An update whose keys are all non-columns must be rejected, not silently ignored.
    const badRes = await request(app)
      .post(`/api/households/${householdId}/shopping-list/bulk`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        actions: [{ type: 'update', id: itemId, data: { bogus_column: 'x' } }],
      });
    expect(badRes.statusCode).toBe(400);
  });

  // Regression: DELETE /clear ignored the week_start query param and deleted
  // checked items from ALL weeks. The UI shows the current week's checked count,
  // sends week_start, and its optimistic update is week-scoped — so clearing must
  // only affect that week, otherwise checked items from other weeks are lost.
  test('clear should only delete checked items for the specified week', async () => {
    const weekA = '2026-03-02';
    const weekB = '2026-03-09';

    const seedChecked = async (name, week) => {
      const addRes = await request(app)
        .post(`/api/households/${householdId}/shopping-list`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name, week_start: week });
      const id = unwrap(addRes).id;
      await request(app)
        .put(`/api/households/${householdId}/shopping-list/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ is_checked: true });
      return id;
    };

    await seedChecked('WeekA Checked', weekA);
    await seedChecked('WeekB Checked', weekB);

    // Clear checked items for week A only.
    const res = await request(app)
      .delete(`/api/households/${householdId}/shopping-list/clear?week_start=${weekA}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.statusCode).toBe(200);

    const listA = unwrap(
      await request(app)
        .get(`/api/households/${householdId}/shopping-list?week_start=${weekA}`)
        .set('Authorization', `Bearer ${token}`)
    );
    const listB = unwrap(
      await request(app)
        .get(`/api/households/${householdId}/shopping-list?week_start=${weekB}`)
        .set('Authorization', `Bearer ${token}`)
    );

    // Week A's checked item is cleared; week B's checked item survives.
    expect(listA.items.some((i) => i.name === 'WeekA Checked')).toBe(false);
    expect(listB.items.some((i) => i.name === 'WeekB Checked')).toBe(true);
  });
});
