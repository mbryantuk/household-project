const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { autoEncrypt, decryptData, processDeep } = require('../middleware/encryption');
const { dbAll, dbGet, dbRun } = require('../db');
const { NotFoundError, AppError } = require('@hearth/shared');
const { cacheMiddleware, invalidateHouseholdCache } = require('../services/cache');
const response = require('../utils/response');
const path = require('path');
const fs = require('fs');
const logger = require('../utils/logger');

const recurringCostsRoutes = require('./recurring_costs');
const financeImportRoutes = require('./finance_import');
const { detectAnomalies } = require('../services/intelligence');
const { calculateDebtStrategy } = require('../services/debt_strategy');
const { suggestRecurringCosts } = require('../services/recurring_matcher');
const { getBudgetAdjustmentSuggestions } = require('../services/budget_intelligence');
const { getNetWorthProjection } = require('../services/net_worth_forecasting');

/**
 * SECURITY: Whitelist of editable columns for finance_savings_pots table
 * Prevents SQL injection via body key interpolation
 */
const POTS_EDITABLE = ['name', 'target_amount', 'current_amount', 'emoji', 'notes'];

/**
 * Item 251, 255 & 263: Finance Insights Endpoint
 * Includes Anomaly Detection, Recurring Cost Suggestions, and Budget Adjustments.
 */
router.get(
  '/insights',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const [anomalies, suggestions, budgetAdjustments] = await Promise.all([
        detectAnomalies(req.tenantDb, req.hhId),
        suggestRecurringCosts(req.tenantDb, req.hhId),
        getBudgetAdjustmentSuggestions(req.tenantDb, req.hhId),
      ]);
      response.success(res, { anomalies, suggestions, budgetAdjustments });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Item 264: Net Worth Projection Endpoint
 */
router.get(
  '/projection',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const projection = await getNetWorthProjection(
        req.tenantDb,
        req.hhId,
        req.query.financial_profile_id
      );
      response.success(res, projection);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Item 252: Debt Payoff Strategy Endpoint
 */
router.get(
  '/debt-strategy',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const strategy = await calculateDebtStrategy(
        req.tenantDb,
        req.hhId,
        req.query.financial_profile_id
      );
      response.success(res, strategy);
    } catch (err) {
      next(err);
    }
  }
);

// ==========================================
// 🏠 GENERIC CRUD HELPERS
// ==========================================

const handleGetList =
  (table, filters = []) =>
  async (req, res, next) => {
    try {
      let sql = `SELECT * FROM ${table} WHERE household_id = ? AND deleted_at IS NULL`;
      const params = [req.hhId];
      if (req.query.financial_profile_id) {
        sql += ` AND financial_profile_id = ?`;
        params.push(req.query.financial_profile_id);
      }
      // Whitelisted, parameterized equality filters (e.g. entity_type for
      // finance_assignments). Column names come from the hardcoded FINANCE_TABLES
      // config, never user input; values are bound. Without this, ?entity_type=X
      // was silently ignored and every finance view received ALL assignments,
      // leaking assignees across entity types whenever ids collided.
      filters.forEach((col) => {
        if (req.query[col] !== undefined) {
          sql += ` AND ${col} = ?`;
          params.push(req.query[col]);
        }
      });
      const rows = await dbAll(req.tenantDb, sql, params);
      response.success(res, decryptData(table, rows || []));
    } catch (err) {
      next(err);
    }
  };

const handleGetItem = (table) => async (req, res, next) => {
  try {
    const row = await dbGet(
      req.tenantDb,
      `SELECT * FROM ${table} WHERE id = ? AND household_id = ? AND deleted_at IS NULL`,
      [req.params.itemId, req.hhId]
    );
    if (!row) throw new NotFoundError('Item not found');
    response.success(res, decryptData(table, row));
  } catch (err) {
    next(err);
  }
};

const handleCreateItem = (table) => async (req, res, next) => {
  try {
    if (req.isDryRun) return response.success(res, { message: 'Dry run', data: req.body });
    const cols = await dbAll(req.tenantDb, `PRAGMA table_info(${table})`, []);
    const validColumns = cols.map((c) => c.name);
    // Exclude server-managed fields that clients should never set
    const serverManaged = new Set([
      'id',
      'household_id',
      'version',
      'created_at',
      'updated_at',
      'deleted_at',
    ]);
    const insertData = {};
    Object.keys(req.body).forEach((key) => {
      if (validColumns.includes(key) && !serverManaged.has(key)) insertData[key] = req.body[key];
    });
    insertData.household_id = req.hhId;
    const fields = Object.keys(insertData);
    const { id: newId } = await dbRun(
      req.tenantDb,
      `INSERT INTO ${table} (${fields.join(', ')}, version) VALUES (${fields.map(() => '?').join(', ')}, 1)`,
      Object.values(insertData)
    );
    await invalidateHouseholdCache(req.hhId);
    response.success(res, { id: newId, version: 1, ...insertData }, null, 201);
  } catch (err) {
    next(err);
  }
};

const handleUpdateItem = (table) => async (req, res, next) => {
  try {
    if (req.isDryRun) return response.success(res, { message: 'Dry run', updates: req.body });
    const cols = await dbAll(req.tenantDb, `PRAGMA table_info(${table})`, []);
    const validColumns = cols.map((c) => c.name);
    // Exclude server-managed fields that clients should never set
    const serverManaged = new Set([
      'id',
      'household_id',
      'version',
      'created_at',
      'updated_at',
      'deleted_at',
    ]);
    const updates = {};
    Object.keys(req.body).forEach((k) => {
      if (validColumns.includes(k) && !serverManaged.has(k)) updates[k] = req.body[k];
    });
    const fields = Object.keys(updates).map((k) => `${k} = ?`);
    // Guard the empty case: with no editable columns left, `SET , updated_at = ...`
    // is a SQL syntax error that would surface as a 500. Reject with 400 instead,
    // consistent with the transactions and savings-pot update handlers.
    if (fields.length === 0) throw new AppError('Nothing to update', 400);
    let sql = `UPDATE ${table} SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND deleted_at IS NULL`;
    const queryParams = [...Object.values(updates), req.params.itemId, req.hhId];

    // Optimistic locking: if client sends x-version, check it matches
    const clientVersion = req.headers['x-version'] ? parseInt(req.headers['x-version'], 10) : null;
    if (clientVersion !== null && !isNaN(clientVersion)) {
      sql += ` AND version = ?`;
      queryParams.push(clientVersion);
    }

    const result = await dbRun(req.tenantDb, sql, queryParams);
    if (result.changes === 0) {
      // Check if it's a version conflict or not found
      const existing = await dbGet(
        req.tenantDb,
        `SELECT version FROM ${table} WHERE id = ? AND household_id = ? AND deleted_at IS NULL`,
        [req.params.itemId, req.hhId]
      );
      if (!existing) throw new NotFoundError('Item not found');
      if (clientVersion !== null && existing.version !== clientVersion) {
        throw new AppError('Version conflict: resource was modified by another user', 409);
      }
      throw new NotFoundError('Item not found');
    }
    await invalidateHouseholdCache(req.hhId);
    response.success(res, { message: 'Updated' });
  } catch (err) {
    next(err);
  }
};

const handleDeleteItem = (table) => async (req, res, next) => {
  try {
    const result = await dbRun(
      req.tenantDb,
      `UPDATE ${table} SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?`,
      [req.params.itemId, req.hhId]
    );
    if (result.changes === 0) throw new NotFoundError('Item not found');
    await invalidateHouseholdCache(req.hhId);
    response.success(res, { message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// ==========================================
// 💸 DEBT HELPERS
// ==========================================

const handleGetDebtList = (categoryId) => async (req, res, next) => {
  try {
    const rows = await dbAll(
      req.tenantDb,
      `SELECT * FROM recurring_costs WHERE household_id = ? AND category_id = ? AND deleted_at IS NULL`,
      [req.hhId, categoryId]
    );
    // SECURITY: Decrypt metadata field (consistent with recurring_costs routes)
    const decrypted = decryptData('recurring_costs', rows);
    response.success(
      res,
      decrypted.map((r) => {
        // decryptData tolerates malformed metadata (keeps the original string),
        // so guard the parse here too — an unguarded JSON.parse would 500 the
        // whole debt list over one legacy bad row. Same guard as debt_strategy
        // and net_worth_forecasting.
        let meta;
        try {
          meta = r.metadata ? JSON.parse(r.metadata) : {};
        } catch (e) {
          meta = {};
        }
        if (!meta || typeof meta !== 'object') meta = {};
        return { ...r, ...meta };
      })
    );
  } catch (err) {
    next(err);
  }
};

const handleCreateDebt = (categoryId) => async (req, res, next) => {
  try {
    const { name, amount, ...metadata } = req.body;
    // SECURITY: Encrypt sensitive keys in metadata (consistent with recurring_costs routes)
    const encryptedMetadata = processDeep(metadata, true);
    const { id: newId } = await dbRun(
      req.tenantDb,
      `INSERT INTO recurring_costs (household_id, category_id, name, amount, metadata, version) VALUES (?, ?, ?, ?, ?, 1)`,
      [req.hhId, categoryId, name || 'Debt', amount || 0, JSON.stringify(encryptedMetadata)]
    );
    await invalidateHouseholdCache(req.hhId);
    response.success(
      res,
      { id: newId, version: 1, name: name || 'Debt', amount: amount || 0 },
      null,
      201
    );
  } catch (err) {
    next(err);
  }
};

const handleUpdateDebt = (categoryId) => async (req, res, next) => {
  try {
    const { name, amount, ...metadata } = req.body;
    // SECURITY: Encrypt sensitive keys in metadata (consistent with recurring_costs routes)
    const encryptedMetadata = processDeep(metadata, true);
    const result = await dbRun(
      req.tenantDb,
      `UPDATE recurring_costs SET name = ?, amount = ?, metadata = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND category_id = ? AND deleted_at IS NULL`,
      [
        name || 'Debt',
        amount || 0,
        JSON.stringify(encryptedMetadata),
        req.params.itemId,
        req.hhId,
        categoryId,
      ]
    );
    if (result.changes === 0) throw new NotFoundError('Debt not found');
    await invalidateHouseholdCache(req.hhId);
    response.success(res, { message: 'Updated' });
  } catch (err) {
    next(err);
  }
};

// ==========================================
// 🏦 SAVINGS POTS
// ==========================================

router.get(
  '/savings/pots',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(300),
  async (req, res, next) => {
    try {
      const rows = await dbAll(
        req.tenantDb,
        'SELECT p.*, s.deposit_day as parent_deposit_day FROM finance_savings_pots p JOIN finance_savings s ON p.savings_id = s.id WHERE s.household_id = ? AND p.deleted_at IS NULL',
        [req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/savings/:itemId/pots',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(300),
  async (req, res, next) => {
    try {
      // SECURITY: Validate savings account belongs to current household (prevents IDOR)
      const rows = await dbAll(
        req.tenantDb,
        `SELECT p.* FROM finance_savings_pots p
         JOIN finance_savings s ON p.savings_id = s.id
         WHERE p.savings_id = ? AND s.household_id = ? AND p.deleted_at IS NULL`,
        [req.params.itemId, req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/savings/:itemId/pots',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      // SECURITY: Validate savings account belongs to current household (prevents IDOR)
      const savings = await dbGet(
        req.tenantDb,
        'SELECT id FROM finance_savings WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.itemId, req.hhId]
      );
      if (!savings) throw new NotFoundError('Savings account not found');

      const { name, target_amount, current_amount, emoji, notes } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        'INSERT INTO finance_savings_pots (savings_id, name, target_amount, current_amount, emoji, notes, version) VALUES (?, ?, ?, ?, ?, ?, 1)',
        [req.params.itemId, name, target_amount || 0, current_amount || 0, emoji, notes]
      );
      await invalidateHouseholdCache(req.hhId);
      response.success(
        res,
        {
          id: newId,
          version: 1,
          name,
          target_amount: target_amount || 0,
          current_amount: current_amount || 0,
          emoji,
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

router.put(
  '/savings/:itemId/pots/:potId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      // SECURITY: Validate savings account belongs to current household (prevents IDOR)
      const savings = await dbGet(
        req.tenantDb,
        'SELECT id FROM finance_savings WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.itemId, req.hhId]
      );
      if (!savings) throw new NotFoundError('Savings account not found');

      // SECURITY: Filter body keys against whitelist to prevent SQL injection
      const updates = {};
      for (const key of POTS_EDITABLE) {
        if (req.body[key] !== undefined) {
          updates[key] = req.body[key];
        }
      }

      const fields = Object.keys(updates).map((k) => `${k} = ?`);
      if (fields.length === 0) throw new AppError('Nothing to update', 400);

      let sql = `UPDATE finance_savings_pots SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND savings_id = ? AND deleted_at IS NULL`;
      const queryParams = [...Object.values(updates), req.params.potId, req.params.itemId];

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
          'SELECT version FROM finance_savings_pots WHERE id = ? AND savings_id = ? AND deleted_at IS NULL',
          [req.params.potId, req.params.itemId]
        );
        if (!existing) throw new NotFoundError('Pot not found');
        if (clientVersion !== null && existing.version !== clientVersion) {
          throw new AppError('Version conflict: resource was modified by another user', 409);
        }
        throw new NotFoundError('Pot not found');
      }
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Updated' });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/savings/:itemId/pots/:potId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      // SECURITY: Validate savings account belongs to current household (prevents IDOR)
      const savings = await dbGet(
        req.tenantDb,
        'SELECT id FROM finance_savings WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.itemId, req.hhId]
      );
      if (!savings) throw new NotFoundError('Savings account not found');

      const result = await dbRun(
        req.tenantDb,
        'UPDATE finance_savings_pots SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND savings_id = ?',
        [req.params.potId, req.params.itemId]
      );
      if (result.changes === 0) throw new NotFoundError('Pot not found');
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Deleted' });
    } catch (err) {
      next(err);
    }
  }
);

// ==========================================
// 📈 PENSION VALUE HISTORY
// ==========================================

const HISTORY_EDITABLE = ['value', 'recorded_at'];

// Validate the parent pension belongs to the caller's household (prevents IDOR).
// finance_pensions_history has no household_id of its own, so tenancy is
// enforced through the parent pension on every route — the same approach the
// savings-pots routes use for finance_savings_pots.
async function requirePension(req) {
  const pension = await dbGet(
    req.tenantDb,
    'SELECT id FROM finance_pensions WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
    [req.params.itemId, req.hhId]
  );
  if (!pension) throw new NotFoundError('Pension not found');
}

router.get(
  '/pensions/:itemId/history',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requirePension(req);
      const rows = await dbAll(
        req.tenantDb,
        `SELECT h.* FROM finance_pensions_history h
         JOIN finance_pensions p ON h.pension_id = p.id
         WHERE h.pension_id = ? AND p.household_id = ? AND h.deleted_at IS NULL
         ORDER BY h.recorded_at DESC`,
        [req.params.itemId, req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/pensions/:itemId/history',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requirePension(req);
      const { value, recorded_at } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        'INSERT INTO finance_pensions_history (pension_id, value, recorded_at) VALUES (?, ?, ?)',
        [req.params.itemId, value, recorded_at]
      );
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { id: newId, value, recorded_at }, null, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/pensions/:itemId/history/:historyId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requirePension(req);
      // SECURITY: Filter body keys against whitelist to prevent SQL injection
      const updates = {};
      for (const key of HISTORY_EDITABLE) {
        if (req.body[key] !== undefined) {
          updates[key] = req.body[key];
        }
      }
      const fields = Object.keys(updates).map((k) => `${k} = ?`);
      if (fields.length === 0) throw new AppError('Nothing to update', 400);

      let sql = `UPDATE finance_pensions_history SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND pension_id = ? AND deleted_at IS NULL`;
      const queryParams = [...Object.values(updates), req.params.historyId, req.params.itemId];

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
          'SELECT version FROM finance_pensions_history WHERE id = ? AND pension_id = ? AND deleted_at IS NULL',
          [req.params.historyId, req.params.itemId]
        );
        if (!existing) throw new NotFoundError('History entry not found');
        if (clientVersion !== null && existing.version !== clientVersion) {
          throw new AppError('Version conflict: resource was modified by another user', 409);
        }
        throw new NotFoundError('History entry not found');
      }
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Updated' });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/pensions/:itemId/history/:historyId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requirePension(req);
      const result = await dbRun(
        req.tenantDb,
        'UPDATE finance_pensions_history SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND pension_id = ? AND deleted_at IS NULL',
        [req.params.historyId, req.params.itemId]
      );
      if (result.changes === 0) throw new NotFoundError('History entry not found');
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Deleted' });
    } catch (err) {
      next(err);
    }
  }
);

// ==========================================
// 🚀 ROUTES
// ==========================================

const FINANCE_TABLES = [
  { path: 'income', table: 'finance_income', encrypt: true },
  { path: 'savings', table: 'finance_savings', encrypt: true },
  { path: 'credit-cards', table: 'finance_credit_cards', encrypt: true },
  { path: 'investments', table: 'finance_investments', encrypt: false },
  { path: 'pensions', table: 'finance_pensions', encrypt: true },
  { path: 'current-accounts', table: 'finance_current_accounts', encrypt: true },
  { path: 'budget-categories', table: 'finance_budget_categories', encrypt: false },
  { path: 'budget-progress', table: 'finance_budget_progress', encrypt: false },
  { path: 'budget-cycles', table: 'finance_budget_cycles', encrypt: false },
  // finance_assignments has no surrogate `id` column (PK is entity_type +
  // entity_id + member_id), so the generic /:itemId CRUD routes below are
  // skipped for it — they would query `WHERE id = ?` and 500. Unassigning uses
  // the natural-key DELETE route defined further down.
  {
    path: 'assignments',
    table: 'finance_assignments',
    encrypt: false,
    filters: ['entity_type'],
    noItemId: true,
  },
  { path: 'savings-goals', table: 'finance_savings_goals', encrypt: false },
];

FINANCE_TABLES.forEach((cfg) => {
  const mw = cfg.encrypt ? [autoEncrypt(cfg.table)] : [];
  router.get(
    `/${cfg.path}`,
    authenticateToken,
    requireHouseholdRole('viewer'),
    useTenantDb,
    cacheMiddleware(300),
    handleGetList(cfg.table, cfg.filters)
  );
  router.post(
    `/${cfg.path}`,
    authenticateToken,
    requireHouseholdRole('member'),
    useTenantDb,
    ...mw,
    handleCreateItem(cfg.table)
  );
  // Tables without a surrogate `id` column (e.g. finance_assignments, whose PK
  // is the natural key entity_type+entity_id+member_id) can't be addressed by
  // /:itemId. Skip those routes so they 404 instead of 500-ing on `WHERE id = ?`.
  if (!cfg.noItemId) {
    router.get(
      `/${cfg.path}/:itemId`,
      authenticateToken,
      requireHouseholdRole('viewer'),
      useTenantDb,
      handleGetItem(cfg.table)
    );
    router.put(
      `/${cfg.path}/:itemId`,
      authenticateToken,
      requireHouseholdRole('member'),
      useTenantDb,
      ...mw,
      handleUpdateItem(cfg.table)
    );
    router.delete(
      `/${cfg.path}/:itemId`,
      authenticateToken,
      requireHouseholdRole('member'),
      useTenantDb,
      handleDeleteItem(cfg.table)
    );
  }
});

/**
 * DELETE /api/households/:hhId/finance/assignments/:entityType/:entityId/:memberId
 *
 * Unassign a member from a finance entity by natural key. finance_assignments
 * has no surrogate id (its primary key is entity_type+entity_id+member_id), so
 * the generic /assignments/:itemId route above cannot address its rows — and
 * every finance view (Loans, Mortgages, Savings, CreditCards, Pensions,
 * VehicleFinance, Banking, Agreements) unassigns via this path.
 *
 * HARD delete on purpose: a soft-deleted row keeps its primary key, so
 * re-assigning the same member to the same entity would fail with a PK
 * constraint violation on the next INSERT.
 */
router.delete(
  '/assignments/:entityType/:entityId/:memberId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const entityType = req.params.entityType;
      const entityId = parseInt(req.params.entityId, 10);
      const memberId = parseInt(req.params.memberId, 10);
      if (isNaN(entityId) || isNaN(memberId)) throw new NotFoundError('Assignment not found');

      const result = await dbRun(
        req.tenantDb,
        `DELETE FROM finance_assignments
         WHERE entity_type = ? AND entity_id = ? AND member_id = ? AND household_id = ?`,
        [entityType, entityId, memberId, req.hhId]
      );
      if (result.changes === 0) throw new NotFoundError('Assignment not found');
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Assignment removed' });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/mortgages',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(300),
  handleGetDebtList('mortgage')
);
router.post(
  '/mortgages',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleCreateDebt('mortgage')
);
router.put(
  '/mortgages/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleUpdateDebt('mortgage')
);
router.delete(
  '/mortgages/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleDeleteItem('recurring_costs')
);

router.get(
  '/loans',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(300),
  handleGetDebtList('loan')
);
router.post(
  '/loans',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleCreateDebt('loan')
);
router.put(
  '/loans/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleUpdateDebt('loan')
);
router.delete(
  '/loans/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleDeleteItem('recurring_costs')
);

router.get(
  '/vehicle-finance',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(300),
  handleGetDebtList('vehicle_finance')
);
router.post(
  '/vehicle-finance',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleCreateDebt('vehicle_finance')
);
router.put(
  '/vehicle-finance/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleUpdateDebt('vehicle_finance')
);
router.delete(
  '/vehicle-finance/:itemId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  handleDeleteItem('recurring_costs')
);

router.use('/recurring-costs', recurringCostsRoutes);
router.use('/import', financeImportRoutes);

/**
 * GET /api/households/:hhId/finance/report
 * Item 222: Trigger/Download monthly report
 */
router.get(
  '/report',
  authenticateToken,
  requireHouseholdRole('admin'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { generateMonthlyReport } = require('../services/report_generator');
      const now = new Date();
      const filename = await generateMonthlyReport(req.hhId, now.getMonth() + 1, now.getFullYear());

      const filePath = path.join(__dirname, '../data/uploads', filename);
      res.download(filePath, filename, (err) => {
        if (err) logger.error(`[REPORT-DOWNLOAD] Error:`, err);
        // Delete the report file after download to prevent disk exhaustion.
        // Reports are ephemeral — regenerated on each request — so there's no
        // reason to keep them around. Without this, every report request leaves
        // a file on disk forever.
        try {
          fs.unlinkSync(filePath);
        } catch {
          // File may not exist (already deleted or never created) — ignore
        }
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
