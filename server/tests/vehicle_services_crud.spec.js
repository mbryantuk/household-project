const request = require('supertest');
const app = require('../App');

/**
 * Coverage for the vehicle_services CRUD API (REQ-009).
 *
 * The vehicle_services table existed and was read by the maintenance-forecast
 * service, but there was no management API — services could not be created,
 * edited, or removed through the app. This pins the new nested routes under
 * /vehicles/:vehicleId/services: create, list (scoped to the vehicle), update,
 * soft-delete, plus tenancy (a household cannot touch another household's
 * vehicle's services).
 */
describe('🚗 Vehicle services CRUD', () => {
  let householdId;
  let token;
  let vehicleId;
  const email = `vserv_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'V Service House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);

    const vRes = await request(app)
      .post(`/api/households/${householdId}/vehicles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ make: 'Toyota', model: 'Corolla' });
    vehicleId = vRes.body.data.id;
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const base = () => `/api/households/${householdId}/vehicles/${vehicleId}/services`;

  test('POST creates a service and GET list returns it', async () => {
    const create = await request(app)
      .post(base())
      .set(auth())
      .send({
        date: '2026-12-30',
        description: 'Oil change',
        cost: 45.5,
        mileage: 50000,
        notes: 'Full synthetic',
      });
    expect(create.status).toBe(201);
    const serviceId = create.body.data.id;

    const list = await request(app).get(base()).set(auth());
    expect(list.status).toBe(200);
    expect(list.body.data.map((s) => s.id)).toContain(serviceId);
    const svc = list.body.data.find((s) => s.id === serviceId);
    expect(svc.description).toBe('Oil change');
    expect(svc.cost).toBe(45.5);
    expect(svc.mileage).toBe(50000);
  });

  test('PUT updates a service', async () => {
    const create = await request(app)
      .post(base())
      .set(auth())
      .send({ date: '2026-12-01', description: 'Tyres', cost: 200 });
    const serviceId = create.body.data.id;

    const upd = await request(app)
      .put(`${base()}/${serviceId}`)
      .set(auth())
      .send({ cost: 250, description: 'Tyre replacement' });
    expect(upd.status).toBe(200);

    const list = await request(app).get(base()).set(auth());
    const svc = list.body.data.find((s) => s.id === serviceId);
    expect(svc.cost).toBe(250);
    expect(svc.description).toBe('Tyre replacement');
  });

  test('DELETE soft-deletes and removes the service from the list', async () => {
    const create = await request(app)
      .post(base())
      .set(auth())
      .send({ date: '2026-11-01', description: 'Brake pads', cost: 80 });
    const serviceId = create.body.data.id;

    const del = await request(app).delete(`${base()}/${serviceId}`).set(auth());
    expect(del.status).toBe(200);

    const list = await request(app).get(base()).set(auth());
    expect(list.body.data.map((s) => s.id)).not.toContain(serviceId);
  });

  test('services are scoped to their own vehicle (no cross-vehicle leak)', async () => {
    const v2 = await request(app)
      .post(`/api/households/${householdId}/vehicles`)
      .set(auth())
      .send({ make: 'Ford', model: 'Focus' });
    const v2Id = v2.body.data.id;

    // A service on the first vehicle...
    await request(app)
      .post(base())
      .set(auth())
      .send({ date: '2026-12-15', description: 'For vehicle 1', cost: 10 });

    // ...must not appear under the second vehicle.
    const list2 = await request(app)
      .get(`/api/households/${householdId}/vehicles/${v2Id}/services`)
      .set(auth());
    expect(list2.status).toBe(200);
    expect(list2.body.data).toHaveLength(0);
  });

  test('cannot create a service on another household’s vehicle (tenancy)', async () => {
    const otherEmail = `vserv_other_${Date.now()}@test.com`;
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'V Service Other', email: otherEmail, password: 'Password123!' });
    const oLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: otherEmail, password: 'Password123!' });
    const oToken = oLogin.body.data.token;
    const oHh = oLogin.body.data.household?.id;
    await request(app)
      .post(`/api/households/${oHh}/select`)
      .set('Authorization', `Bearer ${oToken}`);

    // Attempt to attach a service to OUR vehicle from the OTHER household.
    const res = await request(app)
      .post(`/api/households/${oHh}/vehicles/${vehicleId}/services`)
      .set('Authorization', `Bearer ${oToken}`)
      .send({ date: '2026-12-30', description: 'Intruder', cost: 1 });
    expect(res.status).toBe(404);

    await request(app).delete(`/api/households/${oHh}`).set('Authorization', `Bearer ${oToken}`);
  });
});
