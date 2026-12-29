#!/bin/bash
# --- Orphaned SQLite WAL/SHM cleanup ---
# When a household is deleted, its household_<id>.db is removed but the
# companion -wal / -shm files are left behind. They are never read again (SQLite
# needs the .db to use them) and have accumulated to ~750 pairs / ~1.2G.
#
# This script deletes ONLY -wal / -shm files whose matching .db no longer
# exists — live households are untouched. Run manually after review; it is a
# bulk deletion, so it is intentionally NOT scheduled.
#
#   ./clean_orphaned_wal.sh          # dry-run: list what would be removed
#   ./clean_orphaned_wal.sh --force  # actually delete
set -euo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

DATA_DIR="/home/matt/household-project-recovered/server/data"
FORCE="${1:-}"

cd "$DATA_DIR"
removed=0
bytes=0
for f in *.db-wal *.db-shm; do
  [ -e "$f" ] || continue
  base="${f%.db-wal}"
  base="${base%.db-shm}"
  db="${base}.db"
  if [ ! -e "$db" ]; then
    size=$(stat -c%s "$f" 2>/dev/null || echo 0)
    bytes=$((bytes + size))
    removed=$((removed + 1))
    if [ "$FORCE" = "--force" ]; then
      rm -f "$f"
    else
      echo "would remove: $f ($size bytes)"
    fi
  fi
done

if [ "$FORCE" = "--force" ]; then
  echo "🧹 Removed $removed orphaned WAL/SHM files, reclaimed ~$((bytes / 1024 / 1024))M"
else
  echo "Dry-run: $removed orphaned file(s), ~$((bytes / 1024 / 1024))M reclaimable. Re-run with --force to delete."
fi