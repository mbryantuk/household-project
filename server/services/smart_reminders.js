const { dbAll, dbRun, getTenantDb } = require('../db');
const { decrypt, isEncrypted } = require('../services/crypto');
const logger = require('../utils/logger');

// --- Date helpers for calendar event reminders (Item 26) ---
const addDays = (dateStr, n) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addMonths = (dateStr, n) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
};
/**
 * Compute the next occurrence of an event on or after todayStr.
 * Returns null if the event is in the past (non-recurring) or has ended
 * (recurring with recurrence_end_date in the past).
 */
const nextOccurrence = (baseDate, recurrence, endDate, todayStr) => {
  if (!baseDate) return null;
  if (!recurrence || recurrence === 'none') {
    return baseDate >= todayStr ? baseDate : null;
  }
  let occ = baseDate;
  let guard = 0;
  const maxIter = 2000; // safety bound (~5.5 years of daily iterations)
  while (occ < todayStr && guard < maxIter) {
    guard += 1;
    if (recurrence === 'daily') occ = addDays(occ, 1);
    else if (recurrence === 'weekly') occ = addDays(occ, 7);
    else if (recurrence === 'monthly') occ = addMonths(occ, 1);
    else if (recurrence === 'yearly') occ = addMonths(occ, 12);
    else break;
    if (endDate && occ > endDate) return null;
  }
  if (occ < todayStr) return null;
  if (endDate && occ > endDate) return null;
  return occ;
};

/**
 * Item 253: Smart Reminders
 * Checks for upcoming warranty expirations and MOT due dates (e.g. within 30 days) and triggers push notifications.
 *
 * Reminders are persisted to the notifications table — the only in-app path
 * that works: notification_router's in_app channel emits a socket event the
 * frontend never listens for, and this module previously destructured a
 * nonexistent `sendNotification` export (TypeError on every fire). Direct
 * insert matches finance_alerts.js.
 */
async function insertReminder(tenantDb, householdId, { title, message, type, metadata }) {
  await dbRun(
    tenantDb,
    `INSERT INTO notifications (household_id, title, message, type, is_read, metadata, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [householdId, title, message, type, JSON.stringify(metadata || {})]
  );
}
async function checkSmartReminders(householdId) {
  try {
    const tenantDb = await getTenantDb(householdId);

    // 1. Warranty Expirations
    const assetsSql = `
      SELECT id, name, warranty_expiry 
      FROM assets 
      WHERE household_id = ? AND deleted_at IS NULL 
        AND warranty_expiry >= date('now') 
        AND warranty_expiry <= date('now', '+30 days')
    `;
    const expiringAssets = await dbAll(tenantDb, assetsSql, [householdId]);

    for (const asset of expiringAssets) {
      await insertReminder(tenantDb, householdId, {
        title: 'Warranty Expiring Soon',
        message: `The warranty for '${asset.name}' expires on ${asset.warranty_expiry}.`,
        type: 'upcoming',
        metadata: { entityType: 'asset', entityId: asset.id },
      });
      logger.info(
        `[SMART_REMINDERS] Warranty reminder sent for asset ${asset.id} in HH:${householdId}`
      );
    }

    // 2. MOT / Tax Due
    const vehiclesSql = `
      SELECT id, make, model, registration, mot_due, tax_due
      FROM vehicles
      WHERE household_id = ? AND deleted_at IS NULL
    `;
    const vehicles = await dbAll(tenantDb, vehiclesSql, [householdId]);

    for (const v of vehicles) {
      // registration is encrypted at rest (ENCRYPTED_FIELDS.vehicles) — the
      // raw query returns ciphertext, so decrypt before putting it in a
      // user-visible message.
      const registration =
        v.registration && isEncrypted(v.registration) ? decrypt(v.registration) : v.registration;

      // Check MOT
      if (v.mot_due) {
        const motDate = new Date(v.mot_due);
        const diffDays = Math.ceil((motDate - new Date()) / (1000 * 60 * 60 * 24));
        if (diffDays >= 0 && diffDays <= 30) {
          await insertReminder(tenantDb, householdId, {
            title: 'MOT Due Soon',
            message: `MOT for ${v.make} ${v.model} (${registration}) is due on ${v.mot_due}.`,
            type: 'urgent',
            metadata: { entityType: 'vehicle', entityId: v.id },
          });
          logger.info(
            `[SMART_REMINDERS] MOT reminder sent for vehicle ${v.id} in HH:${householdId}`
          );
        }
      }

      // Check Tax
      if (v.tax_due) {
        const taxDate = new Date(v.tax_due);
        const diffDays = Math.ceil((taxDate - new Date()) / (1000 * 60 * 60 * 24));
        if (diffDays >= 0 && diffDays <= 30) {
          await insertReminder(tenantDb, householdId, {
            title: 'Vehicle Tax Due Soon',
            message: `Tax for ${v.make} ${v.model} (${registration}) is due on ${v.tax_due}.`,
            type: 'urgent',
            metadata: { entityType: 'vehicle', entityId: v.id },
          });
          logger.info(
            `[SMART_REMINDERS] Tax reminder sent for vehicle ${v.id} in HH:${householdId}`
          );
        }
      }
    }

    // 3. Calendar Event Reminders (Item 26)
    // Fire a notification once per event occurrence when today reaches the
    // event date minus remind_days. Deduped via notifications.metadata so a
    // given occurrence is only ever reminded about once.
    const datesSql = `
      SELECT id, title, date, remind_days, recurrence, recurrence_end_date
      FROM dates
      WHERE household_id = ? AND deleted_at IS NULL AND remind_days > 0
    `;
    const events = await dbAll(tenantDb, datesSql, [householdId]);

    if (events.length > 0) {
      // Build the set of already-sent reminder keys (entityId:occurrence).
      const existingNotifs = await dbAll(
        tenantDb,
        `SELECT metadata FROM notifications
         WHERE household_id = ? AND deleted_at IS NULL
           AND metadata LIKE '%"entityType":"date"%'`,
        [householdId]
      );
      const sentKeys = new Set();
      for (const n of existingNotifs) {
        try {
          const meta = JSON.parse(n.metadata || '{}');
          if (meta.entityId != null && meta.occurrence) {
            sentKeys.add(`${meta.entityId}:${meta.occurrence}`);
          }
        } catch {
          /* ignore malformed metadata */
        }
      }

      const todayStr = new Date().toISOString().slice(0, 10);

      for (const ev of events) {
        const occurrence = nextOccurrence(ev.date, ev.recurrence, ev.recurrence_end_date, todayStr);
        if (!occurrence) continue; // past or ended
        const reminderDate = addDays(occurrence, -Math.abs(ev.remind_days || 0));
        if (reminderDate > todayStr) continue; // not yet time to remind
        const key = `${ev.id}:${occurrence}`;
        if (sentKeys.has(key)) continue; // already reminded for this occurrence

        await insertReminder(tenantDb, householdId, {
          title: 'Upcoming Event',
          message: `'${ev.title}' is on ${occurrence}.`,
          type: 'upcoming',
          metadata: {
            entityType: 'date',
            entityId: ev.id,
            occurrence,
            remind_days: ev.remind_days,
          },
        });
        sentKeys.add(key);
        logger.info(
          `[SMART_REMINDERS] Event reminder sent for date ${ev.id} (occurrence ${occurrence}) in HH:${householdId}`
        );
      }
    }
  } catch (err) {
    logger.error(`[SMART_REMINDERS] Failed for HH:${householdId}`, err);
    throw err;
  }
}

module.exports = { checkSmartReminders };
