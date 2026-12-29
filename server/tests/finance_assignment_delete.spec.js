const request = require('supertest');
const app = require('../App');

/**
 * Regression coverage for unassigning members from finance entities.
 *
 * The bug: all eight finance views (Loans, Mortgages, Savings, CreditCards,
 * Pensions, VehicleFinance, Banking, Agreements) unassign a member via
 *   DELETE /finance/assignments/:entityType/:entityId/:memberId
 * but the server only exposed the generic CRUD route
 *   DELETE /finance/assignments/:itemId
 * (two segments, addressed by a surrogate row id). finance_assignments has
 * NO id column — its primary key is (entity_type, entity_id, member_id) — so
 * the generic route could never address its rows, and the natural-key path
 * matched no route at all: every unassign 404'd.
 *
 * The fix is a natural-key DELETE route. It must HARD delete: a soft-deleted
 * row keeps its primary key, so re-assigning the same member to the same
 * entity would fail with a PK constraint violation.
 */
describe('💰 Finance assignment natural-key DELETE', () => {
  let householdId;
  let token;
  let memberId;
  const email = `assign_del_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Assign Delete House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;

    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    // A fresh household has no member rows (registration doesn't seed one —
    // members are added via the People view), so create one explicitly.
    const memberRes = await request(app)
      .post(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Person', type: 'adult' });
    expect(memberRes.status).toBe(201);
    memberId = memberRes.body.data.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  const createLoan = async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/finance/loans`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Loan', amount: 5000 });
    expect(res.status).toBe(201);
    return res.body.data.id;
  };

  const assign = async (loanId) =>
    request(app)
      .post(`/api/households/${householdId}/finance/assignments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ entity_type: 'loan', entity_id: loanId, member_id: memberId });

  const unassign = (loanId) =>
    request(app)
      .delete(`/api/households/${householdId}/finance/assignments/loan/${loanId}/${memberId}`)
      .set('Authorization', `Bearer ${token}`);

  test('DELETE /finance/assignments/:entityType/:entityId/:memberId removes the assignment', async () => {
    const loanId = await createLoan();
    const assignRes = await assign(loanId);
    expect([200, 201]).toContain(assignRes.status);

    // The path every finance view actually calls — previously 404.
    const delRes = await unassign(loanId);
    expect(delRes.status).toBe(200);

    // The assignment is gone from the list.
    const listRes = await request(app)
      .get(`/api/households/${householdId}/finance/assignments?entity_type=loan`)
      .set('Authorization', `Bearer ${token}`);
    const rows = (listRes.body.data || []).filter(
      (a) => String(a.entity_id) === String(loanId) && String(a.member_id) === String(memberId)
    );
    expect(rows.length).toBe(0);
  });

  test('re-assigning after unassign succeeds (hard delete, no PK violation)', async () => {
    const loanId = await createLoan();
    await assign(loanId);
    const delRes = await unassign(loanId);
    expect(delRes.status).toBe(200);

    // Same natural key again — a soft delete would leave the PK row behind
    // and this INSERT would fail with a constraint violation.
    const reassignRes = await assign(loanId);
    expect([200, 201]).toContain(reassignRes.status);
  });

  test('unassigning a non-existent assignment returns 404', async () => {
    const res = await request(app)
      .delete(`/api/households/${householdId}/finance/assignments/loan/999999/${memberId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});
