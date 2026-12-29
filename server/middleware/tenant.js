const { getHouseholdDb, ensureHouseholdSchema } = require('../db');

/**
 * Multi-Tenancy Enforcement Middleware
 * Ensures the household database exists and has the correct schema
 * before passing control to the route handlers.
 *
 * SECURITY: Validates hhId is a positive integer to prevent path traversal attacks.
 */
const useTenantDb = async (req, res, next) => {
  const hhIdRaw = req.params.hhId || req.params.id;
  if (!hhIdRaw) return res.status(400).json({ error: 'Household ID required' });

  // SECURITY: Validate hhId is a positive integer (prevents path traversal)
  const hhId = parseInt(hhIdRaw, 10);
  if (isNaN(hhId) || hhId <= 0 || hhId.toString() !== hhIdRaw) {
    return res.status(400).json({ error: 'Invalid household ID format' });
  }

  try {
    const db = getHouseholdDb(hhId);
    await ensureHouseholdSchema(db, hhId);
    req.tenantDb = db;
    req.hhId = hhId;
    next();
  } catch (err) {
    console.error(`[TenantDB] Initialization failed for household ${hhId}:`, err);
    res.status(500).json({ error: 'Database initialization failed: ' + err.message });
  }
};

module.exports = { useTenantDb };
