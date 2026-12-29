const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { detectAnomalies } = require('../services/intelligence');

/**
 * Regression coverage for anomaly detection ("Unusual Spend Detected").
 *
 * The bug: transactions store expenses as NEGATIVE amounts, but the anomaly
 * check assumed positive (`avg > 10 && tx.amount > avg * 2`). A category's
 * historical expense average is negative, so `avg > 10` was never true and
 * the feature never fired for actual spending — it only ever flagged unusually
 * high INCOME as "spend". The fix compares magnitudes of expenses.
 */
describe('🚨 Anomaly detection', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `anomaly_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Anomaly House', email, password: 'Password123!' });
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

  const insertTx = async (description, amount, category, date) => {
    await dbRun(
      tenantDb,
      `INSERT INTO transactions (household_id, description, amount, category, date) VALUES (?, ?, ?, ?, ?)`,
      [householdId, description, amount, category, date]
    );
  };

  test('flags an expense that is 2x the historical category average', async () => {
    // Historical expenses (before this month, within 6 months): avg magnitude 110.
    await insertTx('Shop A', -100, 'Groceries', '2026-09-15');
    await insertTx('Shop B', -110, 'Groceries', '2026-10-15');
    await insertTx('Shop C', -120, 'Groceries', '2026-11-15');

    // Recent expense (last 30 days): 300 > 110 * 2 = 220 → anomaly.
    const today = new Date().toISOString().slice(0, 10);
    await insertTx('Big shop', -300, 'Groceries', today);

    const anomalies = await detectAnomalies(tenantDb, householdId);

    expect(anomalies.length).toBe(1);
    expect(anomalies[0].title).toBe('Unusual Spend Detected');
    expect(anomalies[0].message).toContain('£300.00');
    expect(anomalies[0].message).toContain('£110.00');
    expect(anomalies[0].metadata.amount).toBe(-300);
  });

  test('does not flag a normal expense within the average range', async () => {
    // Recent expense of -120 is within 2x of the 110 average → no anomaly.
    const today = new Date().toISOString().slice(0, 10);
    await insertTx('Normal shop', -120, 'Groceries', today);

    const anomalies = await detectAnomalies(tenantDb, householdId);

    // Only the -300 anomaly from the previous test should remain.
    expect(anomalies.every((a) => a.metadata.amount !== -120)).toBe(true);
  });

  test('does not flag income spikes as spend', async () => {
    // Historical income (positive) and a recent income spike must not be
    // reported as "Unusual Spend".
    await insertTx('Salary A', 3000, 'Salary', '2026-09-15');
    await insertTx('Salary B', 3000, 'Salary', '2026-10-15');
    await insertTx('Salary C', 3000, 'Salary', '2026-11-15');
    const today = new Date().toISOString().slice(0, 10);
    await insertTx('Bonus', 9000, 'Salary', today);

    const anomalies = await detectAnomalies(tenantDb, householdId);

    expect(anomalies.find((a) => a.metadata.category === 'Salary')).toBeUndefined();
  });
});
