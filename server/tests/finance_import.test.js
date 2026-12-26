const request = require('supertest');
const app = require('../App');

/**
 * Regression tests for the hollow `analyzeTransactions()` stub (finance_import.js).
 *
 * Before the fix, analyzeTransactions() iterated an empty `groups` object and had
 * no return statement, so /process-statement and /analyze-receipt silently returned
 * `undefined` — the UI's `|| []` coercion masked it as "no results". These tests pin
 * the real analysis contract that BankingView.jsx consumes:
 *   { suggestions: [...], vehicles: [...], categories: [...] }
 * (raw JSON — the import endpoints intentionally bypass the response envelope).
 */
describe('📄 Finance Import — statement analysis', () => {
  let householdId;
  let token;
  const adminEmail = `import_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app).post('/api/auth/register').send({
      householdName: 'Import House',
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

  const expenseCsv = [
    'Date,Description,Amount',
    '2026-01-05,TESCO STORES,-45.20',
    '2026-02-05,TESCO STORES,-47.10',
    '2026-03-05,TESCO STORES,-46.00',
    '2026-01-07,NETFLIX,-15.99',
    '2026-02-07,NETFLIX,-15.99',
  ].join('\n');

  test('POST /finance/import/process-statement returns recurring suggestions with shape', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/import/process-statement`)
      .set('Authorization', `Bearer ${token}`)
      .attach('statement', Buffer.from(expenseCsv), 'statement.csv')
      .expect(200);

    // Raw JSON payload (not envelope-wrapped)
    expect(Array.isArray(res.body.suggestions)).toBe(true);
    expect(res.body.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(res.body.vehicles)).toBe(true);
    expect(Array.isArray(res.body.categories)).toBe(true);

    const tesco = res.body.suggestions.find((s) => s.name.includes('TESCO'));
    expect(tesco).toBeDefined();
    expect(tesco.is_recurring).toBe(true);
    expect(tesco.count).toBe(3);
    expect(tesco.is_income).toBe(false);
    expect(tesco.category_id).toBe('groceries');
    expect(typeof tesco.amount).toBe('number');
    expect(tesco.amount).toBeGreaterThan(0); // amount is Math.abs(avg)
  });

  test('POST /finance/import/process-statement flags income separately from expenses', async () => {
    const incomeCsv = [
      'Date,Description,Amount',
      '2026-01-31,ACME PAYROLL,2500.00',
      '2026-02-28,ACME PAYROLL,2500.00',
    ].join('\n');

    const res = await request(app)
      .post(`/api/households/${householdId}/finance/import/process-statement`)
      .set('Authorization', `Bearer ${token}`)
      .attach('statement', Buffer.from(incomeCsv), 'income.csv')
      .expect(200);

    const payroll = res.body.suggestions.find((s) => s.name.includes('PAYROLL'));
    expect(payroll).toBeDefined();
    expect(payroll.is_income).toBe(true);
    expect(payroll.is_recurring).toBe(true);
  });

  test('POST /finance/import/process-statement rejects a file with no file attached', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/import/process-statement`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    expect(res.body.error).toBeDefined();
  });

  test('POST /finance/import/analyze-statement returns the analysis shape (refactor lock-in)', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/import/analyze-statement`)
      .set('Authorization', `Bearer ${token}`)
      .attach('statement', Buffer.from(expenseCsv), 'statement.csv')
      .expect(200);

    expect(Array.isArray(res.body.suggestions)).toBe(true);
    expect(res.body.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(res.body.vehicles)).toBe(true);
    expect(Array.isArray(res.body.categories)).toBe(true);
  });

  test('POST /finance/import/process-statement filters out single small transactions', async () => {
    const singleCsv = ['Date,Description,Amount', '2026-01-05,COFFEE SHOP,-3.50'].join('\n');

    const res = await request(app)
      .post(`/api/households/${householdId}/finance/import/process-statement`)
      .set('Authorization', `Bearer ${token}`)
      .attach('statement', Buffer.from(singleCsv), 'single.csv')
      .expect(200);

    // Single occurrence, amount < 50, not recurring, not existing -> filtered out
    expect(res.body.suggestions).toEqual([]);
  });

  test('POST /finance/import/process-statement rejects CSV without recognizable columns', async () => {
    const badCsv = 'foo,bar,baz\n1,2,3\n';

    const res = await request(app)
      .post(`/api/households/${householdId}/finance/import/process-statement`)
      .set('Authorization', `Bearer ${token}`)
      .attach('statement', Buffer.from(badCsv), 'bad.csv')
      .expect(400);

    expect(res.body.error).toBeDefined();
  });
});
