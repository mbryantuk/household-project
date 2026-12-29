const { dbAll } = require('../db');
const logger = require('../utils/logger');

/**
 * Item 263: Smart Budget Adjustments
 * Analyzes the last 3 months of spending vs budget limits.
 */
async function getBudgetAdjustmentSuggestions(tenantDb, householdId) {
  try {
    // 1. Fetch budget categories
    const categories = await dbAll(
      tenantDb,
      'SELECT id, name, monthly_limit FROM finance_budget_categories WHERE household_id = ? AND deleted_at IS NULL',
      [householdId]
    );

    if (!categories || categories.length === 0) return [];

    // 2. Fetch transaction spend for last 3 full months, grouped by category and month
    // Expenses are stored as NEGATIVE amounts (CommandBar quick-add sends
    // -parseFloat(...); finance_import treats amount > 0 as income). The old
    // `amount > 0` filter summed income as "spending" and excluded every
    // expense, so suggestions were computed from the wrong numbers.
    const spendSql = `
      SELECT
        category,
        strftime('%Y-%m', date) as month_key,
        SUM(-amount) as monthly_spend
      FROM transactions
      WHERE household_id = ?
        AND deleted_at IS NULL
        AND date >= date('now', 'start of month', '-3 months')
        AND date < date('now', 'start of month')
        AND amount < 0
      GROUP BY category, month_key
    `;
    const historicalSpend = await dbAll(tenantDb, spendSql, [householdId]);

    // 3. Calculate average spend per category
    const categoryAverages = {};
    historicalSpend.forEach((row) => {
      if (!categoryAverages[row.category]) {
        categoryAverages[row.category] = { total: 0, months: new Set() };
      }
      categoryAverages[row.category].total += row.monthly_spend;
      categoryAverages[row.category].months.add(row.month_key);
    });

    const suggestions = [];

    // Round to whole pounds after applying a multiplier. Math.ceil alone is
    // not FP-safe: Math.ceil(110 * 1.1) === 122 because 110 * 1.1 is
    // 121.00000000000001 in IEEE754. Rounding to 2dp first kills the
    // representation error so the suggestion matches its stated intent.
    const ceilPounds = (value, multiplier) => Math.ceil(Number((value * multiplier).toFixed(2)));

    categories.forEach((cat) => {
      const avgData = categoryAverages[cat.name]; // Match by name
      if (!avgData || avgData.months.size === 0) return;

      const avgSpend = avgData.total / avgData.months.size;
      const currentLimit = cat.monthly_limit || 0;

      // Suggest decrease if average spend is < 70% of limit
      if (currentLimit > 50 && avgSpend < currentLimit * 0.7) {
        const suggested = ceilPounds(avgSpend, 1.1); // 10% above average
        suggestions.push({
          type: 'budget_adjustment',
          categoryId: cat.id,
          categoryName: cat.name,
          currentLimit,
          suggestedLimit: suggested,
          reason: 'spending_low',
          message: `You've consistently spent less than your limit for '${cat.name}'. Consider lowering it from £${currentLimit} to £${suggested} to free up budget elsewhere.`,
        });
      }

      // Suggest increase if average spend is > 95% of limit
      if (currentLimit > 0 && avgSpend > currentLimit * 0.95) {
        const suggested = ceilPounds(avgSpend, 1.2); // 20% buffer
        suggestions.push({
          type: 'budget_adjustment',
          categoryId: cat.id,
          categoryName: cat.name,
          currentLimit,
          suggestedLimit: suggested,
          reason: 'spending_high',
          message: `You're consistently hitting your limit for '${cat.name}'. Consider increasing it from £${currentLimit} to £${suggested} to avoid overspending.`,
        });
      }
    });

    return suggestions;
  } catch (err) {
    logger.error(`[BUDGET-INTELLIGENCE] Failed for HH:${householdId}:`, err);
    return [];
  }
}

module.exports = { getBudgetAdjustmentSuggestions };
