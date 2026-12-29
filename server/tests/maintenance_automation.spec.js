const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun, dbAll } = require('../db');
const { generateMaintenanceWorkflows } = require('../services/maintenance_automation');
const { encrypt } = require('../services/crypto');

/**
 * Regression coverage for the nightly MAINTENANCE_AUTO job.
 *
 * Bug 1 (window off-by-one): the due-date check compared raw timestamps —
 * `new Date('2026-12-28')` parses as UTC midnight, which is always *before*
 * the 2 AM job time, so `!isBefore(motDate, today)` was false and anything
 * due TODAY was silently skipped. The window must include today.
 *
 * Bug 2 (ciphertext leak): vehicles.registration is encrypted at rest
 * (ENCRYPTED_FIELDS.vehicles), but the chore name/description interpolated
 * the raw column — users saw "Book MOT for Van (iv:ciphertext)". The
 * registration must be decrypted before it reaches a user-visible string.
 */
describe('🔧 Maintenance automation', () => {
  let householdId;
  let token;
  const email = `maint_auto_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Maint Auto House', email, password: 'Password123!' });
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

  const dateStr = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };

  test('generates a MOT chore for a vehicle due today', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO vehicles (household_id, make, model, registration, mot_due) VALUES (?, ?, ?, ?, ?)`,
      [householdId, 'TodayMot', 'Car', encrypt('AB12 CDE'), dateStr(0)]
    );

    await generateMaintenanceWorkflows(householdId);

    const chores = await dbAll(
      tenantDb,
      `SELECT * FROM chores WHERE household_id = ? AND name LIKE ?`,
      [householdId, 'Book MOT for TodayMot%']
    );
    expect(chores.length).toBe(1);
  });

  test('chore name and description use the decrypted registration', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO vehicles (household_id, make, model, registration, mot_due) VALUES (?, ?, ?, ?, ?)`,
      [householdId, 'CipherMot', 'Van', encrypt('XY78 ZAB'), dateStr(5)]
    );

    await generateMaintenanceWorkflows(householdId);

    const chores = await dbAll(
      tenantDb,
      `SELECT * FROM chores WHERE household_id = ? AND name LIKE ?`,
      [householdId, 'Book MOT for CipherMot%']
    );
    expect(chores.length).toBe(1);
    expect(chores[0].name).toContain('XY78 ZAB');
    expect(chores[0].description).toContain('XY78 ZAB');
  });

  test('generates a warranty chore for an asset due today', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO assets (household_id, name, warranty_expiry) VALUES (?, ?, ?)`,
      [householdId, 'TodayWarranty', dateStr(0)]
    );

    await generateMaintenanceWorkflows(householdId);

    const chores = await dbAll(
      tenantDb,
      `SELECT * FROM chores WHERE household_id = ? AND name = ?`,
      [householdId, 'Check Warranty for TodayWarranty']
    );
    expect(chores.length).toBe(1);
  });

  test('does not duplicate chores when the job re-runs', async () => {
    const tenantDb = await getTenantDb(householdId);

    await generateMaintenanceWorkflows(householdId);

    const chores = await dbAll(
      tenantDb,
      `SELECT * FROM chores WHERE household_id = ? AND name LIKE ?`,
      [householdId, 'Book MOT for TodayMot%']
    );
    expect(chores.length).toBe(1);
  });

  test('ignores items outside the 14-day window', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO vehicles (household_id, make, model, registration, mot_due) VALUES (?, ?, ?, ?, ?)`,
      [householdId, 'FarFuture', 'Truck', encrypt('ZZ99 ZZC'), dateStr(30)]
    );

    await generateMaintenanceWorkflows(householdId);

    const chores = await dbAll(
      tenantDb,
      `SELECT * FROM chores WHERE household_id = ? AND name LIKE ?`,
      [householdId, 'Book MOT for FarFuture%']
    );
    expect(chores.length).toBe(0);
  });
});
