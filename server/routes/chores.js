const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { auditLog } = require('../services/audit');
const { dbAll, dbGet, dbRun } = require('../db');
const { NotFoundError, AppError, ConflictError } = require('@hearth/shared');
const response = require('../utils/response');

/**
 * SECURITY: Whitelist of editable columns for chores table
 * Prevents SQL injection via body key interpolation
 */
const EDITABLE = [
  'name',
  'description',
  'assigned_member_id',
  'frequency',
  'value',
  'next_due_date',
  'emoji',
  'rotate_assignee',
];

/**
 * GET /api/households/:id/chores
 */
router.get(
  '/',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      req.ctx.logger.info({ msg: 'Fetching chores', hhId: req.hhId });
      const rows = await dbAll(
        req.tenantDb,
        'SELECT * FROM chores WHERE household_id = ? AND deleted_at IS NULL',
        [req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/households/:id/chores/stats
 * Item 108: Enhanced stats for gamification UI.
 */
router.get(
  '/stats',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const stats = await dbAll(
        req.tenantDb,
        `SELECT m.id, m.name, m.emoji, 
              COUNT(cc.id) as tasks_completed, 
              SUM(COALESCE(cc.value_earned, 0)) as total_earned
       FROM members m
       LEFT JOIN chore_completions cc ON m.id = cc.member_id AND cc.household_id = ?
       WHERE m.household_id = ? AND m.deleted_at IS NULL
       GROUP BY m.id`,
        [req.hhId, req.hhId]
      );
      response.success(res, stats || []);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/households/:id/chores/stats/streaks
 * Item 17: Per-member chore streaks (consecutive days with at least one
 * completion). current_streak only counts when the most recent completion is
 * today or yesterday; otherwise the streak is broken and current_streak is 0.
 */
router.get(
  '/stats/streaks',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const rows = await dbAll(
        req.tenantDb,
        `SELECT DISTINCT member_id, date(completed_at) AS d
         FROM chore_completions
         WHERE household_id = ? AND member_id IS NOT NULL
         ORDER BY member_id, d DESC`,
        [req.hhId]
      );

      // Group distinct dates per member (already sorted DESC).
      const byMember = new Map();
      for (const row of rows) {
        if (!byMember.has(row.member_id)) byMember.set(row.member_id, []);
        byMember.get(row.member_id).push(row.d);
      }

      const today = new Date();
      const todayStr = today.toISOString().slice(0, 10);
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      const yesterdayStr = yesterday.toISOString().slice(0, 10);

      const dayMs = 24 * 60 * 60 * 1000;
      const result = [];
      for (const [memberId, dates] of byMember) {
        // dates are DESC; compute longest run of consecutive calendar days.
        let longest = 1;
        let run = 1;
        for (let i = 1; i < dates.length; i++) {
          const prev = new Date(`${dates[i - 1]}T00:00:00Z`).getTime();
          const cur = new Date(`${dates[i]}T00:00:00Z`).getTime();
          if (prev - cur === dayMs) {
            run += 1;
            if (run > longest) longest = run;
          } else {
            run = 1;
          }
        }

        // Current streak: only if the most recent completion is today/yesterday.
        let current = 0;
        const mostRecent = dates[0];
        if (mostRecent === todayStr || mostRecent === yesterdayStr) {
          current = 1;
          for (let i = 1; i < dates.length; i++) {
            const prev = new Date(`${dates[i - 1]}T00:00:00Z`).getTime();
            const cur = new Date(`${dates[i]}T00:00:00Z`).getTime();
            if (prev - cur === dayMs) current += 1;
            else break;
          }
        }

        result.push({
          member_id: memberId,
          current_streak: current,
          longest_streak: longest,
          last_completion: mostRecent,
        });
      }

      response.success(res, result);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/households/:id/chores
 */
router.post(
  '/',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      if (req.isDryRun) {
        return response.success(res, { message: 'Dry run successful', data: req.body });
      }

      const {
        name,
        description,
        assigned_member_id,
        frequency,
        value,
        next_due_date,
        emoji,
        rotate_assignee,
      } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        `INSERT INTO chores (household_id, name, description, assigned_member_id, frequency, value, next_due_date, emoji, rotate_assignee, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          req.hhId,
          name,
          description,
          assigned_member_id,
          frequency,
          value,
          next_due_date,
          emoji,
          rotate_assignee ? 1 : 0,
        ]
      );

      await auditLog(req.hhId, req.user.id, 'CHORE_CREATE', 'chore', newId, { name }, req);
      response.success(
        res,
        {
          id: newId,
          version: 1,
          name,
          description,
          assigned_member_id,
          frequency,
          value,
          next_due_date,
          emoji,
          rotate_assignee: rotate_assignee ? 1 : 0,
        },
        null,
        201
      );
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/households/:id/chores/:itemId
 */
router.put(
  '/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      if (req.isDryRun) {
        return response.success(res, { message: 'Dry run successful', updates: req.body });
      }

      // SECURITY: Filter body keys against whitelist to prevent SQL injection
      const updates = {};
      for (const key of EDITABLE) {
        if (req.body[key] !== undefined) {
          updates[key] = req.body[key];
        }
      }

      const clientVersion = req.headers['x-version'] ? parseInt(req.headers['x-version']) : null;

      const keys = Object.keys(updates);
      if (keys.length === 0) throw new AppError('Nothing to update', 400);

      const fields = keys.map((k) => `${k} = ?`);
      let sql = `UPDATE chores SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND deleted_at IS NULL`;
      const queryParams = [...Object.values(updates), req.params.itemId, req.hhId];

      if (clientVersion !== null) {
        sql += ` AND version = ?`;
        queryParams.push(clientVersion);
      }

      const result = await dbRun(req.tenantDb, sql, queryParams);

      if (result.changes === 0) {
        const check = await dbGet(
          req.tenantDb,
          'SELECT id FROM chores WHERE id = ? AND household_id = ?',
          [req.params.itemId, req.hhId]
        );
        if (!check) throw new NotFoundError('Chore not found');
        throw new ConflictError('The record has been modified by another user.');
      }

      await auditLog(
        req.hhId,
        req.user.id,
        'CHORE_UPDATE',
        'chore',
        parseInt(req.params.itemId),
        { updates: keys },
        req
      );
      response.success(res, { message: 'Chore updated' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/households/:id/chores/:itemId
 */
router.delete(
  '/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const result = await dbRun(
        req.tenantDb,
        'UPDATE chores SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?',
        [req.params.itemId, req.hhId]
      );

      if (result.changes === 0) throw new NotFoundError('Chore not found');

      await auditLog(
        req.hhId,
        req.user.id,
        'CHORE_DELETE',
        'chore',
        parseInt(req.params.itemId),
        null,
        req
      );
      response.success(res, { message: 'Chore deleted (soft)' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Recurring chores reschedule on completion. Advancing next_due_date by the
 * chore's frequency keeps it from staying stuck on a past due date (which made
 * the UI show it as overdue forever and kept it out of the "due today" list).
 * one_off chores (and chores without a frequency) are not rescheduled.
 */
const FREQUENCY_INTERVAL_DAYS = { daily: 1, weekly: 7 };

const addUtcDays = (dateStr, days) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// One calendar month out, clamped to the last day of the target month
// (Jan 31 -> Feb 28, not an overflow into March).
const addUtcMonth = (dateStr) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
};

/**
 * POST /api/households/:id/chores/:itemId/complete
 */
router.post(
  '/:itemId/complete',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const chore = await dbGet(
        req.tenantDb,
        'SELECT * FROM chores WHERE id = ? AND household_id = ?',
        [req.params.itemId, req.hhId]
      );
      if (!chore) throw new NotFoundError('Chore not found');

      // chore_completions.member_id references members(id) (the tenant member),
      // and GET /chores/stats joins members.id = member_id. The acting user's
      // global id is a different id space with no user->member mapping, so credit
      // the completion to the member the chore is assigned to (null if unassigned).
      const { id: completionId } = await dbRun(
        req.tenantDb,
        'INSERT INTO chore_completions (household_id, chore_id, member_id, completed_at, value_earned) VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)',
        [req.hhId, req.params.itemId, chore.assigned_member_id ?? null, chore.value || 0]
      );

      // Reschedule recurring chores: advance next_due_date one interval out,
      // catching up past-due cycles so the chore lands on today or later.
      let nextDueDate = chore.next_due_date;
      const validDueDate = /^\d{4}-\d{2}-\d{2}$/.test(chore.next_due_date || '');
      if (validDueDate && FREQUENCY_INTERVAL_DAYS[chore.frequency]) {
        const today = new Date().toISOString().slice(0, 10);
        const interval = FREQUENCY_INTERVAL_DAYS[chore.frequency];
        while (nextDueDate < today) {
          nextDueDate = addUtcDays(nextDueDate, interval);
        }
      } else if (validDueDate && chore.frequency === 'monthly') {
        nextDueDate = addUtcMonth(chore.next_due_date);
        const today = new Date().toISOString().slice(0, 10);
        while (nextDueDate < today) {
          nextDueDate = addUtcMonth(nextDueDate);
        }
      }
      if (nextDueDate !== chore.next_due_date) {
        await dbRun(
          req.tenantDb,
          'UPDATE chores SET next_due_date = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ?',
          [nextDueDate, req.params.itemId, req.hhId]
        );
      }

      // Item 19: rotate the assignee among household members on completion so
      // recurring chores spread fairly instead of always landing on one person.
      // Completion credit above is already booked to the pre-rotation assignee.
      let rotatedTo = null;
      if (chore.rotate_assignee) {
        const members = await dbAll(
          req.tenantDb,
          `SELECT id FROM members
           WHERE household_id = ? AND deleted_at IS NULL
             AND (type IS NULL OR type != 'pet')
           ORDER BY id`,
          [req.hhId]
        );
        if (members.length > 1) {
          const idx = members.findIndex((m) => m.id === chore.assigned_member_id);
          const nextMember = members[(idx + 1) % members.length];
          if (nextMember && nextMember.id !== chore.assigned_member_id) {
            await dbRun(
              req.tenantDb,
              'UPDATE chores SET assigned_member_id = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ?',
              [nextMember.id, req.params.itemId, req.hhId]
            );
            rotatedTo = nextMember.id;
          }
        }
      }

      const { dispatchWebhook } = require('../services/webhook_dispatcher');
      await dispatchWebhook(req.hhId, 'chore.completed', {
        chore_id: chore.id,
        name: chore.name,
        member_id: chore.assigned_member_id ?? null,
        value: chore.value || 0,
        rotated_to: rotatedTo,
      });

      await auditLog(
        req.hhId,
        req.user.id,
        'CHORE_COMPLETE',
        'chore',
        parseInt(req.params.itemId),
        { completionId, next_due_date: nextDueDate, rotated_to: rotatedTo },
        req
      );
      response.success(res, {
        message: 'Chore completed',
        completionId,
        next_due_date: nextDueDate,
        rotated_to: rotatedTo,
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
