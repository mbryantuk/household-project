const request = require('supertest');
const app = require('../App');
const { getHouseholdDb, dbGet } = require('../db');
const { isEncrypted } = require('../services/crypto');

/**
 * Regression tests for recurring_costs metadata encryption (audit P1).
 *
 * ENCRYPTED_FIELDS declares `recurring_costs: ['metadata']`, but the route
 * previously wrote `JSON.stringify(metadata)` straight to SQLite and read rows
 * back raw — so sensitive keys inside the metadata blob (account_number,
 * sort_code, …) sat in the tenant DB as plaintext. These tests pin the
 * enforce-at-rest / decrypt-on-read contract that assets/vehicles/finance
 * already follow via autoEncrypt() + decryptData().
 */
describe('🔐 Recurring Costs — metadata encryption at rest', () => {
  let householdId;
  let token;
  const email = `recurring_${Date.now()}@test.com`;
  const SECRET_ACCOUNT = '987654321';
  const SECRET_SORT = '12-34-56';

  beforeAll(async () => {
    await request(app).post('/api/auth/register').send({
      householdName: 'Recurring House',
      email,
      password: 'Password123!',
    });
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

  const rawMetadata = async (id) => {
    const tenantDb = getHouseholdDb(householdId);
    const row = await dbGet(tenantDb, 'SELECT metadata FROM recurring_costs WHERE id = ?', [id]);
    return row ? JSON.parse(row.metadata) : null;
  };

  test('POST stores sensitive metadata encrypted at rest (never plaintext)', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Car Insurance',
        amount: 150.0,
        frequency: 'monthly',
        metadata: { account_number: SECRET_ACCOUNT, note: 'annual policy' },
      })
      .expect(201);

    const id = res.body.data.id;
    const stored = await rawMetadata(id);

    // Sensitive value must NOT be readable plaintext in the tenant DB
    expect(stored.account_number).not.toBe(SECRET_ACCOUNT);
    // It must be in the encrypted iv:ciphertext form
    expect(isEncrypted(stored.account_number)).toBe(true);
    // Non-sensitive keys pass through untouched
    expect(stored.note).toBe('annual policy');
  });

  test('GET decrypts sensitive metadata back to plaintext (round-trip)', async () => {
    const postRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Broadband',
        amount: 45.0,
        frequency: 'monthly',
        metadata: { account_number: SECRET_ACCOUNT, sort_code: SECRET_SORT },
      })
      .expect(201);

    const id = postRes.body.data.id;

    const getRes = await request(app)
      .get(`/api/households/${householdId}/finance/recurring-costs/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const meta = getRes.body.data.metadata;
    const parsed = typeof meta === 'string' ? JSON.parse(meta) : meta;
    expect(parsed.account_number).toBe(SECRET_ACCOUNT);
    expect(parsed.sort_code).toBe(SECRET_SORT);
  });

  test('PUT re-encrypts updated sensitive metadata at rest', async () => {
    const postRes = await request(app)
      .post(`/api/households/${householdId}/finance/recurring-costs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Mobile Plan',
        amount: 20.0,
        frequency: 'monthly',
        metadata: { account_number: 'old-number' },
      })
      .expect(201);

    const id = postRes.body.data.id;

    await request(app)
      .put(`/api/households/${householdId}/finance/recurring-costs/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ metadata: { account_number: SECRET_ACCOUNT } })
      .expect(200);

    const stored = await rawMetadata(id);
    expect(stored.account_number).not.toBe(SECRET_ACCOUNT);
    expect(isEncrypted(stored.account_number)).toBe(true);
  });
});
