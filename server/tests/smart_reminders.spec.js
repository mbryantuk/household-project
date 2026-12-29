const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun, dbAll } = require('../db');
const { checkSmartReminders } = require('../services/smart_reminders');

/**
 * Regression coverage for the smart reminders nightly job.
 *
 * The bug: smart_reminders.js destructured `sendNotification` from
 * notification_router, but that module exports a NotificationRouter instance
 * with notify/sendPush/sendEmail — there is no sendNotification. Every call
 * site therefore threw "sendNotification is not a function" the moment a
 * reminder actually fired (warranty expiring, MOT/tax due). The job only
 * "succeeded" in testing because the seeded households had nothing to remind
 * about.
 *
 * Additionally, the router's in_app channel only emits a socket event, and
 * the frontend listens for no socket 'notification' events — the only working
 * in-app path is the notifications table (what GET /notifications and the
 * drawer read). The fix persists reminders there, matching finance_alerts.js.
 */
describe('🔔 Smart reminders', () => {
  let householdId;
  let token;
  const email = `smart_rem_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Smart Rem House', email, password: 'Password123!' });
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

  const futureDate = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };

  test('persists a warranty reminder to the notifications table', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO assets (household_id, name, warranty_expiry) VALUES (?, ?, ?)`,
      [householdId, 'Test Asset', futureDate(10)]
    );

    // Previously rejected with "sendNotification is not a function".
    await checkSmartReminders(householdId);

    const notes = await dbAll(
      tenantDb,
      'SELECT * FROM notifications WHERE household_id = ? AND title = ?',
      [householdId, 'Warranty Expiring Soon']
    );
    expect(notes.length).toBe(1);
    expect(notes[0].message).toContain('Test Asset');
    expect(notes[0].type).toBe('upcoming');
    expect(notes[0].is_read).toBe(0);
  });

  test('persists MOT and tax reminders for vehicles in the window', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO vehicles (household_id, make, model, registration, mot_due, tax_due) VALUES (?, ?, ?, ?, ?, ?)`,
      [householdId, 'TestMake', 'TestModel', 'AB12 CDE', futureDate(15), futureDate(20)]
    );

    await checkSmartReminders(householdId);

    const notes = await dbAll(
      tenantDb,
      'SELECT * FROM notifications WHERE household_id = ? AND title IN (?, ?)',
      [householdId, 'MOT Due Soon', 'Vehicle Tax Due Soon']
    );
    const titles = notes.map((n) => n.title);
    expect(titles).toContain('MOT Due Soon');
    expect(titles).toContain('Vehicle Tax Due Soon');
  });

  test('ignores items outside the 30-day window', async () => {
    const tenantDb = await getTenantDb(householdId);
    await dbRun(
      tenantDb,
      `INSERT INTO assets (household_id, name, warranty_expiry) VALUES (?, ?, ?)`,
      [householdId, 'Far Future Asset', futureDate(90)]
    );

    await checkSmartReminders(householdId);

    const notes = await dbAll(
      tenantDb,
      'SELECT * FROM notifications WHERE household_id = ? AND message LIKE ?',
      [householdId, '%Far Future Asset%']
    );
    expect(notes.length).toBe(0);
  });
});
