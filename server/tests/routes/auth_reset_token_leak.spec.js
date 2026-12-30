const request = require('supertest');
const { EventEmitter } = require('events');
const app = require('../../App');

// Regression test for the password-reset-token SSE leak (account takeover).
//
// POST /api/auth/forgot-password calls notificationRouter.notify() with the
// reset token in both the message and metadata. notify() unconditionally emits
// an 'activity' event on global.activityEmitter BEFORE the channel loop — even
// for email-only notifications. The SSE stream (/api/notifications/stream)
// forwards any activity event matching the householdId to every connected
// member with no userId or sensitivity filter. Result: any household member
// with the app open receives the victim's reset token in real time and can
// take over the account.
//
// The fix adds an opt-out so forgot-password never broadcasts the token to the
// activity feed. This test fails on main (token emitted) and passes on the fix.
describe('Password reset token must not leak to the SSE activity feed', () => {
  let email;
  let emitSpy;

  beforeAll(async () => {
    email = `reset-leak-${Date.now()}@example.com`;
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Reset Leak House', email, password: 'Password123!' });
  });

  beforeEach(() => {
    // The SSE endpoint creates global.activityEmitter lazily; ensure it exists
    // so notify() will emit to it (and we can observe the leak).
    if (!global.activityEmitter) global.activityEmitter = new EventEmitter();
    emitSpy = jest.spyOn(global.activityEmitter, 'emit');
  });

  afterEach(() => {
    emitSpy.mockRestore();
  });

  it('does not broadcast the reset token via the activity feed', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email });

    // The endpoint must still return success (no email enumeration).
    expect(res.status).toBe(200);

    // No activity event may carry the password-reset token.
    const leaked = emitSpy.mock.calls.filter(([event, payload]) => {
      if (event !== 'activity') return false;
      const meta = payload?.metadata || {};
      return (
        meta.type === 'password_reset' ||
        (typeof meta.token === 'string' && /^[0-9a-f]{64}$/.test(meta.token)) ||
        /use this token:/i.test(payload?.message || '')
      );
    });

    expect(leaked).toEqual([]);
  });
});
