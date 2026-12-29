const fs = require('fs');
const path = require('path');
const admZip = require('adm-zip');

// Canonical tenant-DB directory (respects TENANT_DATA_DIR for test isolation).
// Previously hardcoded '../data', which drifted from db.js and broke backup/restore
// whenever the active data dir differed.
const { DATA_DIR, getTenantDb } = require('../db');
const BACKUP_DIR = path.join(__dirname, '../backups');

if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

/**
 * Creates a zip backup of the data directory or a specific household.
 * @param {string|number} householdId - Optional. If provided, only back up that household's DB.
 * @param {object} manifest - Optional. Additional metadata to include in the backup.
 * @returns {Promise<string>} Path to the created backup file.
 */
const createBackup = async (householdId = null, manifest = null) => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const prefix = householdId ? `household-${householdId}` : 'totem-full';
  const fileName = `${prefix}-backup-${timestamp}.zip`;
  const filePath = path.join(BACKUP_DIR, fileName);

  const zip = new admZip();

  if (householdId) {
    // Individual Household Backup.
    const dbFile = `household_${householdId}.db`;
    const fullPath = path.join(DATA_DIR, dbFile);
    // Ensure the tenant DB exists (creates the schema for a household that has
    // never been opened, so "Export ZIP" right after creating a house doesn't
    // fail with "Database not found").
    const tenantDb = await getTenantDb(householdId);
    // Flush the write-ahead log into the main .db file. SQLite in WAL mode keeps
    // recent writes (and even the schema of a freshly created DB) in the -wal
    // file until a checkpoint; zipping the main .db without flushing would
    // silently produce an incomplete/empty backup.
    await new Promise((resolve) => {
      tenantDb.run('PRAGMA wal_checkpoint(TRUNCATE);', () => resolve());
    });
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Database for household ${householdId} not found.`);
    }
    zip.addLocalFile(fullPath);
  } else {
    // Full System Backup. Flush each household's write-ahead log into its main
    // .db file before zipping, for the same reason as the single-household path:
    // in WAL mode recent writes (and even the schema of a freshly created DB)
    // live in the -wal file until a checkpoint, so zipping the main .db without
    // flushing would silently produce an incomplete backup.
    const files = fs.readdirSync(DATA_DIR);
    for (const file of files) {
      if (!file.endsWith('.db')) continue;
      const match = file.match(/^household_(\d+)\.db$/);
      if (match) {
        try {
          const tenantDb = await getTenantDb(parseInt(match[1], 10));
          await new Promise((resolve) => {
            tenantDb.run('PRAGMA wal_checkpoint(TRUNCATE);', () => resolve());
          });
        } catch (err) {
          // Best-effort: if a household DB can't be opened/checkpointed, still
          // include the file as-is rather than failing the whole backup.
        }
      }
      zip.addLocalFile(path.join(DATA_DIR, file));
    }
  }

  if (manifest) {
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  }

  zip.writeZip(filePath);
  return fileName;
};

/**
 * Deletes backups older than retentionDays.
 * @param {number} retentionDays
 */
const cleanOldBackups = (retentionDays = 30) => {
  fs.readdir(BACKUP_DIR, (err, files) => {
    if (err) return console.error('Backup Clean Error:', err);

    const now = Date.now();
    const cutoff = retentionDays * 24 * 60 * 60 * 1000;

    files.forEach((file) => {
      if (!file.endsWith('.zip')) return;

      const filePath = path.join(BACKUP_DIR, file);
      fs.stat(filePath, (statErr, stats) => {
        if (statErr) return;

        if (now - stats.mtimeMs > cutoff) {
          fs.unlink(filePath, (unlinkErr) => {
            if (!unlinkErr) console.log(`Deleted old backup: ${file}`);
          });
        }
      });
    });
  });
};

/**
 * Restores a backup from a zip file path.
 * WARNING: Overwrites existing data.
 * @param {string} zipFilePath
 * @param {string|number} householdId - Optional. If provided, only allow restoring that specific household's DB.
 */
const restoreBackup = (zipFilePath, householdId = null) => {
  return new Promise((resolve, reject) => {
    try {
      const zip = new admZip(zipFilePath);

      if (householdId) {
        // Safety check: Ensure the zip contains the correct file and nothing else malicious
        const entries = zip.getEntries();
        const expectedFile = `household_${householdId}.db`;

        // Validate all entries for Zip Slip even in single-tenant mode
        entries.forEach((entry) => {
          const fullPath = path.join(DATA_DIR, entry.entryName);
          if (!fullPath.startsWith(DATA_DIR)) {
            throw new Error(`Malicious zip entry detected: ${entry.entryName}`);
          }
        });

        const hasValidEntry = entries.some((e) => e.entryName === expectedFile);
        if (!hasValidEntry) {
          return reject(new Error(`Backup does not contain data for household ${householdId}`));
        }

        // Extract only the specific household DB
        zip.extractEntryTo(expectedFile, DATA_DIR, false, true);
      } else {
        // Full Restore - Validate all entries first
        const entries = zip.getEntries();
        entries.forEach((entry) => {
          const fullPath = path.join(DATA_DIR, entry.entryName);
          if (!fullPath.startsWith(DATA_DIR)) {
            throw new Error(`Malicious zip entry detected: ${entry.entryName}`);
          }
        });
        zip.extractAllTo(DATA_DIR, true);
      }
      resolve();
    } catch (err) {
      reject(err);
    }
  });
};

/**
 * Lists available backups, optionally filtered by household.
 */
const listBackups = (householdId = null) => {
  return new Promise((resolve, reject) => {
    fs.readdir(BACKUP_DIR, (err, files) => {
      if (err) return reject(err);

      const backups = files
        .filter((f) => f.endsWith('.zip'))
        .filter((f) => !householdId || f.startsWith(`household-${householdId}`))
        .map((f) => {
          const stats = fs.statSync(path.join(BACKUP_DIR, f));
          return {
            filename: f,
            size: stats.size,
            created: stats.mtime,
          };
        })
        .sort((a, b) => b.created - a.created);

      resolve(backups);
    });
  });
};

module.exports = {
  createBackup,
  cleanOldBackups,
  restoreBackup,
  listBackups,
  BACKUP_DIR,
  DATA_DIR,
};
