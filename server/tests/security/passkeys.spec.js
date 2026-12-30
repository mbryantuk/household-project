const request = require('supertest');
const app = require('../../App');
const { db } = require('../../db/index');
const { users, passkeys } = require('../../db/schema');
const { eq } = require('drizzle-orm');
const base64url = require('base64url');

// Stateful in-memory Redis mock so the WebAuthn challenge lifecycle
// (store -> consume -> reject replay) is exercised deterministically without an
// external Redis. The default test mock (get -> null) cannot store challenges,
// which would make every verify call fail at the challenge step.
jest.mock('../../services/redis', () => {
  const store = new Map();
  return {
    get: async (key) => (store.has(key) ? store.get(key) : null),
    set: async (key, value) => {
      store.set(key, value);
      return 'OK';
    },
    del: async (key) => (store.delete(key) ? 1 : 0),
    on: () => {},
  };
});

// Build a minimal clientDataJSON carrying the given challenge, the way a real
// authenticator would. extractChallenge() base64url-decodes it and reads
// .challenge — enough to drive the challenge check without a full attestation.
const clientDataWithChallenge = (challenge) =>
  base64url.encode(
    JSON.stringify({
      type: 'webauthn.get',
      challenge,
      origin: 'http://localhost',
      crossOrigin: false,
    })
  );

describe('Passkeys (WebAuthn)', () => {
  let tokenA;
  let userA;
  let tokenB;
  let userB;

  // Register + login a user, returning { token, user }.
  const makeUser = async (label) => {
    const email = `passkey-${label}-${Date.now()}@example.com`;
    await request(app)
      .post('/api/auth/register')
      .send({
        householdName: `Passkey ${label} House`,
        email,
        password: 'Password123!',
        firstName: 'Passkey',
        lastName: label,
      });
    const loginRes = await request(app).post('/api/auth/login').send({
      email,
      password: 'Password123!',
    });
    const token = loginRes.body.data.token;
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    return { token, user, email };
  };

  // Insert a passkey row directly (stands in for a completed registration).
  const seedPasskey = async (userId, credentialId, name = null) => {
    await db.insert(passkeys).values({
      id: credentialId,
      userId,
      webauthnUserId: String(userId),
      publicKey: Buffer.from('test-public-key').toString('base64'),
      counter: 0,
      deviceType: 'singleDevice',
      name,
      backedUp: false,
      transports: JSON.stringify(['internal']),
    });
  };

  beforeAll(async () => {
    const a = await makeUser('A');
    tokenA = a.token;
    userA = a.user;
    const b = await makeUser('B');
    tokenB = b.token;
    userB = b.user;
  });

  describe('GET /api/passkeys/register/options', () => {
    it('returns valid registration options for an authenticated user', async () => {
      const res = await request(app)
        .get('/api/passkeys/register/options')
        .set('Authorization', `Bearer ${tokenA}`);

      expect(res.status).toBe(200);
      expect(typeof res.body.challenge).toBe('string');
      expect(res.body.challenge.length).toBeGreaterThan(0);
      expect(res.body.rp.name).toBe('Hearthstone');
      expect(res.body.rp.id).toBeDefined();
      expect(res.body.user.id).toBeDefined();
      expect(res.body.user.name).toBeDefined();
      expect(Array.isArray(res.body.excludeCredentials)).toBe(true);
      expect(res.body.pubKeyCredParams).toBeDefined();
    });

    it('rejects unauthenticated requests', async () => {
      const res = await request(app).get('/api/passkeys/register/options');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/passkeys/login/options', () => {
    it('returns options for a user who has a passkey', async () => {
      await seedPasskey(userA.id, `cred-login-${userA.id}`);

      const res = await request(app)
        .get('/api/passkeys/login/options')
        .query({ email: userA.email });

      expect(res.status).toBe(200);
      expect(typeof res.body.challenge).toBe('string');
      expect(Array.isArray(res.body.allowCredentials)).toBe(true);
      expect(res.body.allowCredentials.length).toBeGreaterThan(0);
    });

    it('rejects a user with no passkeys', async () => {
      const res = await request(app)
        .get('/api/passkeys/login/options')
        .query({ email: userB.email });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/no passkeys/i);
    });

    it('404s for an unknown email', async () => {
      const res = await request(app)
        .get('/api/passkeys/login/options')
        .query({ email: `nobody-${Date.now()}@example.com` });

      expect(res.status).toBe(404);
    });

    it('400s when email is missing', async () => {
      const res = await request(app).get('/api/passkeys/login/options');
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/passkeys (list)', () => {
    it('lists only the caller’s passkeys with camelCase fields', async () => {
      await seedPasskey(userA.id, `cred-list-a1-${userA.id}`);
      await seedPasskey(userA.id, `cred-list-a2-${userA.id}`);
      await seedPasskey(userB.id, `cred-list-b1-${userB.id}`);

      const res = await request(app).get('/api/passkeys').set('Authorization', `Bearer ${tokenA}`);

      expect(res.status).toBe(200);
      const ids = res.body.data.map((pk) => pk.id);
      expect(ids).toContain(`cred-list-a1-${userA.id}`);
      expect(ids).toContain(`cred-list-a2-${userA.id}`);
      expect(ids).not.toContain(`cred-list-b1-${userB.id}`);

      // The frontend (PasskeyManager) reads these camelCase keys — pin the contract.
      const entry = res.body.data.find((pk) => pk.id === `cred-list-a1-${userA.id}`);
      expect(entry).toHaveProperty('deviceType');
      expect(entry).toHaveProperty('createdAt');
      expect(entry).toHaveProperty('lastUsedAt');
      expect(entry.deviceType).toBe('singleDevice');
    });

    it('returns the user-assigned name', async () => {
      await seedPasskey(userA.id, `cred-name-${userA.id}`, 'Work Laptop');

      const res = await request(app).get('/api/passkeys').set('Authorization', `Bearer ${tokenA}`);

      expect(res.status).toBe(200);
      const entry = res.body.data.find((pk) => pk.id === `cred-name-${userA.id}`);
      expect(entry.name).toBe('Work Laptop');
    });
  });

  describe('PATCH /api/passkeys/:id (rename)', () => {
    it('renames your own passkey', async () => {
      await seedPasskey(userA.id, `cred-rename-${userA.id}`, 'Old Name');

      const res = await request(app)
        .patch(`/api/passkeys/cred-rename-${userA.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'New Name' });

      expect(res.status).toBe(200);
      const list = await request(app).get('/api/passkeys').set('Authorization', `Bearer ${tokenA}`);
      const entry = list.body.data.find((pk) => pk.id === `cred-rename-${userA.id}`);
      expect(entry.name).toBe('New Name');
    });

    it('cannot rename a passkey you do not own (tenancy isolation)', async () => {
      await seedPasskey(userA.id, `cred-ren-iso-${userA.id}`, 'A key');

      const res = await request(app)
        .patch(`/api/passkeys/cred-ren-iso-${userA.id}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ name: 'Hijacked' });

      expect(res.status).toBe(404);
    });

    it('rejects a blank name', async () => {
      await seedPasskey(userA.id, `cred-ren-blank-${userA.id}`, 'A key');

      const res = await request(app)
        .patch(`/api/passkeys/cred-ren-blank-${userA.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: '   ' });

      expect(res.status).toBe(400);
    });

    it('rejects an overlong name', async () => {
      await seedPasskey(userA.id, `cred-ren-long-${userA.id}`, 'A key');

      const res = await request(app)
        .patch(`/api/passkeys/cred-ren-long-${userA.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'x'.repeat(200) });

      expect(res.status).toBe(400);
    });
  });

  describe('DELETE /api/passkeys/:id', () => {
    it('deletes the caller’s own passkey', async () => {
      await seedPasskey(userA.id, `cred-del-${userA.id}`);

      const res = await request(app)
        .delete(`/api/passkeys/cred-del-${userA.id}`)
        .set('Authorization', `Bearer ${tokenA}`);

      expect(res.status).toBe(200);

      const list = await request(app).get('/api/passkeys').set('Authorization', `Bearer ${tokenA}`);
      expect(list.body.data.map((pk) => pk.id)).not.toContain(`cred-del-${userA.id}`);
    });

    it('cannot delete another user’s passkey (tenancy isolation)', async () => {
      await seedPasskey(userA.id, `cred-iso-${userA.id}`);

      const res = await request(app)
        .delete(`/api/passkeys/cred-iso-${userA.id}`)
        .set('Authorization', `Bearer ${tokenB}`);

      expect(res.status).toBe(404);

      // Still present for its owner.
      const list = await request(app).get('/api/passkeys').set('Authorization', `Bearer ${tokenA}`);
      expect(list.body.data.map((pk) => pk.id)).toContain(`cred-iso-${userA.id}`);
    });
  });

  describe('challenge lifecycle (replay protection)', () => {
    it('register/verify rejects an unknown challenge', async () => {
      const res = await request(app)
        .post('/api/passkeys/register/verify')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          id: 'bogus',
          response: { clientDataJSON: clientDataWithChallenge('never-issued-challenge') },
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/challenge expired or invalid/i);
    });

    it('login/verify rejects an unknown challenge', async () => {
      const res = await request(app)
        .post('/api/passkeys/login/verify')
        .send({
          email: userA.email,
          id: 'bogus',
          response: { clientDataJSON: clientDataWithChallenge('never-issued-challenge') },
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/challenge expired or invalid/i);
    });

    it('consumes the challenge so it cannot be replayed', async () => {
      // 1. Issue a real challenge.
      const options = await request(app)
        .get('/api/passkeys/register/options')
        .set('Authorization', `Bearer ${tokenA}`);
      const challenge = options.body.challenge;

      // 2. Present it with a bogus attestation. The challenge check runs first and
      //    consumes it; the attestation then fails, so registration does not succeed.
      const body = {
        id: 'bogus',
        response: {
          clientDataJSON: clientDataWithChallenge(challenge),
          attestationObject: 'bogus',
        },
      };
      const first = await request(app)
        .post('/api/passkeys/register/verify')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(body);
      expect(first.status).not.toBe(200);

      // 3. Replay the same challenge — now expired/consumed.
      const second = await request(app)
        .post('/api/passkeys/register/verify')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(body);
      expect(second.status).toBe(400);
      expect(second.body.error).toMatch(/challenge expired or invalid/i);
    });
  });
});
