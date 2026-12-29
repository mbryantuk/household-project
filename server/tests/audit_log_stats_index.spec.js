const { db } = require('../db/index');
const { bootstrap } = require('../bootstrap');
const { sql } = require('drizzle-orm');

/**
 * Regression coverage for the audit_log_stats materialized view.
 *
 * The bug: bootstrap() creates the view but never indexes it, while the
 * nightly REFRESH_MATERIALIZED_VIEWS job (services/queue.js) runs
 * `REFRESH MATERIALIZED VIEW CONCURRENTLY`, which Postgres rejects without
 * a unique index ("cannot refresh materialized view concurrently — create a
 * unique index with no WHERE clause"). Every nightly run failed (67 failed
 * jobs accumulated in the live queue) and the view was never refreshed.
 *
 * The fix: bootstrap() must also create a unique index on the view's
 * GROUP BY columns (household_id, action). CREATE UNIQUE INDEX IF NOT
 * EXISTS is idempotent, so it repairs databases where the view already
 * exists without the index.
 */
describe('🗄️ audit_log_stats unique index', () => {
  test('bootstrap creates a unique index that makes CONCURRENTLY refresh work', async () => {
    await bootstrap(db);

    const idx = await db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE tablename = 'audit_log_stats' AND indexdef LIKE '%UNIQUE%'`
    );
    expect(idx.rows.length).toBeGreaterThan(0);

    // The exact statement the nightly queue job runs — previously threw.
    await expect(
      db.execute(sql`REFRESH MATERIALIZED VIEW CONCURRENTLY audit_log_stats`)
    ).resolves.toBeDefined();
  });

  test('bootstrap is idempotent (running it twice does not error)', async () => {
    // bootstrap() returns nothing; the assertion is that neither call throws.
    await bootstrap(db);
    await bootstrap(db);
  });
});
