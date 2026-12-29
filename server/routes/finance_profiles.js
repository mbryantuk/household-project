const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { cacheMiddleware, invalidateHouseholdCache } = require('../services/cache');
const response = require('../utils/response');

/**
 * GET /api/households/:id/finance/profiles
 */
router.get(
  '/',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  cacheMiddleware(600),
  (req, res) => {
    req.tenantDb.all(
      'SELECT * FROM finance_profiles WHERE household_id = ?',
      [req.hhId],
      (err, rows) => {
        if (err) return response.error(res, err.message);
        response.success(res, rows || []);
      }
    );
  }
);

/**
 * POST /api/households/:id/finance/profiles
 */
router.post('/', authenticateToken, requireHouseholdRole('admin'), useTenantDb, (req, res) => {
  const { name, emoji, is_default } = req.body;

  req.tenantDb.run(
    'INSERT INTO finance_profiles (household_id, name, emoji, is_default) VALUES (?, ?, ?, ?)',
    [req.hhId, name, emoji || '💰', is_default ? 1 : 0],
    async function (err) {
      if (err) return response.error(res, err.message);
      // Cache invalidation is best-effort; guard it so the request can never
      // hang on a rejected promise (Express 4 doesn't catch async rejections).
      try {
        await invalidateHouseholdCache(req.hhId);
      } catch (cacheErr) {
        // fall through — the row is written; stale cache is preferable to a hang
      }
      // Echo only the known, validated fields — never the raw request body.
      response.success(res, { id: this.lastID, name, emoji, is_default }, null, 201);
    }
  );
});

/**
 * PUT /api/households/:id/finance/profiles/:id
 */
router.put('/:id', authenticateToken, requireHouseholdRole('admin'), useTenantDb, (req, res) => {
  const { name, emoji, is_default } = req.body;

  req.tenantDb.run(
    'UPDATE finance_profiles SET name = ?, emoji = ?, is_default = ? WHERE id = ? AND household_id = ?',
    [name, emoji, is_default ? 1 : 0, req.params.id, req.hhId],
    async function (err) {
      if (err) return response.error(res, err.message);
      if (this.changes === 0) return response.error(res, 'Profile not found', null, 404);
      try {
        await invalidateHouseholdCache(req.hhId);
      } catch (cacheErr) {
        // best-effort; never hang the request
      }
      response.success(res, { message: 'Updated' });
    }
  );
});

/**
 * DELETE /api/households/:id/finance/profiles/:id
 */
router.delete('/:id', authenticateToken, requireHouseholdRole('admin'), useTenantDb, (req, res) => {
  // Prevent deleting the default profile (scoped to this household to avoid cross-household probing)
  req.tenantDb.get(
    'SELECT is_default FROM finance_profiles WHERE id = ? AND household_id = ?',
    [req.params.id, req.hhId],
    (err, row) => {
      if (err) return response.error(res, err.message);
      if (row && row.is_default) {
        return response.error(res, 'Cannot delete the default profile', null, 400);
      }

      req.tenantDb.run(
        'DELETE FROM finance_profiles WHERE id = ? AND household_id = ?',
        [req.params.id, req.hhId],
        async function (err) {
          if (err) return response.error(res, err.message);
          try {
            await invalidateHouseholdCache(req.hhId);
          } catch (cacheErr) {
            // best-effort; never hang the request
          }
          response.success(res, { message: 'Deleted' });
        }
      );
    }
  );
});

module.exports = router;
