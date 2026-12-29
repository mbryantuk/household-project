const IShoppingRepository = require('../ports/IShoppingRepository');
const ShoppingItem = require('../entities/ShoppingItem');
const { decryptData } = require('../../../middleware/encryption');
const { generateUuidV7 } = require('../../../utils/id');
const { AppError } = require('@hearth/shared');

// SECURITY: whitelist of editable columns for bulk updates. action.data keys are
// interpolated into the UPDATE column list, so they must be validated — otherwise a
// crafted key is SQL injection (and, with no error callback, crashes the process).
const BULK_EDITABLE = [
  'name',
  'category',
  'quantity',
  'is_checked',
  'estimated_cost',
  'week_start',
];

/**
 * SqliteShoppingRepository Adapter
 * Concrete implementation for the SQLite tenant storage.
 */
class SqliteShoppingRepository extends IShoppingRepository {
  constructor(db, householdId) {
    super();
    this.db = db;
    this.householdId = householdId;
  }

  async listByHouseholdId(householdId) {
    return new Promise((resolve, reject) => {
      this.db.all(
        'SELECT * FROM shopping_items WHERE household_id = ?',
        [householdId],
        (err, rows) => {
          if (err) return reject(err);
          const decryptedItems = decryptData('shopping_items', rows || []);
          const items = decryptedItems.map(
            (row) =>
              new ShoppingItem({
                id: row.id,
                householdId: row.household_id,
                name: row.name,
                category: row.category,
                quantity: row.quantity,
                estimatedCost: row.estimated_cost,
                weekStart: row.week_start,
                isChecked: row.is_checked,
                updatedAt: row.updated_at,
                createdAt: row.created_at,
              })
          );
          resolve(items);
        }
      );
    });
  }

  async listByHouseholdIdAndWeek(householdId, weekStart) {
    return new Promise((resolve, reject) => {
      this.db.all(
        'SELECT * FROM shopping_items WHERE household_id = ? AND week_start = ?',
        [householdId, weekStart],
        (err, rows) => {
          if (err) return reject(err);
          const decryptedItems = decryptData('shopping_items', rows || []);
          const items = decryptedItems.map(
            (row) =>
              new ShoppingItem({
                id: row.id,
                householdId: row.household_id,
                name: row.name,
                category: row.category,
                quantity: row.quantity,
                estimatedCost: row.estimated_cost,
                weekStart: row.week_start,
                isChecked: row.is_checked,
                updatedAt: row.updated_at,
                createdAt: row.created_at,
              })
          );
          resolve(items);
        }
      );
    });
  }

  async getById(id, householdId) {
    return new Promise((resolve, reject) => {
      this.db.get(
        'SELECT * FROM shopping_items WHERE id = ? AND household_id = ?',
        [id, householdId],
        (err, row) => {
          if (err) return reject(err);
          if (!row) return resolve(null);
          const decryptedRows = decryptData('shopping_items', [row]);
          const decRow = decryptedRows[0];
          resolve(
            new ShoppingItem({
              id: decRow.id,
              householdId: decRow.household_id,
              name: decRow.name,
              category: decRow.category,
              quantity: decRow.quantity,
              estimatedCost: decRow.estimated_cost,
              weekStart: decRow.week_start,
              isChecked: decRow.is_checked,
              updatedAt: decRow.updated_at,
              createdAt: decRow.created_at,
            })
          );
        }
      );
    });
  }

  async save(item) {
    if (!item.id) {
      item.id = generateUuidV7();
    }
    return new Promise((resolve, reject) => {
      this.db.run(
        'INSERT INTO shopping_items (id, household_id, name, category, quantity, estimated_cost, week_start, is_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          item.id,
          item.householdId,
          item.name,
          item.category,
          item.quantity,
          item.estimatedCost,
          item.weekStart,
          item.isChecked ? 1 : 0,
        ],
        function (err) {
          if (err) return reject(err);
          resolve(item);
        }
      );
    });
  }

  async update(item) {
    return new Promise((resolve, reject) => {
      this.db.run(
        'UPDATE shopping_items SET name = ?, category = ?, quantity = ?, estimated_cost = ?, is_checked = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?',
        [
          item.name,
          item.category,
          item.quantity,
          item.estimatedCost,
          item.isChecked ? 1 : 0,
          item.id,
          item.householdId,
        ],
        function (err) {
          if (err) return reject(err);
          resolve(item);
        }
      );
    });
  }

  async delete(id, householdId) {
    return new Promise((resolve, reject) => {
      this.db.run(
        'DELETE FROM shopping_items WHERE id = ? AND household_id = ?',
        [id, householdId],
        function (err) {
          if (err) return reject(err);
          resolve(this.changes > 0);
        }
      );
    });
  }

  async clearChecked(householdId, weekStart = null) {
    return new Promise((resolve, reject) => {
      // Scope to a single week when weekStart is given, so clearing one week's
      // completed items doesn't delete checked items from every other week.
      const scoped = weekStart ? ' AND week_start = ?' : '';
      const params = weekStart ? [householdId, weekStart] : [householdId];
      this.db.run(
        `DELETE FROM shopping_items WHERE household_id = ? AND is_checked = 1${scoped}`,
        params,
        function (err) {
          if (err) return reject(err);
          resolve(this.changes);
        }
      );
    });
  }

  async bulk(actions, householdId) {
    // Build + validate every statement up front so a bad payload fails before any
    // write. Update column keys are filtered against BULK_EDITABLE (whitelist) —
    // interpolating unvalidated keys allowed SQL injection.
    const statements = [];
    for (const action of actions) {
      if (!action || typeof action !== 'object') {
        throw new AppError('Invalid bulk action', 400);
      }
      if (action.type === 'delete') {
        statements.push({
          sql: 'DELETE FROM shopping_items WHERE id = ? AND household_id = ?',
          params: [action.id, householdId],
        });
      } else if (action.type === 'update') {
        const data = action.data && typeof action.data === 'object' ? action.data : {};
        const keys = Object.keys(data).filter((k) => BULK_EDITABLE.includes(k));
        if (keys.length === 0) {
          throw new AppError('No valid fields to update', 400);
        }
        const setClause = keys.map((k) => `${k} = ?`).join(', ');
        const params = keys.map((k) => data[k]);
        params.push(action.id, householdId);
        statements.push({
          sql: `UPDATE shopping_items SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND household_id = ?`,
          params,
        });
      } else {
        throw new AppError(`Unsupported bulk action type: ${action.type}`, 400);
      }
    }

    // Execute atomically. Every statement gets an error callback and any failure
    // rolls the whole batch back — the previous version ran statements with no
    // callback, so a failed statement was an unhandled sqlite3 'error' event (which
    // crashed the process) and the batch still committed.
    return new Promise((resolve, reject) => {
      const self = this;
      this.db.serialize(() => {
        this.db.run('BEGIN TRANSACTION', (beginErr) => {
          if (beginErr) return reject(beginErr);
          const runNext = (i) => {
            if (i >= statements.length) {
              self.db.run('COMMIT', (commitErr) => (commitErr ? reject(commitErr) : resolve(true)));
              return;
            }
            const { sql, params } = statements[i];
            self.db.run(sql, params, (runErr) => {
              if (runErr) {
                self.db.run('ROLLBACK', () => reject(runErr));
                return;
              }
              runNext(i + 1);
            });
          };
          runNext(0);
        });
      });
    });
  }
}

module.exports = SqliteShoppingRepository;
