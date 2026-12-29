const request = require('supertest');
const app = require('../App');

describe('Household settings persistence (PUT /api/households/:id)', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    const email = `hh_settings_test@example.com`;
    const password = 'Password123!';

    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Settings Test', email, password });

    const loginRes = await request(app).post('/api/auth/login').send({ email, password });

    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household.id;
  });

  it('should persist household-level settings (address, format, modules, schema, backup, debug)', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Settings Test Renamed',
        avatar: '🏡',
        addressStreet: '12 Test St',
        addressCity: 'Testville',
        addressZip: 'TE1 1ST',
        dateFormat: 'MM/dd/yyyy',
        decimals: 3,
        enabledModules: JSON.stringify(['pets', 'meals']),
        metadataSchema: JSON.stringify({ foo: 'bar' }),
        autoBackup: 0,
        backupRetention: 14,
        debugMode: 1,
        nightlyVersionFilter: 'v1.2.3',
      });

    expect(res.status).toBe(200);

    const getRes = await request(app)
      .get(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(getRes.status).toBe(200);
    const data = unwrap(getRes);

    expect(data.name).toBe('Settings Test Renamed');
    expect(data.avatar).toBe('🏡');
    expect(data.addressStreet).toBe('12 Test St');
    expect(data.addressCity).toBe('Testville');
    expect(data.addressZip).toBe('TE1 1ST');
    expect(data.dateFormat).toBe('MM/dd/yyyy');
    expect(data.decimals).toBe(3);
    expect(JSON.parse(data.enabledModules)).toEqual(['pets', 'meals']);
    expect(JSON.parse(data.metadataSchema)).toEqual({ foo: 'bar' });
    expect(data.autoBackup).toBe(false);
    expect(data.backupRetention).toBe(14);
    expect(data.debugMode).toBe(1);
    expect(data.nightlyVersionFilter).toBe('v1.2.3');
  });

  it('should coerce autoBackup from boolean and string forms too', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ autoBackup: '1' });
    expect(res.status).toBe(200);

    const getRes = await request(app)
      .get(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(unwrap(getRes).autoBackup).toBe(true);
  });

  it('should reject updates with no recognized fields', async () => {
    const res = await request(app)
      .put(`/api/households/${householdId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notARealField: 'x' });
    expect(res.status).toBe(400);
  });
});
