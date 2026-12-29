const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');

// calculateDebtStrategy does `JSON.parse(d.metadata)` with no guard, then reads
// meta.remaining_balance. Two inputs crash it into a 500:
//  1. metadata stored as the string "null" — fully API-reachable: POST
//     /finance/recurring-costs with metadata:"null" passes autoEncrypt's
//     validation (JSON.parse("null") succeeds → null → re-stringified to
//     "null"), and category_id is editable, so a row with a debt category and
//     metadata "null" is storable. JSON.parse("null") → null →
//     null.remaining_balance throws TypeError.
//  2. Malformed legacy metadata (pre-dates the Bug-OO write validation, or
//     direct DB writes) → JSON.parse throws SyntaxError.
// decryptData tolerates malformed metadata on read; this endpoint must too.
describe('💳 Debt strategy — resilient to null/malformed metadata', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `debtmeta_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Debt Meta House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);
    tenantDb = await getTenantDb(householdId);
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  test('GET /debt-strategy returns 200 when a debt-category cost has metadata "null"', async () => {
    // API-reachable: metadata:"null" survives autoEncrypt and is stored verbatim.
    const postRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Null Meta Loan', amount: 100, category_id: 'loan', metadata: 'null' });
    expect(postRes.status).toBe(201);

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/debt-strategy`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  test('GET /debt-strategy returns 200 when a debt-category cost has malformed metadata', async () => {
    // Legacy/direct-write data: decryptData tolerates this on read, so the
    // strategy endpoint must not 500 on it either.
    await dbRun(
      tenantDb,
      `INSERT INTO recurring_costs (household_id, category_id, name, amount, metadata, version)
       VALUES (?, 'mortgage', 'Legacy Bad Meta', 200, 'not json at all', 1)`,
      [householdId]
    );

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/debt-strategy`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  test('healthy debts still appear in the strategy alongside bad-metadata rows', async () => {
    await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Healthy Loan',
        amount: 500,
        category_id: 'loan',
        metadata: JSON.stringify({ remaining_balance: '5000', interest_rate: '10' }),
      });

    const res = await request(app)
      .get(`/api/households/${householdId}/finance/debt-strategy`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const debts = res.body.data?.debts || [];
    expect(debts.some((d) => d.name === 'Healthy Loan')).toBe(true);
    // The bad-metadata rows have no readable balance, so they are excluded
    // (balance 0 fails the > 0 filter) rather than crashing or polluting the plan.
    expect(debts.some((d) => d.name === 'Null Meta Loan')).toBe(false);
    expect(debts.some((d) => d.name === 'Legacy Bad Meta')).toBe(false);
  });
});
