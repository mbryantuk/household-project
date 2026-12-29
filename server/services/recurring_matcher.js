const { dbAll } = require('../db');
const logger = require('../utils/logger');

/**
 * Item 255: Automated Recurring Cost Matching
 * Analyzes transaction history to suggest common recurring patterns.
 */
async function suggestRecurringCosts(tenantDb, householdId) {
  try {
    // 1. Get existing recurring costs to avoid duplicate suggestions
    const existing = await dbAll(
      tenantDb,
      'SELECT name, amount FROM recurring_costs WHERE household_id = ? AND deleted_at IS NULL AND is_active = 1',
      [householdId]
    );

    // 2. Fetch transactions from the last 6 months.
    // Expenses are stored as NEGATIVE amounts (CommandBar quick-add sends
    // -parseFloat(...); finance_import treats amount > 0 as income), so the
    // old `amount > 0` filter hid every expense — the feature's core use case
    // — and instead suggested recurring INCOME as a "cost".
    const txSql = `
      SELECT 
        description, 
        ROUND(amount, 2) as rounded_amount, 
        category,
        strftime('%Y-%m', date) as month_key
      FROM transactions
      WHERE household_id = ? 
        AND deleted_at IS NULL
        AND date > date('now', '-6 months')
        AND amount < 0
    `;
    const txs = await dbAll(tenantDb, txSql, [householdId]);

    if (!txs || txs.length === 0) return [];

    // 3. Group transactions by (description, amount) and track unique months
    const groups = {};

    txs.forEach((t) => {
      // description is nullable (schema.js:273); an unguarded .trim() would throw
      // and the function-level catch returns [] — silently degrading the feature.
      // Guard it so NULL-description transactions are skipped (they can't be
      // meaningfully grouped/suggested anyway).
      if (!t.description) return;
      const key = `${t.description.trim().toUpperCase()}_${t.rounded_amount}`;
      if (!groups[key]) {
        groups[key] = {
          count: 0,
          months: new Set(),
          category: t.category,
          description: t.description,
          amount: t.rounded_amount,
        };
      }
      groups[key].count++;
      groups[key].months.add(t.month_key);
    });

    const suggestions = [];
    for (const key in groups) {
      const g = groups[key];
      // If seen in 3 or more distinct months
      if (g.months.size >= 3) {
        // Transaction amounts are negative (expenses); recurring costs store
        // positive amounts, so compare/emit absolute values.
        const absAmount = Math.abs(g.amount);
        // Check if this pattern already exists in recurring costs
        const isExisting = existing.some(
          (e) =>
            e.name.trim().toUpperCase() === g.description.trim().toUpperCase() &&
            Math.abs(e.amount - absAmount) < 0.05
        );

        if (!isExisting) {
          suggestions.push({
            type: 'recurring_suggestion',
            name: g.description,
            amount: absAmount,
            category: g.category,
            frequency: 'monthly',
            message: `We noticed '${g.description}' for £${absAmount.toFixed(2)} appeared in ${g.months.size} of the last 6 months. Would you like to track this as a recurring cost?`,
          });
        }
      }
    }

    return suggestions;
  } catch (err) {
    logger.error(`[RECURRING_MATCHER] Analysis failed for HH:${householdId}`, err);
    return [];
  }
}

module.exports = { suggestRecurringCosts };
