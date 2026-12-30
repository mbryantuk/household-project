const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { auditLog } = require('../services/audit');
const { cacheMiddleware, invalidateHouseholdCache } = require('../services/cache');
const { dbAll, dbGet, dbRun } = require('../db');
const { NotFoundError, AppError } = require('@hearth/shared');
const response = require('../utils/response');

/**
 * SECURITY: Whitelist of editable columns for transactions table
 * Prevents SQL injection via body key interpolation
 */
const EDITABLE = [
  'account_id',
  'date',
  'description',
  'amount',
  'category',
  'tags',
  'is_reconciled',
  'notes',
];

/**
 * Validate the `amount` and `date` fields of a transaction payload (full or
 * partial). The transactions table has no CHECK/NOT NULL constraints, so
 * without this SQLite would happily store NaN amounts and unparseable dates
 * that later break balance math and date sorting. Shared by CREATE, batch
 * PATCH, and PUT so every write path rejects the same bad input.
 */
const validateAmountAndDate = (obj) => {
  const { amount, date } = obj || {};
  if (amount !== undefined && amount !== null) {
    const numAmount = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (!Number.isFinite(numAmount)) {
      throw new AppError('Invalid transaction amount', 400);
    }
  }
  if (date !== undefined && date !== null && isNaN(new Date(date).getTime())) {
    throw new AppError('Invalid transaction date', 400);
  }
};

/**
 * TRANSACTION LEDGER ROUTER
 * Item 231: Inline Batch Editing support
 */

// GET /api/households/:id/transactions
router.get(
  '/',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(300),
  async (req, res, next) => {
    try {
      const rows = await dbAll(
        req.tenantDb,
        'SELECT * FROM transactions WHERE household_id = ? AND deleted_at IS NULL ORDER BY date DESC',
        [req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/households/:id/transactions (Single or Batch)
router.post(
  '/',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const items = Array.isArray(req.body) ? req.body : [req.body];
      if (!Array.isArray(items) || items.length === 0) {
        throw new AppError('No transactions provided', 400);
      }

      // Validate every item BEFORE inserting anything, so a bad batch fails
      // atomically instead of half-inserting. The table has no CHECK/NOT NULL
      // constraints, so without this SQLite would happily store NaN amounts and
      // unparseable dates that later break balance math and date sorting.
      for (const item of items) {
        if (!item || typeof item !== 'object') {
          throw new AppError('Invalid transaction item', 400);
        }
        validateAmountAndDate(item);
      }

      const results = [];

      for (const item of items) {
        const { account_id, date, description, amount, category, tags, notes } = item;
        // Convert tags array to comma-separated string if needed
        const tagsStr = Array.isArray(tags) ? tags.join(',') : tags;
        const { id: newId } = await dbRun(
          req.tenantDb,
          'INSERT INTO transactions (household_id, account_id, date, description, amount, category, tags, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [req.hhId, account_id, date, description, amount, category, tagsStr, notes]
        );
        results.push({
          id: newId,
          account_id,
          date,
          description,
          amount,
          category,
          tags: tagsStr,
          notes,
        });
      }

      await auditLog(
        req.hhId,
        req.user.id,
        'TRANSACTION_CREATE',
        'transactions',
        null,
        { count: items.length },
        req
      );
      await invalidateHouseholdCache(req.hhId);
      response.success(res, Array.isArray(req.body) ? results : results[0], null, 201);
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/households/:id/transactions/batch (Batch Update)
router.patch(
  '/batch',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { ids, updates } = req.body;
      if (!ids || !Array.isArray(ids) || !updates)
        throw new AppError('Invalid batch update payload', 400);

      // SECURITY: Filter update keys against whitelist to prevent SQL injection
      const safeUpdates = {};
      for (const key of EDITABLE) {
        if (updates[key] !== undefined) {
          safeUpdates[key] = updates[key];
        }
      }
      // Convert tags array to comma-separated string if needed
      if (Array.isArray(safeUpdates.tags)) {
        safeUpdates.tags = safeUpdates.tags.join(',');
      }
      // Reject NaN amounts / unparseable dates before they hit the ledger
      // (the table has no constraints — see validateAmountAndDate).
      validateAmountAndDate(safeUpdates);
      const fields = Object.keys(safeUpdates).map((k) => `${k} = ?`);
      if (fields.length === 0) throw new AppError('Nothing to update', 400);
      const values = Object.values(safeUpdates);

      const sql = `UPDATE transactions SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE household_id = ? AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`;

      await dbRun(req.tenantDb, sql, [...values, req.hhId, ...ids]);

      await auditLog(
        req.hhId,
        req.user.id,
        'TRANSACTION_BATCH_UPDATE',
        'transactions',
        null,
        { ids, updates: Object.keys(updates) },
        req
      );
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Batch update successful' });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/households/:id/transactions/:id
router.put(
  '/:id',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      // SECURITY: Filter body keys against whitelist to prevent SQL injection
      const updates = {};
      for (const key of EDITABLE) {
        if (req.body[key] !== undefined) {
          updates[key] = req.body[key];
        }
      }

      // Convert tags array to comma-separated string if needed
      if (Array.isArray(updates.tags)) {
        updates.tags = updates.tags.join(',');
      }
      // Reject NaN amounts / unparseable dates before they hit the ledger
      // (the table has no constraints — see validateAmountAndDate).
      validateAmountAndDate(updates);

      const fields = Object.keys(updates).map((k) => `${k} = ?`);
      if (fields.length === 0) throw new AppError('Nothing to update', 400);

      let sql = `UPDATE transactions SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND deleted_at IS NULL`;
      const queryParams = [...Object.values(updates), req.params.id, req.hhId];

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
          'SELECT version FROM transactions WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
          [req.params.id, req.hhId]
        );
        if (!existing) throw new NotFoundError('Transaction not found');
        if (clientVersion !== null && existing.version !== clientVersion) {
          throw new AppError('Version conflict: resource was modified by another user', 409);
        }
        throw new NotFoundError('Transaction not found');
      }
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Updated' });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/households/:id/transactions/:id (soft-delete)
// Sets deleted_at so the row leaves the ledger list but is retained for audit,
// consistent with meals/members. Scoped to the caller's household.
router.delete(
  '/:id',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const result = await dbRun(
        req.tenantDb,
        'UPDATE transactions SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.id, req.hhId]
      );

      if (result.changes === 0) throw new NotFoundError('Transaction not found');

      await auditLog(
        req.hhId,
        req.user.id,
        'TRANSACTION_DELETE',
        'transactions',
        req.params.id,
        null,
        req
      );
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Transaction deleted' });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
