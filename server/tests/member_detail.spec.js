const request = require('supertest');
const app = require('../App');

// Covers two member/pet bugs:
//  A) Pet-specific fields (breed, microchip_number, gender, notes) are collected
//     by the PetsView form but were never persisted (no columns / not in handlers).
//  B) GET /members/:id did not exist, so the GenericObjectView detail page
//     (used by both People and Pets) 404'd and showed "Failed to load".
describe('Member detail + pet fields', () => {
  let token;
  let householdId;

  const unwrap = (res) => (res.body.success ? res.body.data : res.body);

  beforeAll(async () => {
    const email = `member_detail_test@example.com`;
    const password = 'Password123!';

    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Member Detail Test', email, password });

    const loginRes = await request(app).post('/api/auth/login').send({ email, password });

    const data = unwrap(loginRes);
    token = data.token;
    householdId = data.household.id;
  });

  const createPet = async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'pet',
        name: 'Rex',
        species: 'Dog',
        emoji: '🐕',
        breed: 'Labrador',
        microchip_number: '123456789012345',
        gender: 'Male',
        notes: 'Loves the park',
        dob: '2020-01-01',
      });
    expect(res.status).toBe(201);
    return unwrap(res).id;
  };

  it('should persist pet-specific fields (breed, microchip_number, gender, notes)', async () => {
    const petId = await createPet();

    // Read back via the list endpoint (always existed).
    const listRes = await request(app)
      .get(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);

    const pet = unwrap(listRes).find((m) => m.id === petId);
    expect(pet).toBeDefined();
    expect(pet.name).toBe('Rex');
    expect(pet.species).toBe('Dog');
    expect(pet.breed).toBe('Labrador');
    expect(pet.microchip_number).toBe('123456789012345');
    expect(pet.gender).toBe('Male');
    expect(pet.notes).toBe('Loves the park');
  });

  it('should update pet-specific fields via PUT', async () => {
    const petId = await createPet();

    const putRes = await request(app)
      .put(`/api/households/${householdId}/members/${petId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ breed: 'German Shepherd', gender: 'Female', notes: 'Updated notes' });
    expect(putRes.status).toBe(200);

    const listRes = await request(app)
      .get(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`);
    const pet = unwrap(listRes).find((m) => m.id === petId);
    expect(pet.breed).toBe('German Shepherd');
    expect(pet.gender).toBe('Female');
    expect(pet.notes).toBe('Updated notes');
  });

  it('should fetch a single member by id (GET /members/:id)', async () => {
    const petId = await createPet();

    const res = await request(app)
      .get(`/api/households/${householdId}/members/${petId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);

    const pet = unwrap(res);
    expect(pet.id).toBe(petId);
    expect(pet.name).toBe('Rex');
    expect(pet.breed).toBe('Labrador');
  });

  it('should 404 for a non-existent member id', async () => {
    const res = await request(app)
      .get(`/api/households/${householdId}/members/999999`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  // The PeopleView detail form collects middle_name and alias, and the frontend
  // sends the whole object on create/update — but the handlers never destructured
  // them, so they were silently dropped (data loss). These guard both paths.
  it('should persist person middle_name and alias on create', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'adult',
        first_name: 'John',
        middle_name: 'Ronald',
        last_name: 'Doe',
        alias: 'Johnny',
      });
    expect(res.status).toBe(201);
    const memberId = unwrap(res).id;

    const listRes = await request(app)
      .get(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`);
    const person = unwrap(listRes).find((m) => m.id === memberId);
    expect(person.first_name).toBe('John');
    expect(person.middle_name).toBe('Ronald');
    expect(person.alias).toBe('Johnny');
  });

  it('should update middle_name via PUT', async () => {
    const res = await request(app)
      .post(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'adult', first_name: 'Jane', last_name: 'Smith' });
    const memberId = unwrap(res).id;

    const putRes = await request(app)
      .put(`/api/households/${householdId}/members/${memberId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ middle_name: 'Mary' });
    expect(putRes.status).toBe(200);

    const listRes = await request(app)
      .get(`/api/households/${householdId}/members`)
      .set('Authorization', `Bearer ${token}`);
    const person = unwrap(listRes).find((m) => m.id === memberId);
    expect(person.middle_name).toBe('Mary');
  });
});
