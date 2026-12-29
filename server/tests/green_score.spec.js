const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { calculateGreenScore } = require('../services/green_score');

/**
 * Regression coverage for the Green Score recycling check.
 *
 * The bug: waste_accounts.waste_type is a nullable TEXT column (no NOT NULL,
 * no default) and the API that creates waste accounts (routes/utilities.js)
 * does NOT validate waste_type — only the frontend form marks it `required`.
 * So a row with NULL waste_type is reachable. calculateGreenScore did
 * `w.waste_type.toLowerCase()` on every row; a single NULL threw a TypeError,
 * which the function's outer try/catch swallowed and turned into the
 * `score: 0, rating: 'Unknown'` fallback — zeroing the Green Score for the
 * WHOLE household because of one bad row.
 */
describe('🌱 Green score', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `green_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Green House', email, password: 'Password123!' });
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

  test('still detects recycling when another waste account has a NULL waste_type', async () => {
    // One valid recycling account + one with NULL waste_type (reachable via the
    // unvalidated API). The NULL row is inserted FIRST so it has the lower
    // rowid and is evaluated first by .some() — that's what used to throw and
    // zero the whole score. (If the recycling row came first, .some() would
    // short-circuit on it and never reach the NULL row, masking the bug.)
    await dbRun(
      tenantDb,
      `INSERT INTO waste_accounts (household_id, waste_type) VALUES (?, NULL)`,
      [householdId]
    );
    await dbRun(tenantDb, `INSERT INTO waste_accounts (household_id, waste_type) VALUES (?, ?)`, [
      householdId,
      'Recycling',
    ]);

    const result = await calculateGreenScore(householdId);

    // Recycling detected → base 50 + 20 = 70 (no energy readings in this
    // household), NOT the 0/'Unknown' fallback.
    expect(result.rating).not.toBe('Unknown');
    expect(result.score).toBe(70);
    expect(result.factors).toContain('Active recycling program (+20)');
  });
});
