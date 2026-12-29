const request = require('supertest');
const app = require('../App');
const { db } = require('../db/index');
const { userHouseholds } = require('../db/schema');

/**
 * Stale JWT claims after leaving a household.
 *
 * The JWT issued at login embeds the user's householdId and role. When the user
 * later leaves the household (user_households.isActive = false), the old token
 * still carries those claims. authenticateToken only overwrites
 * req.user.role/householdId when the membership lookup SUCCEEDS, so a failed
 * lookup left the stale claims in place — and requireHouseholdRole's claims
 * fast-path (req.user.householdId === target && req.user.role) then granted
 * access to the household the user had left, for up to the token TTL (24h).
 *
 * A left user's old token must be rejected, while the user keeps access to
 * their own household.
 */
describe('Stale JWT claims after leaving a household', () => {
  const unwrap = (res) => (res.body.success ? res.body.data : res.body);
  const auth = (t) => ({ Authorization: `Bearer ${t}` });

  let tokenA;
  let hhA; // household A (owned by user A)
  let tokenB;
  let hhB; // household B (owned by user B); B is temporarily a member of A

  beforeAll(async () => {
    // User A owns household A.
    const emailA = `stale_a_${Date.now()}@example.com`;
    await request(app).post('/api/auth/register').send({
      householdName: 'Stale A House',
      email: emailA,
      password: 'Password123!',
      is_test: 1,
    });
    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: emailA, password: 'Password123!' });
    tokenA = unwrap(loginA).token;
    hhA = unwrap(loginA).household.id;

    // User B owns household B.
    const emailB = `stale_b_${Date.now()}@example.com`;
    await request(app).post('/api/auth/register').send({
      householdName: 'Stale B House',
      email: emailB,
      password: 'Password123!',
      is_test: 1,
    });
    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: emailB, password: 'Password123!' });
    const bData = unwrap(loginB);
    tokenB = bData.token;
    hhB = bData.household.id;
    const userBId = bData.user.id;
    const emailBPlain = emailB;

    // Add B as an active member of household A (the invite flow isn't wired into
    // registration, so link directly — setup only).
    await db
      .insert(userHouseholds)
      .values({ userId: userBId, householdId: hhA, role: 'member', isActive: true });

    // B selects household A so their next login JWT carries householdId = A.
    const selectRes = await request(app).post(`/api/households/${hhA}/select`).set(auth(tokenB));
    expect(selectRes.status).toBe(200);

    // Re-login: the JWT now has householdId = A, role = member.
    const loginB2 = await request(app)
      .post('/api/auth/login')
      .send({ email: emailBPlain, password: 'Password123!' });
    tokenB = unwrap(loginB2).token;
  });

  test('an active member can access the household', async () => {
    const res = await request(app).get(`/api/households/${hhA}/chores`).set(auth(tokenB));
    expect(res.status).toBe(200);
  });

  test('after leaving, the old token is rejected (stale claims cleared)', async () => {
    // B leaves household A (B is a member, not the last admin, so this succeeds).
    const leaveRes = await request(app).delete(`/api/households/${hhA}/leave`).set(auth(tokenB));
    expect(leaveRes.status).toBe(200);

    // The old token must no longer grant access to A.
    const res = await request(app).get(`/api/households/${hhA}/chores`).set(auth(tokenB));
    expect(res.status).toBe(403);
  });

  test('after leaving, the user still keeps access to their own household', async () => {
    const res = await request(app).get(`/api/households/${hhB}/chores`).set(auth(tokenB));
    expect(res.status).toBe(200);
  });
});
