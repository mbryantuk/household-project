const request = require('supertest');
const app = require('../App');
const { db } = require('../db/index');
const { users, userHouseholds } = require('../db/schema');
const { eq, and } = require('drizzle-orm');

/**
 * Regression coverage for two broken HouseholdSelector features:
 *
 *  Bug M — "Leave Household": the button (HouseholdSelector.jsx) calls
 *    DELETE /api/households/:id/leave, but no such route existed -> 404 ->
 *    "Failed to leave household." The route must deactivate the user's
 *    membership (user_households.is_active=false) and refuse to let the last
 *    active admin leave (the household would become unmanageable, since
 *    POST/PUT/DELETE /:id all require an admin). my-households must also stop
 *    returning the left household (the frontend never filters is_active).
 *
 *  Bug N — "Export ZIP": handleExportHousehold POSTs /:id/backups (create,
 *    exists) then GETs /:id/backups/:filename (download) — but the download
 *    route never existed -> 404. The download must serve the zip, scoped to
 *    the household and protected against path traversal.
 */
describe('Household leave & backup download', () => {
  const unwrap = (res) => (res.body.success ? res.body.data : res.body);
  const auth = (token) => ({ Authorization: `Bearer ${token}` });

  const registerAndLogin = async (householdName) => {
    const email = `${householdName.replace(/\W+/g, '_').toLowerCase()}_${Date.now()}@example.com`;
    const password = 'Password123!';
    await request(app)
      .post('/api/auth/register')
      .send({ householdName, email, password, is_test: 1 });
    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    const data = unwrap(loginRes);
    return {
      email,
      password,
      token: data.token,
      userId: data.user.id,
      householdId: data.household.id,
    };
  };

  // ---------------------------------------------------------------
  // Bug M: DELETE /:id/leave
  // ---------------------------------------------------------------
  describe('DELETE /api/households/:id/leave', () => {
    let admin;
    let member; // a non-admin member of admin's household
    const memberEmail = `leave_member_${Date.now()}@example.com`;
    const memberPass = 'Password123!';

    beforeAll(async () => {
      admin = await registerAndLogin('Leave Test House');

      // Admin adds a member (creates the user if it doesn't exist).
      const addRes = await request(app)
        .post(`/api/households/${admin.householdId}/users`)
        .set(auth(admin.token))
        .send({ email: memberEmail, role: 'member', password: memberPass });
      expect(addRes.status).toBe(200);

      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: memberEmail, password: memberPass });
      const data = unwrap(loginRes);
      member = { token: data.token, userId: data.user.id };
    });

    const getLink = async (userId, householdId) => {
      const [link] = await db
        .select()
        .from(userHouseholds)
        .where(and(eq(userHouseholds.userId, userId), eq(userHouseholds.householdId, householdId)));
      return link;
    };

    test('a member can leave: 200 and membership is deactivated', async () => {
      const res = await request(app)
        .delete(`/api/households/${admin.householdId}/leave`)
        .set(auth(member.token));
      expect(res.status).toBe(200);

      const link = await getLink(member.userId, admin.householdId);
      expect(link).toBeDefined();
      expect(link.isActive).toBe(false);
    });

    test('after leaving, the household no longer appears in my-households', async () => {
      const res = await request(app).get('/api/auth/my-households').set(auth(member.token));
      expect(res.status).toBe(200);
      const list = unwrap(res);
      expect(list.find((h) => h.id === admin.householdId)).toBeUndefined();
    });

    test('leaving a household you are not an active member of returns 404', async () => {
      // The member already left in the previous test; leaving again 404s.
      const res = await request(app)
        .delete(`/api/households/${admin.householdId}/leave`)
        .set(auth(member.token));
      expect(res.status).toBe(404);
    });

    test('a user with no membership in the household cannot leave (404)', async () => {
      const outsider = await registerAndLogin('Outsider House');
      const res = await request(app)
        .delete(`/api/households/${admin.householdId}/leave`)
        .set(auth(outsider.token));
      expect(res.status).toBe(404);
    });
  });

  test('the last active admin cannot leave (409) and stays a member', async () => {
    const admin = await registerAndLogin('Last Admin House');

    const res = await request(app)
      .delete(`/api/households/${admin.householdId}/leave`)
      .set(auth(admin.token));
    expect(res.status).toBe(409);

    const [link] = await db
      .select()
      .from(userHouseholds)
      .where(
        and(
          eq(userHouseholds.userId, admin.userId),
          eq(userHouseholds.householdId, admin.householdId)
        )
      );
    expect(link.isActive).toBe(true);
  });

  // ---------------------------------------------------------------
  // Bug N: GET /:id/backups/:filename
  // ---------------------------------------------------------------
  describe('GET /api/households/:id/backups/:filename', () => {
    let admin;

    beforeAll(async () => {
      admin = await registerAndLogin('Backup Download House');
      // Force the tenant SQLite file into existence (createBackup needs it).
      await request(app)
        .get(`/api/households/${admin.householdId}/shopping-list?week_start=2026-01-05`)
        .set(auth(admin.token));
    });

    test('an admin can download a backup they just created', async () => {
      const createRes = await request(app)
        .post(`/api/households/${admin.householdId}/backups`)
        .set(auth(admin.token));
      expect(createRes.status).toBe(200);
      const { filename } = unwrap(createRes);
      expect(filename).toBeDefined();

      const dlRes = await request(app)
        .get(`/api/households/${admin.householdId}/backups/${filename}`)
        .set(auth(admin.token))
        .parse((res, cb) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers['content-disposition']).toContain(filename);
      expect(dlRes.body.length).toBeGreaterThan(0);
      // A zip file starts with the "PK" local-file-header magic bytes.
      expect(dlRes.body.slice(0, 2).toString()).toBe('PK');
    });

    test('a filename that does not belong to this household is rejected (404)', async () => {
      const res = await request(app)
        .get(`/api/households/${admin.householdId}/backups/some-other-household-backup.zip`)
        .set(auth(admin.token));
      expect(res.status).toBe(404);
    });

    test('a non-admin cannot download backups (403)', async () => {
      const memberEmail = `backup_member_${Date.now()}@example.com`;
      await request(app)
        .post(`/api/households/${admin.householdId}/users`)
        .set(auth(admin.token))
        .send({ email: memberEmail, role: 'member', password: 'Password123!' });
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: memberEmail, password: 'Password123!' });
      const memberToken = unwrap(loginRes).token;

      const res = await request(app)
        .get(`/api/households/${admin.householdId}/backups/anything.zip`)
        .set(auth(memberToken));
      expect(res.status).toBe(403);
    });
  });

  // ---------------------------------------------------------------
  // Bug P: exporting a household whose tenant DB was never created
  // ---------------------------------------------------------------
  describe('POST /api/households/:id/backups (never-opened household)', () => {
    test('exporting a household that has never been opened still succeeds', async () => {
      const admin = await registerAndLogin('Never Opened House');
      // No tenant-data access at all: the SQLite file does not exist yet.
      // createBackup must not 500 — it should create the (schema-only) tenant
      // DB and back it up, so "Export ZIP" works right after creating a house.
      const createRes = await request(app)
        .post(`/api/households/${admin.householdId}/backups`)
        .set(auth(admin.token));
      expect(createRes.status).toBe(200);
      const { filename } = unwrap(createRes);
      expect(filename).toBeDefined();

      // The backup must contain a real, schema'd database — not an empty file.
      // (The WAL is flushed before zipping, so the schema written at tenant-DB
      // creation time is actually present in the backed-up .db.)
      const dlRes = await request(app)
        .get(`/api/households/${admin.householdId}/backups/${filename}`)
        .set(auth(admin.token))
        .parse((res, cb) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dlRes.status).toBe(200);
      expect(dlRes.body.slice(0, 2).toString()).toBe('PK');

      const AdmZip = require('adm-zip');
      const zip = new AdmZip(dlRes.body);
      const dbEntry = zip.getEntries().find((e) => e.entryName.endsWith('.db'));
      expect(dbEntry).toBeDefined();
      const dbBuf = dbEntry.getData();
      expect(dbBuf.slice(0, 15).toString()).toBe('SQLite format 3');

      // Open the backed-up DB and confirm the schema is present.
      const sqlite3 = require('sqlite3');
      const os = require('os');
      const path = require('path');
      const fs = require('fs');
      const tmpDb = path.join(os.tmpdir(), `backup-verify-${Date.now()}.db`);
      fs.writeFileSync(tmpDb, dbBuf);
      const tableCount = await new Promise((resolve, reject) => {
        const db = new sqlite3.Database(tmpDb);
        db.get("SELECT count(*) AS n FROM sqlite_master WHERE type='table'", (err, row) => {
          db.close();
          if (err) reject(err);
          else resolve(row.n);
        });
      });
      fs.unlinkSync(tmpDb);
      expect(tableCount).toBeGreaterThan(0);
    });
  });
});
