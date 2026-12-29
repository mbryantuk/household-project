#!/bin/bash
# --- Hearthstone production backup ---
# Backs up BOTH datastores to server/backups/db/ with retention:
#   1. Postgres (hearthstone) via pg_dump
#   2. SQLite per-household DBs (server/data/household_*.db) — each WAL is
#      checkpointed first so the tarball is a consistent snapshot.
#
# Run from the host (cron or manually). Idempotent. Retention only prunes this
# script's own outputs (server/backups/db/) — it never touches the manual
# household-*.zip exports in server/backups/.
set -euo pipefail
# Cron runs with a minimal PATH — make sure docker/gzip/tar are resolvable.
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

REPO="/home/matt/household-project-recovered"
BACKUP_DIR="$REPO/server/backups/db"
DATA_DIR="$REPO/server/data"
TS="$(date +%Y%m%d_%H%M%S)"
RETENTION_DAYS=7
PG_CONTAINER="hearth-db"
APP_CONTAINER="hearth-app"
PG_USER="hearth_user"
PG_DB="hearthstone"

mkdir -p "$BACKUP_DIR"
echo "[$(date)] 💾 Backup run $TS -> $BACKUP_DIR"

running() { docker ps --format '{{.Names}}' | grep -qx "$1"; }

# 1. Postgres dump -------------------------------------------------------------
if running "$PG_CONTAINER"; then
  docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" "$PG_DB" \
    | gzip > "$BACKUP_DIR/hearthstone_${TS}.sql.gz"
  echo "  ✅ postgres  -> hearthstone_${TS}.sql.gz ($(du -h "$BACKUP_DIR/hearthstone_${TS}.sql.gz" | cut -f1))"
else
  echo "  ⚠️  postgres container '$PG_CONTAINER' not running — skipped"
fi

# 2. SQLite household DBs ------------------------------------------------------
#    Checkpoint each tenant DB (flush -wal into the main .db) so the tar is not
#    missing recent writes, then archive the .db files from the host mount.
if running "$APP_CONTAINER"; then
  docker exec "$APP_CONTAINER" node -e '
    const sqlite3 = require("sqlite3"), fs = require("fs");
    const dir = "/app/server/data";
    const dbs = fs.readdirSync(dir).filter(f => /^household_\d+\.db$/.test(f));
    let pending = dbs.length;
    if (!pending) { process.exit(0); }
    dbs.forEach(f => {
      const db = new sqlite3.Database(dir + "/" + f);
      db.run("PRAGMA wal_checkpoint(TRUNCATE);", () => db.close(() => { if (--pending === 0) process.exit(0); }));
    });
  '
  if ls "$DATA_DIR"/household_*.db >/dev/null 2>&1; then
    tar -czf "$BACKUP_DIR/household_dbs_${TS}.tar.gz" -C "$DATA_DIR" $(cd "$DATA_DIR" && echo household_*.db)
    echo "  ✅ sqlite    -> household_dbs_${TS}.tar.gz ($(du -h "$BACKUP_DIR/household_dbs_${TS}.tar.gz" | cut -f1))"
  else
    echo "  ⚠️  no household_*.db files found in $DATA_DIR — skipped SQLite"
  fi
else
  echo "  ⚠️  app container '$APP_CONTAINER' not running — skipped SQLite"
fi

# 3. Retention (this script's outputs only) -----------------------------------
find "$BACKUP_DIR" -name 'hearthstone_*.sql.gz'   -mtime +"$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -name 'household_dbs_*.tar.gz' -mtime +"$RETENTION_DAYS" -delete
echo "  🧹 pruned backups older than ${RETENTION_DAYS}d"
echo "[$(date)] 🏁 done"