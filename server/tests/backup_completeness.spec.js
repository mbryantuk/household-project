const request = require('supertest');
const app = require('../App');
const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * A backup must contain the household's *committed* data, not just whatever has
 * been checkpointed from the write-ahead log into the main .db file. SQLite in
 * WAL mode keeps recent writes in the -wal file until a checkpoint; zipping only
 * the main .db without flushing would silently produce an incomplete backup.
 */
describe('Backup completeness (WAL flush)', () => {
  const unwrap = (res) => (res.body.success ? res.body.data : res.body);
  const auth = (token) => ({ Authorization: `Bearer ${token}` });

  const extractDb = (zipBuffer) => {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(zipBuffer);
    const dbEntry = zip.getEntries().find((e) => e.entryName.endsWith('.db'));
    const tmpDb = path.join(
      os.tmpdir(),
      `bc-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
    );
    fs.writeFileSync(tmpDb, dbEntry.getData());
    return tmpDb;
  };

  const query = (tmpDb, sql, params) =>
    new Promise((resolve, reject) => {
      const sqlite3 = require('sqlite3');
      const db = new sqlite3.Database(tmpDb);
      db.all(sql, params, (err, rows) => {
        db.close();
        if (err) reject(err);
        else resolve(rows);
      });
    });

  test('a backup taken right after adding data contains that data', async () => {
    const email = `backup_complete_${Date.now()}@example.com`;
    await request(app).post('/api/auth/register').send({
      householdName: 'Backup Complete House',
      email,
      password: 'Password123!',
      is_test: 1,
    });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    const data = unwrap(loginRes);
    const token = data.token;
    const hhId = data.household.id;

    // Add a shopping item (tenant data) — this creates the tenant DB and writes
    // the row. In WAL mode the row may still live only in the -wal file.
    const addRes = await request(app)
      .post(`/api/households/${hhId}/shopping-list`)
      .set(auth(token))
      .send({ name: 'WAL-TEST-ITEM', quantity: '1', week_start: '2026-01-05' });
    expect([200, 201]).toContain(addRes.status);

    // Create a backup immediately (no checkpoint in between).
    const createRes = await request(app).post(`/api/households/${hhId}/backups`).set(auth(token));
    expect(createRes.status).toBe(200);
    const filename = unwrap(createRes).filename;

    const dlRes = await request(app)
      .get(`/api/households/${hhId}/backups/${filename}`)
      .set(auth(token))
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(dlRes.status).toBe(200);

    const tmpDb = extractDb(dlRes.body);
    let rows;
    try {
      rows = await query(tmpDb, 'SELECT name FROM shopping_items WHERE household_id = ?', [hhId]);
    } finally {
      fs.unlinkSync(tmpDb);
    }
    expect(rows.some((r) => r.name === 'WAL-TEST-ITEM')).toBe(true);
  });

  test('a full-system backup contains committed data for every household (WAL flush)', async () => {
    const email = `backup_full_${Date.now()}@example.com`;
    // Full-system backup zips every tenant .db file, which can be slow under
    // parallel test load. 15s gives enough headroom without masking real hangs.
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Backup Full House', email, password: 'Password123!', is_test: 1 });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    const data = unwrap(loginRes);
    const token = data.token;
    const hhId = data.household.id;

    // Add a shopping item (tenant data) — in WAL mode the row may live only in
    // the -wal file, not the main .db.
    const addRes = await request(app)
      .post(`/api/households/${hhId}/shopping-list`)
      .set(auth(token))
      .send({ name: 'FULL-WAL-ITEM', quantity: '1', week_start: '2026-01-05' });
    expect([200, 201]).toContain(addRes.status);

    // Full-system backup (householdId = null) zips every tenant .db file. It must
    // flush each household's WAL too, not just the single-household path.
    const { createBackup, BACKUP_DIR } = require('../services/backup');
    const filename = await createBackup(null);
    const zipPath = path.join(BACKUP_DIR, filename);
    expect(fs.existsSync(zipPath)).toBe(true);

    const AdmZip = require('adm-zip');
    const zip = new AdmZip(zipPath);
    const dbEntry = zip.getEntries().find((e) => e.entryName === `household_${hhId}.db`);
    expect(dbEntry).toBeDefined();
    const tmpDb = path.join(
      os.tmpdir(),
      `bc-full-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
    );
    fs.writeFileSync(tmpDb, dbEntry.getData());
    let rows;
    try {
      rows = await query(tmpDb, 'SELECT name FROM shopping_items WHERE household_id = ?', [hhId]);
    } finally {
      fs.unlinkSync(tmpDb);
      fs.unlinkSync(zipPath);
    }
    expect(rows.some((r) => r.name === 'FULL-WAL-ITEM')).toBe(true);
  }, 15000);
});
