const { processSchedules } = require('../services/shopping_scheduler');
const { getHouseholdDb, ensureHouseholdSchema } = require('../db');

// processSchedules uses `schedules.forEach(async (schedule) => {...})`. The
// forEach doesn't await the async callbacks, so if any of them throw (e.g. a
// malformed schedule row that parseScheduleItems can't handle, or a DB error),
// the rejection is unhandled and crashes the whole process. The comment on
// line 13 even acknowledges this: "a throw there becomes an unhandled rejection
// that crashes the whole process." The fix is to use a for...of loop with
// proper error handling so one bad schedule doesn't take down the scheduler.
describe('🛒 Shopping scheduler unhandled rejection', () => {
  let householdId;
  let email;

  beforeAll(async () => {
    // Create a test household with a schedule
    const request = require('supertest');
    const app = require('../App');
    email = `scheduler_test_${Date.now()}@test.com`;

    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Scheduler House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    const token = loginRes.body.data.token;
    householdId = loginRes.body.data.user?.defaultHouseholdId || loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    // Ensure the household schema is created before inserting
    const db = getHouseholdDb(householdId);
    await ensureHouseholdSchema(db, householdId);

    // Insert a schedule with malformed items (not a valid JSON array)
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO shopping_schedules (household_id, name, items, frequency, next_run_date)
         VALUES (?, 'Bad Schedule', 'not valid json', 'weekly', date('now'))`,
        [householdId],
        (err) => (err ? reject(err) : resolve())
      );
    });
  });

  afterAll(async () => {
    if (householdId) {
      const request = require('supertest');
      const app = require('../App');
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email, password: 'Password123!' });
      const token = loginRes.body.data.token;
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  test('processSchedules does not crash on malformed schedule items', async () => {
    // Capture unhandled rejections
    const unhandledRejections = [];
    const handler = (reason) => unhandledRejections.push(reason);
    process.on('unhandledRejection', handler);

    try {
      // Run the scheduler — should not crash or produce unhandled rejections
      await processSchedules();

      // Give any pending async operations a chance to complete
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Should have no unhandled rejections
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', handler);
    }
  });
});
