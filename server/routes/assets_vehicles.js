const express = require('express');
const router = express.Router({ mergeParams: true });
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const { autoEncrypt, decryptData } = require('../middleware/encryption');
const { dbAll, dbGet, dbRun } = require('../db');
const { NotFoundError, AppError } = require('@hearth/shared');
const response = require('../utils/response');
const { invalidateHouseholdCache } = require('../services/cache');

/**
 * GENERIC OBJECT ROUTES (Assets, Vehicles)
 */
const OBJECT_TABLES = ['assets', 'vehicles'];

// Server-managed columns that clients must never set directly.
const SERVER_MANAGED = new Set([
  'id',
  'household_id',
  'version',
  'created_at',
  'updated_at',
  'deleted_at',
]);

// Cache of real column names per table (schema is identical across tenant DBs),
// so writes can filter out unknown body keys instead of crashing with
// "no such column". Mirrors the PRAGMA-table_info approach used in details.js.
const columnCache = {};
async function getWritableColumns(tenantDb, table) {
  if (!columnCache[table]) {
    const rows = await dbAll(tenantDb, `PRAGMA table_info(${table})`, []);
    columnCache[table] = new Set(rows.map((r) => r.name));
  }
  const valid = columnCache[table];
  // Keep only real columns that the client is allowed to write.
  return (keys) => keys.filter((k) => valid.has(k) && !SERVER_MANAGED.has(k));
}

OBJECT_TABLES.forEach((table) => {
  router.get(
    `/${table}`,
    authenticateToken,
    requireHouseholdRole('viewer'),
    useTenantDb,
    async (req, res, next) => {
      try {
        const rows = await dbAll(
          req.tenantDb,
          `SELECT * FROM ${table} WHERE household_id = ? AND deleted_at IS NULL`,
          [req.hhId]
        );
        response.success(res, decryptData(table, rows || []));
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    `/${table}/:id`,
    authenticateToken,
    requireHouseholdRole('viewer'),
    useTenantDb,
    async (req, res, next) => {
      try {
        const row = await dbGet(
          req.tenantDb,
          `SELECT * FROM ${table} WHERE id = ? AND household_id = ? AND deleted_at IS NULL`,
          [req.params.id, req.hhId]
        );
        if (!row) throw new NotFoundError(`${table.slice(0, -1)} not found`);
        response.success(res, decryptData(table, row));
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    `/${table}`,
    authenticateToken,
    requireHouseholdRole('member'),
    useTenantDb,
    autoEncrypt(table),
    async (req, res, next) => {
      try {
        if (req.isDryRun) return response.success(res, { message: 'Dry run', data: req.body });
        const filterCols = await getWritableColumns(req.tenantDb, table);
        const keys = filterCols(Object.keys(req.body));
        if (keys.length === 0) throw new AppError('No writable fields provided', 400);
        const { id: newId } = await dbRun(
          req.tenantDb,
          `INSERT INTO ${table} (household_id, ${keys.join(', ')}, version) VALUES (?, ${keys.map(() => '?').join(', ')}, 1)`,
          [req.hhId, ...keys.map((k) => req.body[k])]
        );
        // Only return whitelisted fields, not the entire request body
        const responseData = { id: newId, version: 1 };
        keys.forEach((k) => {
          responseData[k] = req.body[k];
        });
        await invalidateHouseholdCache(req.hhId);
        response.success(res, responseData, null, 201);
      } catch (err) {
        next(err);
      }
    }
  );

  router.put(
    `/${table}/:id`,
    authenticateToken,
    requireHouseholdRole('member'),
    useTenantDb,
    autoEncrypt(table),
    async (req, res, next) => {
      try {
        if (req.isDryRun) return response.success(res, { message: 'Dry run', updates: req.body });
        const filterCols = await getWritableColumns(req.tenantDb, table);
        // filterCols drops unknown keys AND server-managed columns (id/household_id/version).
        const keys = filterCols(Object.keys(req.body));
        if (keys.length === 0) throw new AppError('Nothing to update', 400);

        const fields = keys.map((k) => `${k} = ?`);
        let sql = `UPDATE ${table} SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND household_id = ? AND deleted_at IS NULL`;
        const queryParams = [...keys.map((k) => req.body[k]), req.params.id, req.hhId];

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
          // Check if it's a version conflict or not found
          const existing = await dbGet(
            req.tenantDb,
            `SELECT version FROM ${table} WHERE id = ? AND household_id = ? AND deleted_at IS NULL`,
            [req.params.id, req.hhId]
          );
          if (!existing) throw new NotFoundError(`${table.slice(0, -1)} not found`);
          if (clientVersion !== null && existing.version !== clientVersion) {
            throw new AppError('Version conflict: resource was modified by another user', 409);
          }
          throw new NotFoundError(`${table.slice(0, -1)} not found`);
        }
        await invalidateHouseholdCache(req.hhId);
        response.success(res, { message: 'Updated' });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    `/${table}/:id`,
    authenticateToken,
    requireHouseholdRole('member'),
    useTenantDb,
    async (req, res, next) => {
      try {
        const result = await dbRun(
          req.tenantDb,
          `UPDATE ${table} SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?`,
          [req.params.id, req.hhId]
        );
        if (result.changes === 0) throw new NotFoundError(`${table.slice(0, -1)} not found`);
        await invalidateHouseholdCache(req.hhId);
        response.success(res, { message: 'Deleted' });
      } catch (err) {
        next(err);
      }
    }
  );
});

/**
 * VEHICLE MILEAGE LOGS
 * Item 261: Support for v2 Forecasting
 */
router.get(
  '/vehicles/:id/mileage',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const rows = await dbAll(
        req.tenantDb,
        'SELECT * FROM mileage_logs WHERE vehicle_id = ? AND household_id = ? AND deleted_at IS NULL ORDER BY date DESC',
        [req.params.id, req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/vehicles/:id/mileage',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { mileage, date, notes } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        'INSERT INTO mileage_logs (household_id, vehicle_id, mileage, date, notes) VALUES (?, ?, ?, ?, ?)',
        [req.hhId, req.params.id, mileage, date || new Date().toISOString().split('T')[0], notes]
      );

      // Also update the main vehicle current_mileage
      await dbRun(
        req.tenantDb,
        'UPDATE vehicles SET current_mileage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?',
        [mileage, req.params.id, req.hhId]
      );

      response.success(res, { id: newId, mileage, date, notes }, null, 201);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * VEHICLE SERVICES (nested CRUD under /vehicles/:vehicleId/services)
 *
 * The vehicle_services table was read by the maintenance-forecast service but
 * had no management API. Tenancy is enforced twice: the parent vehicle must
 * belong to the caller's household (requireVehicle), and every query also
 * filters household_id. Deletes are soft (deleted_at), consistent with the
 * Item-94 soft-delete migration that added deleted_at/version to this table.
 */
const SERVICE_EDITABLE = ['date', 'description', 'cost', 'mileage', 'notes'];

// Validate the parent vehicle belongs to the caller's household (prevents IDOR
// and stops services being attached to another household's vehicle).
async function requireVehicle(req) {
  const vehicle = await dbGet(
    req.tenantDb,
    'SELECT id FROM vehicles WHERE id = ? AND household_id = ? AND deleted_at IS NULL',
    [req.params.vehicleId, req.hhId]
  );
  if (!vehicle) throw new NotFoundError('Vehicle not found');
}

router.get(
  '/vehicles/:vehicleId/services',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requireVehicle(req);
      const rows = await dbAll(
        req.tenantDb,
        'SELECT * FROM vehicle_services WHERE vehicle_id = ? AND household_id = ? AND deleted_at IS NULL ORDER BY date DESC',
        [req.params.vehicleId, req.hhId]
      );
      response.success(res, rows || []);
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/vehicles/:vehicleId/services/:serviceId',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requireVehicle(req);
      const row = await dbGet(
        req.tenantDb,
        'SELECT * FROM vehicle_services WHERE id = ? AND vehicle_id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.serviceId, req.params.vehicleId, req.hhId]
      );
      if (!row) throw new NotFoundError('Service not found');
      response.success(res, row);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/vehicles/:vehicleId/services',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requireVehicle(req);
      const { date, description, cost, mileage, notes } = req.body;
      const { id: newId } = await dbRun(
        req.tenantDb,
        'INSERT INTO vehicle_services (household_id, vehicle_id, date, description, cost, mileage, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [req.hhId, req.params.vehicleId, date, description, cost, mileage, notes]
      );
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { id: newId, date, description, cost, mileage, notes }, null, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/vehicles/:vehicleId/services/:serviceId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requireVehicle(req);
      // SECURITY: Filter body keys against whitelist to prevent SQL injection
      const updates = {};
      for (const key of SERVICE_EDITABLE) {
        if (req.body[key] !== undefined) {
          updates[key] = req.body[key];
        }
      }
      const fields = Object.keys(updates).map((k) => `${k} = ?`);
      if (fields.length === 0) throw new AppError('Nothing to update', 400);

      let sql = `UPDATE vehicle_services SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND vehicle_id = ? AND household_id = ? AND deleted_at IS NULL`;
      const queryParams = [
        ...Object.values(updates),
        req.params.serviceId,
        req.params.vehicleId,
        req.hhId,
      ];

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
          'SELECT version FROM vehicle_services WHERE id = ? AND vehicle_id = ? AND household_id = ? AND deleted_at IS NULL',
          [req.params.serviceId, req.params.vehicleId, req.hhId]
        );
        if (!existing) throw new NotFoundError('Service not found');
        if (clientVersion !== null && existing.version !== clientVersion) {
          throw new AppError('Version conflict: resource was modified by another user', 409);
        }
        throw new NotFoundError('Service not found');
      }
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Updated' });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/vehicles/:vehicleId/services/:serviceId',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  async (req, res, next) => {
    try {
      await requireVehicle(req);
      const result = await dbRun(
        req.tenantDb,
        'UPDATE vehicle_services SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ? AND vehicle_id = ? AND household_id = ? AND deleted_at IS NULL',
        [req.params.serviceId, req.params.vehicleId, req.hhId]
      );
      if (result.changes === 0) throw new NotFoundError('Service not found');
      await invalidateHouseholdCache(req.hhId);
      response.success(res, { message: 'Deleted' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/households/:hhId/vehicles/maintenance-forecast
 * Item 224: Prediction based on mileage
 */
router.get(
  '/vehicles/forecast/maintenance',
  authenticateToken,
  requireHouseholdRole('viewer'),
  useTenantDb,
  async (req, res, next) => {
    try {
      const { getVehicleMaintenanceForecast } = require('../services/vehicle_forecasting');
      const result = await getVehicleMaintenanceForecast(req.hhId);
      response.success(res, result);
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
