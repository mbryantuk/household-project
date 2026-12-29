const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { auditLog } = require('../services/audit');
const { parseScheduleItems } = require('../services/shopping_scheduler');
const response = require('../utils/response');

/**
 * GET /api/households/:id/shopping-list/schedules
 * Returns each schedule enriched with the completion state of its current cycle
 * (the cycle keyed by next_run_date in shopping_cycle_progress).
 */
router.get('/', authenticateToken, requireHouseholdRole('viewer'), useTenantDb, (req, res) => {
  req.tenantDb.all(
    `SELECT s.*, COALESCE(p.is_completed, 0) AS is_completed, p.actual_cost AS cycle_actual_cost
     FROM shopping_schedules s
     LEFT JOIN shopping_cycle_progress p
       ON p.household_id = s.household_id
      AND p.schedule_id = s.id
      AND p.cycle_date = s.next_run_date
     WHERE s.household_id = ?`,
    [req.hhId],
    (err, rows) => {
      if (err) return response.error(res, err.message);
      // items is stored as a JSON string; parse it into an array so consumers
      // get the same shape POST/PUT return. ShoppingSchedules.jsx calls
      // s.items.reduce(...) in its render path, so a raw string crashed the
      // whole component. Tolerant of malformed/legacy rows (→ []).
      const parsed = (rows || []).map((r) => ({ ...r, items: parseScheduleItems(r.items) }));
      response.success(res, parsed);
    }
  );
});

/**
 * POST /api/households/:id/shopping-list/schedules
 */
router.post('/', authenticateToken, requireHouseholdRole('member'), useTenantDb, (req, res) => {
  const { name, items, frequency, day_of_week, day_of_month } = req.body;
  // items must be an array (or omitted/null). A truthy non-array would be stored
  // as valid-but-non-array JSON, and the nightly scheduler's
  // JSON.parse(schedule.items).forEach(...) would throw inside an un-awaited
  // async callback → unhandled rejection → process crash. Reject at the edge.
  if (items !== undefined && items !== null && !Array.isArray(items)) {
    return response.error(res, 'items must be an array', null, 400);
  }
  req.tenantDb.run(
    'INSERT INTO shopping_schedules (household_id, name, items, frequency, day_of_week, day_of_month) VALUES (?, ?, ?, ?, ?, ?)',
    [req.hhId, name, JSON.stringify(items || []), frequency, day_of_week, day_of_month],
    async function (err) {
      if (err) return response.error(res, err.message);
      const newId = this.lastID;
      await auditLog(
        req.hhId,
        req.user.id,
        'SHOPPING_SCHEDULE_CREATE',
        'shopping_schedule',
        newId,
        { name },
        req
      );
      response.success(
        res,
        { id: newId, name, items: items || [], frequency, day_of_week, day_of_month },
        null,
        201
      );
    }
  );
});

/**
 * PUT /api/households/:id/shopping-list/schedules/:scheduleId
 * Edits an existing schedule (name / items / frequency / day_of_week / day_of_month).
 */
router.put(
  '/:scheduleId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  (req, res) => {
    const { scheduleId } = req.params;
    const { name, items, frequency, day_of_week, day_of_month } = req.body;

    // Same items-must-be-an-array guard as POST (see comment there).
    if (items !== undefined && items !== null && !Array.isArray(items)) {
      return response.error(res, 'items must be an array', null, 400);
    }

    req.tenantDb.get(
      'SELECT id FROM shopping_schedules WHERE id = ? AND household_id = ?',
      [scheduleId, req.hhId],
      (err, schedule) => {
        if (err) return response.error(res, err.message);
        if (!schedule) return response.error(res, 'Schedule not found', null, 404);

        req.tenantDb.run(
          `UPDATE shopping_schedules
         SET name = ?, items = ?, frequency = ?, day_of_week = ?, day_of_month = ?
         WHERE id = ? AND household_id = ?`,
          [
            name,
            JSON.stringify(items || []),
            frequency,
            day_of_week,
            day_of_month,
            scheduleId,
            req.hhId,
          ],
          async function (runErr) {
            if (runErr) return response.error(res, runErr.message);
            if (this.changes === 0) return response.error(res, 'Schedule not found', null, 404);
            await auditLog(
              req.hhId,
              req.user.id,
              'SHOPPING_SCHEDULE_UPDATE',
              'shopping_schedule',
              scheduleId,
              { name },
              req
            );
            response.success(res, {
              id: parseInt(scheduleId, 10),
              name,
              items: items || [],
              frequency,
              day_of_week,
              day_of_month,
            });
          }
        );
      }
    );
  }
);

/**
 * DELETE /api/households/:id/shopping-list/schedules/:scheduleId
 * Removes the schedule and its per-cycle progress history.
 */
router.delete(
  '/:scheduleId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  (req, res) => {
    const { scheduleId } = req.params;

    req.tenantDb.get(
      'SELECT id FROM shopping_schedules WHERE id = ? AND household_id = ?',
      [scheduleId, req.hhId],
      (err, schedule) => {
        if (err) return response.error(res, err.message);
        if (!schedule) return response.error(res, 'Schedule not found', null, 404);

        req.tenantDb.run(
          'DELETE FROM shopping_cycle_progress WHERE household_id = ? AND schedule_id = ?',
          [req.hhId, scheduleId],
          (progErr) => {
            if (progErr) return response.error(res, progErr.message);
            req.tenantDb.run(
              'DELETE FROM shopping_schedules WHERE id = ? AND household_id = ?',
              [scheduleId, req.hhId],
              async function (runErr) {
                if (runErr) return response.error(res, runErr.message);
                if (this.changes === 0) return response.error(res, 'Schedule not found', null, 404);
                await auditLog(
                  req.hhId,
                  req.user.id,
                  'SHOPPING_SCHEDULE_DELETE',
                  'shopping_schedule',
                  scheduleId,
                  {},
                  req
                );
                response.success(res, { message: 'Schedule deleted' });
              }
            );
          }
        );
      }
    );
  }
);

/**
 * POST /api/households/:id/shopping-list/schedules/:scheduleId/toggle-complete
 * Item 118: Marks a cycle as completed and logs the actual cost.
 * Completion state lives in shopping_cycle_progress (keyed by cycle_date),
 * NOT on the schedule row itself.
 */
router.post(
  '/:scheduleId/toggle-complete',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  (req, res) => {
    const { scheduleId } = req.params;
    const { cycle_date, is_completed, actual_cost } = req.body;

    req.tenantDb.get(
      'SELECT id FROM shopping_schedules WHERE id = ? AND household_id = ?',
      [scheduleId, req.hhId],
      (err, schedule) => {
        if (err) return response.error(res, err.message);
        if (!schedule) return response.error(res, 'Schedule not found', null, 404);

        req.tenantDb.run(
          `INSERT INTO shopping_cycle_progress
           (household_id, schedule_id, cycle_date, is_completed, actual_cost, completed_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(household_id, schedule_id, cycle_date) DO UPDATE SET
           is_completed = excluded.is_completed,
           actual_cost = excluded.actual_cost,
           completed_at = CURRENT_TIMESTAMP`,
          [req.hhId, scheduleId, cycle_date, is_completed ? 1 : 0, actual_cost || 0],
          async function (runErr) {
            if (runErr) return response.error(res, runErr.message);
            await auditLog(
              req.hhId,
              req.user.id,
              'SHOPPING_SCHEDULE_TOGGLE',
              'shopping_schedule',
              scheduleId,
              { cycle_date, is_completed, actual_cost },
              req
            );
            response.success(res, { success: true, is_completed });
          }
        );
      }
    );
  }
);

module.exports = router;
