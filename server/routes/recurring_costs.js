const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { auditLog } = require('../services/audit');
const { dbAll, dbGet, dbRun } = require('../db');
const { autoEncrypt, decryptData } = require('../middleware/encryption');
const { NotFoundError, AppError } = require('@hearth/shared');
const response = require('../utils/response');

/**
 * SECURITY: Whitelist of editable columns for recurring_costs table
 * Prevents SQL injection via body key interpolation
 */
const EDITABLE = [
  'object_type',
  'object_id',
  'category_id',
  'name',
  'amount',
  'frequency',
  'start_date',
  'day_of_month',
  'month_of_year',
  'day_of_week',
  'adjust_for_working_day',
  'emoji',
  'notes',
  'metadata',
  'is_active',
  'bank_account_id',
  'financial_profile_id',
];

/**
 * GET /api/households/:id/finance/recurring-costs
 * Optional ?financial_profile_id= narrows to one financial profile, matching
 * the generic finance table routes (handleGetList). ChargesView passes the
 * selected profile's id; ignoring it made the profile selector a no-op.
 */
router.get(
  '/',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      let sql = 'SELECT * FROM recurring_costs WHERE household_id = ? AND deleted_at IS NULL';
      const params = [req.hhId];
      if (req.query.financial_profile_id) {
        sql += ' AND financial_profile_id = ?';
        params.push(req.query.financial_profile_id);
      }
      const rows = await dbAll(req.tenantDb, sql, params);
      // decryptData returns metadata as a JSON string (encryption.js:111 re-stringifies
      // after decrypting nested sensitive keys), but RecurringChargesWidget.jsx:193
      // expects an object (charge.metadata || {}). MetadataFormFields spreads it,
      // corrupting the data into char-keyed objects. Parse metadata to an object here.
      const parsed = (rows || []).map((r) => {
        const decrypted = decryptData('recurring_costs', r);
        if (typeof decrypted.metadata === 'string') {
          try {
            decrypted.metadata = JSON.parse(decrypted.metadata);
          } catch {
            // Malformed JSON → empty object (defensive)
            decrypted.metadata = {};
          }
        }
        return decrypted;
      });
      response.success(res, parsed);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/households/:id/finance/recurring-costs/:itemId
 */
router.get(
  '/:itemId',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const row = await dbGet(
        req.tenantDb,
        'SELECT * FROM recurring_costs WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.itemId, req.hhId]
      );
      if (!row) throw new NotFoundError('Recurring cost not found');
      // Same metadata parsing as the list route (see comment there).
      const decrypted = decryptData('recurring_costs', row);
      if (typeof decrypted.metadata === 'string') {
        try {
          decrypted.metadata = JSON.parse(decrypted.metadata);
        } catch {
          decrypted.metadata = {};
        }
      }
      response.success(res, decrypted);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/households/:id/finance/recurring-costs
 */
router.post(
  '/',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  autoEncrypt('recurring_costs'),
  async (req, res, next) => {
    try {
      if (req.isDryRun) {
        return response.success(res, { message: 'Dry run successful', data: req.body });
      }

      const {
        name,
        amount,
        category_id,
        frequency,
        start_date,
        day_of_month,
        month_of_year,
        day_of_week,
        adjust_for_working_day,
        emoji,
        notes,
        object_type,
        object_id,
        bank_account_id,
        financial_profile_id,
        metadata,
      } = req.body;

      // autoEncrypt() has already serialized + encrypted metadata into a JSON
      // string; only stringify here when it is still a raw object (e.g. dry-run
      // or a field autoEncrypt skipped). Re-stringifying a string would
      // double-encode and break the decrypt-on-read path.
      const metadataJson = typeof metadata === 'string' ? metadata : JSON.stringify(metadata || {});

      const { id: newId } = await dbRun(
        req.tenantDb,
        `INSERT INTO recurring_costs (household_id, name, amount, category_id, frequency, start_date, day_of_month, month_of_year, day_of_week, adjust_for_working_day, emoji, notes, object_type, object_id, bank_account_id, financial_profile_id, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.hhId,
          name,
          amount,
          category_id,
          frequency,
          start_date,
          day_of_month,
          month_of_year,
          day_of_week,
          adjust_for_working_day ?? 1,
          emoji,
          notes,
          object_type,
          object_id,
          bank_account_id,
          financial_profile_id,
          metadataJson,
        ]
      );

      await auditLog(
        req.hhId,
        req.user.id,
        'RECURRING_COST_CREATE',
        'recurring_cost',
        newId,
        { name },
        req
      );
      // Only return the fields that were actually inserted, not the entire request body
      response.success(
        res,
        {
          id: newId,
          name,
          amount,
          category_id,
          frequency,
          start_date,
          day_of_month,
          month_of_year,
          day_of_week,
          adjust_for_working_day: adjust_for_working_day ?? 1,
          emoji,
          notes,
          object_type,
          object_id,
          bank_account_id,
          financial_profile_id,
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
 * PUT /api/households/:id/finance/recurring-costs/:itemId
 */
router.put(
  '/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  autoEncrypt('recurring_costs'),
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

      // autoEncrypt() serializes metadata to a JSON string; guard against a raw
      // object reaching the SQL binder (which would store "[object Object]").
      if (updates.metadata && typeof updates.metadata !== 'string') {
        updates.metadata = JSON.stringify(updates.metadata);
      }

      const fields = Object.keys(updates).map((k) => `${k} = ?`);
      if (fields.length === 0) throw new AppError('Nothing to update', 400);

      let sql = `UPDATE recurring_costs SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND deleted_at IS NULL`;
      const queryParams = [...Object.values(updates), req.params.itemId, req.hhId];

      // Optimistic locking: if client sends x-version, check it matches
      const clientVersion = req.headers['x-version']
        ? parseInt(req.headers['x-version'], 10)
        : null;
      if (clientVersion !== null && !isNaN(clientVersion)) {
        sql += ` AND version = ?`;
        queryParams.push(clientVersion);
      }

      const result = await dbRun(req.tenantDb, sql, queryParams);
      if (result.changes === 0) {
        const existing = await dbGet(
          req.tenantDb,
          'SELECT version FROM recurring_costs WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
          [req.params.itemId, req.hhId]
        );
        if (!existing) throw new NotFoundError('Recurring cost not found');
        if (clientVersion !== null && existing.version !== clientVersion) {
          throw new AppError('Version conflict: resource was modified by another user', 409);
        }
        throw new NotFoundError('Recurring cost not found');
      }

      await auditLog(
        req.hhId,
        req.user.id,
        'RECURRING_COST_UPDATE',
        'recurring_cost',
        parseInt(req.params.itemId),
        { updates: Object.keys(updates) },
        req
      );
      response.success(res, { message: 'Updated' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/households/:id/finance/recurring-costs/:itemId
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
        'UPDATE recurring_costs SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?',
        [req.params.itemId, req.hhId]
      );

      if (result.changes === 0) throw new NotFoundError('Recurring cost not found');

      await auditLog(
        req.hhId,
        req.user.id,
        'RECURRING_COST_DELETE',
        'recurring_cost',
        parseInt(req.params.itemId),
        null,
        req
      );
      response.success(res, { message: 'Deleted (soft)' });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
