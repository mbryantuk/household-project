const cron = require('node-cron');
const { format, startOfWeek } = require('date-fns');
const { getHouseholdDb, ensureHouseholdSchema } = require('../db');
const { db: pgDb } = require('../db/index');
const { households: householdsTable } = require('../db/schema');
const { isNull } = require('drizzle-orm');
const { generateUuidV7 } = require('../utils/id');

/**
 * Parse a schedule's stored `items` JSON. NEVER throws and ALWAYS returns an
 * array. Rows written before the API-side array validation (or via direct DB
 * access) may hold malformed or non-array JSON; processSchedules runs this
 * inside an un-awaited async callback, so a throw there becomes an unhandled
 * rejection that crashes the whole process.
 */
function parseScheduleItems(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return [];
  }
  return Array.isArray(parsed) ? parsed : [];
}

/**
 * Background Service to process recurring shopping list schedules
 */
async function processSchedules() {
  console.log('🛒 [SCHEDULER] Checking for shopping list tasks...');

  // 1. Get all households (Postgres — migrated from legacy SQLite globalDb)
  let households;
  try {
    households = await pgDb
      .select({ id: householdsTable.id })
      .from(householdsTable)
      .where(isNull(householdsTable.deletedAt));
  } catch (err) {
    return console.error('Scheduler Error:', err);
  }

  for (const hh of households) {
    const db = getHouseholdDb(hh.id);
    if (!db) continue;

    await ensureHouseholdSchema(db, hh.id);

    const today = new Date().toISOString().split('T')[0];
    // File scheduled items into the current week (Monday). The shopping view
    // filters by week_start, so items without it are invisible to the user.
    const weekStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');

    // 2. Find schedules due today or earlier
    db.all(
      'SELECT * FROM shopping_schedules WHERE is_active = 1 AND (next_run_date IS NULL OR next_run_date <= ?)',
      [today],
      (err, schedules) => {
        if (err) return console.error(`HH#${hh.id} Schedule Error:`, err);

        // Use a for...of loop instead of forEach(async ...) so we can properly
        // handle errors. The old pattern created un-awaited async callbacks, so
        // a throw inside became an unhandled rejection that crashed the process.
        for (const schedule of schedules) {
          try {
            console.log(`🚀 [SCHEDULER] Executing schedule "${schedule.name}" for HH#${hh.id}`);

            const items = parseScheduleItems(schedule.items);

            // 3. Add items to shopping list
            db.serialize(() => {
              const stmt = db.prepare(
                'INSERT INTO shopping_items (id, household_id, name, quantity, category, estimated_cost, week_start) VALUES (?, ?, ?, ?, ?, ?, ?)'
              );
              items.forEach((item) => {
                stmt.run(
                  generateUuidV7(),
                  hh.id,
                  item.name,
                  item.quantity,
                  item.category || 'general',
                  item.estimated_cost || 0,
                  weekStart
                );
              });
              stmt.finalize();

              // 4. Calculate next run date
              const nextDate = calculateNextRun(
                schedule.frequency,
                schedule.day_of_week,
                schedule.day_of_month,
                schedule.next_run_date || today
              );
              db.run('UPDATE shopping_schedules SET next_run_date = ? WHERE id = ?', [
                nextDate,
                schedule.id,
              ]);
            });
          } catch (scheduleErr) {
            // One bad schedule shouldn't take down the whole scheduler. Log and
            // continue to the next one.
            console.error(`HH#${hh.id} Schedule "${schedule.name}" failed:`, scheduleErr);
          }
        }
      }
    );
  }
}

function calculateNextRun(frequency, dayOfWeek, dayOfMonth, currentRun) {
  // All arithmetic is done in UTC. `new Date('yyyy-MM-dd')` parses as UTC
  // midnight, so mixing in local-time getDay/setDate/setMonth would shift the
  // result by a day whenever the window crosses a DST boundary (local midnight
  // = 23:00 UTC of the previous day, and toISOString() truncates to UTC).
  const d = new Date(currentRun);
  if (frequency === 'weekly' || frequency === 'bi-weekly') {
    // Honour the user's selected day of week (0=Sun..6=Sat, matching
    // getUTCDay()). The old code just added 7/14 days and ignored dayOfWeek,
    // so a "Weekly, Monday" schedule actually fired on whatever weekday it
    // first happened to run. Advance to the next occurrence of that weekday.
    const targetDow = Number(dayOfWeek);
    let daysAhead = Number.isNaN(targetDow) ? 0 : (targetDow - d.getUTCDay() + 7) % 7;
    if (frequency === 'bi-weekly') {
      // Bi-weekly: keep roughly a two-week gap on the chosen weekday. Bump
      // forward in weekly steps until at least 8 days out, so a schedule
      // already on the target weekday lands +14 (not +7).
      while (daysAhead < 8) daysAhead += 7;
    } else if (daysAhead === 0) {
      daysAhead = 7; // already on the target weekday → next week
    }
    d.setUTCDate(d.getUTCDate() + daysAhead);
  } else if (frequency === 'monthly') {
    // Reset to the 1st BEFORE advancing the month: setUTCMonth(+1) on the 31st
    // rolls over into the month after next, which made a Jan 31 run jump to
    // Mar 15 and silently skip February. Clamp to the target month's length so
    // day 31 in a 30-day month lands on the 30th instead of rolling over.
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    const targetDay = dayOfMonth ? Number(dayOfMonth) : 1;
    const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(targetDay, daysInMonth));
  } else {
    d.setUTCDate(d.getUTCDate() + 1); // Default daily fallback
  }
  return d.toISOString().split('T')[0];
}

let schedulerTask = null;
let initialTimeout = null;

// Run every night at midnight (or during dev, more frequently)
function startShoppingScheduler() {
  schedulerTask = cron.schedule('0 0 * * *', () => {
    processSchedules();
  });

  // Immediate run on start
  initialTimeout = setTimeout(processSchedules, 5000);
}

function stopShoppingScheduler() {
  if (schedulerTask) {
    schedulerTask.stop();
    schedulerTask = null;
  }
  if (initialTimeout) {
    clearTimeout(initialTimeout);
    initialTimeout = null;
  }
}

module.exports = {
  startShoppingScheduler,
  processSchedules,
  stopShoppingScheduler,
  calculateNextRun,
  parseScheduleItems,
};
