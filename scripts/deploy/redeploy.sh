#!/bin/bash
# --- Hearthstone deploy (no-git) ---
# Rebuilds the hearth-app image from the current source tree and recreates the
# container, then waits for the health endpoint. Use this instead of `docker cp`
# so changes are baked into the image and survive container recreation.
#
# Why this exists: deploy.sh / deploy_verify.sh assume a git remote (git
# pull/push/commit) and a zero-downtime `--scale hearth-app=2` trick that
# conflicts with the single 4001:4001 port binding. This repo has no .git, so
# those scripts cannot run here. This is the working path.
#
# NOTE: SQLite schema migrations (server/schema.js) run lazily on first DB
# access after restart. If you changed the Postgres (drizzle) schema, run
# `docker exec hearth-app npm run db:push` after this completes.
set -euo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
cd "$(dirname "$0")/../.."

echo "🚀 Rebuilding hearth-app from source..."
docker compose build hearth-app

echo "🔄 Recreating hearth-app container (--no-deps leaves db/redis untouched)..."
docker compose up -d --no-deps hearth-app

echo "⏳ Waiting for /api/system/status..."
for i in $(seq 1 45); do
  if curl --silent --fail http://localhost:4001/api/system/status >/dev/null 2>&1; then
    echo "✅ Healthy after ~$((i * 2))s"
    echo "🧹 Pruning dangling images..."
    docker image prune -f >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 2
done
echo "❌ Not healthy after ~90s. Check: docker logs hearth-app"
exit 1