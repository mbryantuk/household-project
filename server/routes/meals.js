const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { decryptData } = require('../middleware/encryption');
const { auditLog } = require('../services/audit');
const { dbAll, dbGet, dbRun } = require('../db');
const { NotFoundError, AppError } = require('@hearth/shared');
const response = require('../utils/response');

/**
 * GET /api/households/:id/meals
 */
router.get(
  '/',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const rows = await dbAll(
        req.tenantDb,
        'SELECT * FROM meals WHERE household_id = ? AND deleted_at IS NULL',
        [req.hhId]
      );
      response.success(res, decryptData('meals', rows || []));
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/households/:id/meals/plan
 */
router.get(
  '/plan',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      // Join meals so the planner grid can render meal_name / mealemoji directly.
      // Optional ?start=&end= (YYYY-MM-DD) narrows to a week; the client also
      // filters client-side, so this is a best-effort server hint.
      const { start, end } = req.query;
      let sql = `SELECT mp.*, m.name AS meal_name, m.emoji AS mealemoji
                 FROM meal_plans mp
                 LEFT JOIN meals m ON m.id = mp.meal_id AND m.household_id = mp.household_id
                 WHERE mp.household_id = ? AND mp.deleted_at IS NULL`;
      const params = [req.hhId];
      if (start) {
        sql += ' AND mp.date >= ?';
        params.push(start);
      }
      if (end) {
        sql += ' AND mp.date <= ?';
        params.push(end);
      }
      sql += ' ORDER BY mp.date ASC';
      const rows = await dbAll(req.tenantDb, sql, params);
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/households/:id/meals/sync-groceries
 * Item 223: Sync shopping list from meal plan
 */
router.post(
  '/sync-groceries',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { populateGroceriesFromMeals } = require('../services/grocery_automation');
      const result = await populateGroceriesFromMeals(req.hhId);
      response.success(res, result);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/households/:id/meals/plan
 */
router.post(
  '/plan',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { date, member_id, meal_id, type, servings, notes } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        'INSERT INTO meal_plans (household_id, date, member_id, meal_id, type, servings, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [req.hhId, date, member_id, meal_id, type || 'dinner', servings || 1, notes]
      );
      response.success(
        res,
        {
          id: newId,
          date,
          member_id,
          meal_id,
          type: type || 'dinner',
          servings: servings || 1,
          notes,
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
 * POST /api/households/:id/meals/plan/copy-previous
 * Copies last week's meal plans into the target week (date + 7 days), skipping
 * any (member, date) slot that already has a plan so existing entries are
 * preserved and nothing is double-booked. Body: { targetDate: 'YYYY-MM-DD' }.
 */
router.post(
  '/plan/copy-previous',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { targetDate } = req.body;
      if (!targetDate) throw new AppError('targetDate is required', 400);

      // UTC-safe date helpers (avoid local-timezone day shifts).
      const parse = (s) => new Date(`${s}T00:00:00Z`);
      const fmt = (d) => d.toISOString().split('T')[0];
      const addDays = (d, n) => {
        const x = new Date(d);
        x.setUTCDate(x.getUTCDate() + n);
        return x;
      };

      const target = parse(targetDate);
      const prevStartStr = fmt(addDays(target, -7));
      const prevEndStr = fmt(addDays(target, -1));
      const targetEndStr = fmt(addDays(target, 6));

      const prevPlans = await dbAll(
        req.tenantDb,
        `SELECT * FROM meal_plans
         WHERE household_id = ? AND deleted_at IS NULL AND date >= ? AND date <= ?`,
        [req.hhId, prevStartStr, prevEndStr]
      );
      const existing = await dbAll(
        req.tenantDb,
        `SELECT member_id, date FROM meal_plans
         WHERE household_id = ? AND deleted_at IS NULL AND date >= ? AND date <= ?`,
        [req.hhId, targetDate, targetEndStr]
      );
      const taken = new Set(existing.map((e) => `${e.member_id}|${e.date}`));

      let copiedCount = 0;
      for (const p of prevPlans) {
        const newDateStr = fmt(addDays(parse(p.date), 7));
        const key = `${p.member_id}|${newDateStr}`;
        if (taken.has(key)) continue;
        taken.add(key);
        await dbRun(
          req.tenantDb,
          `INSERT INTO meal_plans (household_id, date, member_id, meal_id, type, servings, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [req.hhId, newDateStr, p.member_id, p.meal_id, p.type, p.servings, p.notes]
        );
        copiedCount++;
      }

      await auditLog(
        req.hhId,
        req.user.id,
        'MEAL_PLAN_COPY_PREVIOUS',
        'meal_plans',
        null,
        { targetDate, copiedCount },
        req
      );
      response.success(res, { copiedCount });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/households/:id/meals/plan/:itemId
 */
router.delete(
  '/plan/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const result = await dbRun(
        req.tenantDb,
        'UPDATE meal_plans SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?',
        [req.params.itemId, req.hhId]
      );
      if (result.changes === 0) throw new NotFoundError('Plan entry not found');
      response.success(res, { message: 'Plan entry deleted' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/households/:id/meals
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
        emoji,
        category,
        ingredients,
        recipe_url,
        prep_time,
        cook_time,
        servings,
      } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        'INSERT INTO meals (household_id, name, description, emoji, category, ingredients, recipe_url, prep_time, cook_time, servings) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          req.hhId,
          name,
          description,
          emoji,
          category,
          ingredients ?? null,
          recipe_url ?? null,
          prep_time ?? null,
          cook_time ?? null,
          servings ?? 4,
        ]
      );
      response.success(
        res,
        {
          id: newId,
          name,
          description,
          emoji,
          category,
          ingredients: ingredients ?? null,
          recipe_url: recipe_url ?? null,
          prep_time: prep_time ?? null,
          cook_time: cook_time ?? null,
          servings: servings ?? 4,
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
 * PUT /api/households/:id/meals/:itemId
 * Updates a recipe. Only fields present in the body are touched, so a partial
 * update (e.g. name/description/emoji from the recipe form) never wipes
 * columns like category or ingredients that the form does not send.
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
      const EDITABLE = [
        'name',
        'description',
        'emoji',
        'category',
        'ingredients',
        'recipe_url',
        'prep_time',
        'cook_time',
        'servings',
      ];
      const updates = {};
      for (const k of EDITABLE) {
        if (req.body[k] !== undefined) updates[k] = req.body[k];
      }
      const keys = Object.keys(updates);
      if (keys.length === 0) throw new AppError('Nothing to update', 400);

      const fields = keys.map((k) => `${k} = ?`);
      const result = await dbRun(
        req.tenantDb,
        `UPDATE meals SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND household_id = ? AND deleted_at IS NULL`,
        [...keys.map((k) => updates[k]), req.params.itemId, req.hhId]
      );
      if (result.changes === 0) throw new NotFoundError('Meal not found');

      await auditLog(
        req.hhId,
        req.user.id,
        'MEAL_UPDATE',
        'meals',
        parseInt(req.params.itemId),
        { updates: keys },
        req
      );
      response.success(res, { message: 'Updated' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/households/:id/meals/:itemId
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
        'UPDATE meals SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?',
        [req.params.itemId, req.hhId]
      );
      if (result.changes === 0) throw new NotFoundError('Meal not found');
      response.success(res, { message: 'Meal deleted (soft)' });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
router.all('*', (req, res) =>
  res.status(404).json({ error: 'meals router catch-all', method: req.method, path: req.path })
);
