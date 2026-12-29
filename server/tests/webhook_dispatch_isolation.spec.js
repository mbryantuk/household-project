const request = require('supertest');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');

// The 'hearth-main' BullMQ queue lives in a Redis instance SHARED with the
// running Docker worker (tests/setup.js points REDIS_URL at localhost:6379, the
// same Redis the production container's worker consumes). A job this test
// enqueues can be picked up and consumed by that external worker before we can
// observe it, and stale jobs accumulate across runs — so inspecting the real
// queue is racy. The bug under test is dispatchWebhook's LOOP logic (does one
// malformed row block its siblings?), not BullMQ itself, so we mock addJob and
// assert on the calls it receives.
jest.mock('../services/queue', () => ({
  addJob: jest.fn().mockResolvedValue({}),
  getMainQueue: jest.fn(),
  initWorker: jest.fn(),
  closeAll: jest.fn(),
}));
const { addJob } = require('../services/queue');
const { dispatchWebhook } = require('../services/webhook_dispatcher');

describe('📡 Webhook dispatch isolation', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `whiso_${Date.now()}@test.com`;
  const uniqueEvent = `test.event.${Date.now()}`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Wh Iso House', email, password: 'Password123!' });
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

  beforeEach(() => {
    addJob.mockClear();
  });

  test('a malformed webhook row does not block healthy sibling webhooks', async () => {
    // Malformed hook FIRST (lower rowid → iterated first): events is not valid
    // JSON, so JSON.parse throws. Before the fix this aborted the whole loop.
    await dbRun(
      tenantDb,
      `INSERT INTO webhooks (household_id, url, events, secret, is_active) VALUES (?, ?, ?, ?, 1)`,
      [householdId, 'https://example.com/bad', 'not json', 'whs_bad']
    );
    // Healthy hook subscribing to the unique event — must still be queued.
    await dbRun(
      tenantDb,
      `INSERT INTO webhooks (household_id, url, events, secret, is_active) VALUES (?, ?, ?, ?, 1)`,
      [householdId, 'https://example.com/good', JSON.stringify([uniqueEvent]), 'whs_good']
    );

    await dispatchWebhook(householdId, uniqueEvent, { foo: 'bar' });

    const deliveries = addJob.mock.calls.filter(([name]) => name === 'WEBHOOK_DELIVERY');
    expect(deliveries.length).toBe(1);
    expect(deliveries[0][1].url).toBe('https://example.com/good');
    expect(deliveries[0][1].eventName).toBe(uniqueEvent);
  });
});
