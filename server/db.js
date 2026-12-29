const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const { initializeHouseholdSchema } = require('./schema');

/**
 * LEGACY DATABASE INITIALIZATION (SQLite)
 * Still used for individual household data files.
 */

// Tenant SQLite files live here by default. Tests override TENANT_DATA_DIR to an
// isolated directory so they never reuse stale/corrupt household_*.db files from
// previous runs (which caused SQLITE_NOTADB + cross-test data leakage) and never
// pollute the dev/production data directory.
const DATA_DIR = process.env.TENANT_DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Global SQLite is now LEGACY and mostly used for backward compatibility during migration
const GLOBAL_DB_PATH = path.join(DATA_DIR, 'global.db');
const globalDb = new sqlite3.Database(GLOBAL_DB_PATH, (err) => {
  if (err) console.error('Global DB Connection Error:', err.message);
  else if (process.env.NODE_ENV !== 'test')
    console.log('Connected to Legacy Global SQLite database.');
});

const tenantDbs = {};
const tenantInitPromises = {};

/**
 * GET HOUSEHOLD DB (SQLite Tenant)
 */
function getHouseholdDb(id) {
  if (tenantDbs[id]) return tenantDbs[id];
  const dbPath = path.join(DATA_DIR, `household_${id}.db`);
  const db = new sqlite3.Database(dbPath);

  db.serialize(() => {
    db.run('PRAGMA journal_mode = WAL;');
    db.run('PRAGMA synchronous = NORMAL;');
    db.run('PRAGMA busy_timeout = 5000;');
  });

  tenantDbs[id] = db;
  return db;
}

/**
 * ENSURE HOUSEHOLD SCHEMA (SQLite)
 * Uses the standard schema.js initialization
 */
async function ensureHouseholdSchema(db, id) {
  if (tenantInitPromises[id]) {
    return await tenantInitPromises[id];
  }

  tenantInitPromises[id] = new Promise((resolve, reject) => {
    initializeHouseholdSchema(db, id)
      .then(() => {
        // Because db.serialize queues operations, this dummy query will
        // only execute after the schema initialization queue finishes.
        db.get('SELECT 1', (err) => {
          if (err) reject(err);
          else resolve();
        });
      })
      .catch(reject);
  });

  return await tenantInitPromises[id];
}

/**
 * GET TENANT DB (SQLite) — ensures the schema exists, then returns the handle.
 * Convenience wrapper used by services that only have a household id (not a
 * req.tenantDb from the useTenantDb middleware). Idempotent: getHouseholdDb
 * caches the handle and ensureHouseholdSchema caches init + uses
 * CREATE TABLE IF NOT EXISTS, so repeated calls are cheap.
 */
async function getTenantDb(id) {
  const db = getHouseholdDb(id);
  await ensureHouseholdSchema(db, id);
  return db;
}

/**
 * HELPER: Promisified DB GET
 */
function dbGet(db, query, params = []) {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

/**
 * HELPER: Promisified DB ALL
 */
function dbAll(db, query, params = []) {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

/**
 * HELPER: Promisified DB RUN
 */
function dbRun(db, query, params = []) {
  return new Promise((resolve, reject) => {
    db.run(query, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

module.exports = {
  globalDb,
  getHouseholdDb,
  ensureHouseholdSchema,
  getTenantDb,
  dbGet,
  dbAll,
  dbRun,
  DATA_DIR,
};
