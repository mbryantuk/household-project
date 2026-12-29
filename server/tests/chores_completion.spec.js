const request = require('supertest');
const app = require('../App');

/**
 * Chore completion — member attribution.
 *
 * POST /chores/:id/complete stored req.user.id (the GLOBAL user id) into
 * chore_completions.member_id, but that column references members(id) (the
 * TENANT member) and GET /chores/stats joins members.id = member_id. The two
 * id spaces are independent (users live in Postgres, members in per-household
 * SQLite, and there is no user->member mapping), so completions were attributed
 * to the wrong member — or dropped — breaking the gamification stats. A
 * completion should be credited to the member the chore is assigned to.
 */
describe('Chore completion member attribution', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    const email = `chore_complete_${Date.now()}@example.com`;
    const password = 'Password123!';
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Chore Complete House', email, password, is_test: 1 });
    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household?.id;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  const createMember = async (name) => {
    const res = await request(app)
      .post(`/api/households/${householdId}/members`)
      .set(auth())
      .send({ type: 'child', name, first_name: name });
    expect(res.status).toBe(201);
    return unwrap(res).id;
  };

  test('attributes a completion to the chore assigned member, not the user id', async () => {
    // Two members; the chore is assigned to the SECOND one (B). B's member id
    // is therefore 2 in a fresh tenant DB, which the global user id (1 on a
    // fresh testcontainer, or a large number in a shared run) will not match —
    // so the buggy code cannot accidentally credit B.
    const memberA = await createMember('Alice');
    const memberB = await createMember('Bobby');

    const choreRes = await request(app)
      .post(`/api/households/${householdId}/chores`)
      .set(auth())
      .send({
        name: 'Take out the trash',
        assigned_member_id: memberB,
        frequency: 'weekly',
        value: 5,
        next_due_date: '2026-01-01',
        emoji: '🗑️',
      });
    expect(choreRes.status).toBe(201);
    const choreId = unwrap(choreRes).id;

    // Complete the chore as the logged-in user.
    const completeRes = await request(app)
      .post(`/api/households/${householdId}/chores/${choreId}/complete`)
      .set(auth())
      .send({ date: new Date().toISOString() });
    expect(completeRes.status).toBe(200);

    // Stats must credit the assigned member (B) and not member A.
    const statsRes = await request(app)
      .get(`/api/households/${householdId}/chores/stats`)
      .set(auth());
    expect(statsRes.status).toBe(200);
    const stats = unwrap(statsRes);
    const a = stats.find((s) => s.id === memberA);
    const b = stats.find((s) => s.id === memberB);

    expect(b.tasks_completed).toBeGreaterThanOrEqual(1);
    expect(a.tasks_completed).toBe(0);
  });
});

/**
 * Rescheduling recurring chores.
 *
 * POST /chores/:id/complete recorded the completion but never advanced
 * next_due_date, so daily/weekly/monthly chores stayed stuck on their old
 * (often past) due date forever: the UI kept showing them as overdue and they
 * never reappeared in the "due today" list. Completing a recurring chore should
 * reschedule it one interval out, catching up past-due cycles so the chore is
 * never left in the past. One-off chores (and chores without a frequency) are
 * not rescheduled.
 */
describe('Recurring chore rescheduling on completion', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);
  const auth = () => ({ Authorization: `Bearer ${token}` });

  const fmt = (d) => d.toISOString().slice(0, 10);
  // Pure-UTC arithmetic so expectations match the server's UTC date math
  // (SQLite date('now') and toISOString are both UTC).
  const daysFromNow = (n) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + n);
    return fmt(d);
  };

  beforeAll(async () => {
    const email = `chore_reschedule_${Date.now()}@example.com`;
    await request(app).post('/api/auth/register').send({
      householdName: 'Chore Reschedule House',
      email,
      password: 'Password123!',
      is_test: 1,
    });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household?.id;
  });

  const createChore = async (fields) => {
    const res = await request(app)
      .post(`/api/households/${householdId}/chores`)
      .set(auth())
      .send({ name: 'Test chore', ...fields });
    expect(res.status).toBe(201);
    return unwrap(res).id;
  };

  const getChore = async (id) => {
    const res = await request(app).get(`/api/households/${householdId}/chores`).set(auth());
    expect(res.status).toBe(200);
    return unwrap(res).find((c) => c.id === id);
  };

  const complete = async (choreId) => {
    const res = await request(app)
      .post(`/api/households/${householdId}/chores/${choreId}/complete`)
      .set(auth())
      .send({});
    expect(res.status).toBe(200);
    return unwrap(res);
  };

  test('weekly chore reschedules 7 days past its (past) due date', async () => {
    const choreId = await createChore({ frequency: 'weekly', next_due_date: daysFromNow(-3) });
    const data = await complete(choreId);
    // 3 days ago + 7 days = 4 days from now (already in the future, no catch-up).
    expect(data.next_due_date).toBe(daysFromNow(4));
    const chore = await getChore(choreId);
    expect(chore.next_due_date).toBe(daysFromNow(4));
  });

  test('daily chore overdue by several days catches up to today', async () => {
    const choreId = await createChore({ frequency: 'daily', next_due_date: daysFromNow(-5) });
    await complete(choreId);
    const chore = await getChore(choreId);
    // 5 days ago + 1 day, repeated until today or later, lands on today.
    expect(chore.next_due_date).toBe(daysFromNow(0));
  });

  test('monthly chore advances by one calendar month (clamped to month end)', async () => {
    const choreId = await createChore({ frequency: 'monthly', next_due_date: daysFromNow(0) });
    await complete(choreId);
    const chore = await getChore(choreId);
    // One calendar month out, clamped to the last day of the target month
    // (e.g. Jan 31 -> Feb 28, not an overflow into March).
    const now = new Date();
    const expected = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    expected.setUTCMonth(expected.getUTCMonth() + 1);
    const lastDay = new Date(
      Date.UTC(expected.getUTCFullYear(), expected.getUTCMonth() + 1, 0)
    ).getUTCDate();
    expected.setUTCDate(Math.min(now.getUTCDate(), lastDay));
    expect(chore.next_due_date).toBe(fmt(expected));
  });

  test('one-off chore is not rescheduled', async () => {
    const choreId = await createChore({ frequency: 'one_off', next_due_date: daysFromNow(-3) });
    await complete(choreId);
    const chore = await getChore(choreId);
    expect(chore.next_due_date).toBe(daysFromNow(-3));
  });

  test('chore without a frequency is not rescheduled', async () => {
    const choreId = await createChore({ next_due_date: daysFromNow(-3) });
    await complete(choreId);
    const chore = await getChore(choreId);
    expect(chore.next_due_date).toBe(daysFromNow(-3));
  });
});
