// global-setup.js for Jest Testcontainers (Item 138)
const { PostgreSqlContainer } = require('@testcontainers/postgresql');
const { execSync } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

// Isolated tenant-DB directory for tests, cleaned fresh on every run.
// Without this, tests reuse stale/corrupt household_*.db files left in server/data
// by previous (interrupted) runs — causing SQLITE_NOTADB and cross-test data
// leakage — and pollute the dev/production data directory. Set here (main process)
// so it propagates to workers; tests/setup.js re-asserts it as a fallback.
const TEST_DATA_DIR =
  process.env.TENANT_DATA_DIR || path.join(os.tmpdir(), 'hearth-test-tenant-data');
process.env.TENANT_DATA_DIR = TEST_DATA_DIR;
fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(TEST_DATA_DIR, { recursive: true });

module.exports = async () => {
  // If we're running inside the CI pipeline which already provisions a postgres service,
  // skip starting a Testcontainer to avoid nested docker issues.
  if (process.env.GITHUB_ACTIONS) {
    console.log('Skipping Testcontainers in CI (using GitHub service container)');
    return;
  }

  // If a DB is explicitly provided, we assume it's pre-configured
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.includes('127.0.0.1')) {
    console.log('Using explicitly provided local Database URL');
    return;
  }

  console.log('Starting PostgreSQL Testcontainer...');
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('hearthstone_test')
    .withUsername('hearth_user')
    .withPassword('hearth_password')
    .start();

  const uri = container.getConnectionUri();

  process.env.DATABASE_URL = uri;
  global.__PG_CONTAINER__ = container;

  // Run Drizzle Schema Push against the ephemeral container
  console.log(`Pushing schema to test DB: ${uri}`);
  execSync('npm run db:push', {
    env: { ...process.env, DATABASE_URL: uri },
    stdio: 'inherit',
  });
};
