const { dbAll } = require('../db');

/**
 * Item 251: Anomaly Detection
 * Finds recent transactions that are unusually high compared to historical averages for that category.
 */
async function detectAnomalies(tenantDb, householdId) {
  // Expenses are stored as NEGATIVE amounts (CommandBar quick-add sends
  // -parseFloat(...); finance_import treats amount > 0 as income). The old
  // check assumed positive values, so a category's expense average was
  // negative, `avg > 10` was never true, and "Unusual Spend" only ever fired
  // on income spikes. Compare expense MAGNITUDES instead.
  // 1. Get historical average spend by category (excluding current month)
  const historicalAvgSql = `
    SELECT category, AVG(ABS(amount)) as avg_amount, COUNT(*) as tx_count
    FROM transactions
    WHERE household_id = ?
      AND deleted_at IS NULL
      AND date < date('now', 'start of month')
      AND date > date('now', '-6 months')
      AND amount < 0
    GROUP BY category
    HAVING tx_count > 2
  `;
  const historicalAverages = await dbAll(tenantDb, historicalAvgSql, [householdId]);

  if (!historicalAverages || historicalAverages.length === 0) return [];

  const avgMap = new Map();
  historicalAverages.forEach((row) => avgMap.set(row.category, row.avg_amount));

  // 2. Get recent expense transactions (last 30 days)
  const recentSql = `
    SELECT * FROM transactions
    WHERE household_id = ?
      AND deleted_at IS NULL
      AND date >= date('now', '-30 days')
      AND amount < 0
  `;
  const recentTransactions = await dbAll(tenantDb, recentSql, [householdId]);

  const anomalies = [];

  for (const tx of recentTransactions) {
    if (!tx.category || !avgMap.has(tx.category)) continue;

    const avg = avgMap.get(tx.category);
    const magnitude = Math.abs(tx.amount);
    // If transaction is 2x the historical average and greater than a trivial amount (e.g., £10)
    if (avg > 10 && magnitude > avg * 2) {
      anomalies.push({
        type: 'anomaly',
        title: 'Unusual Spend Detected',
        message: `Your recent transaction of £${magnitude.toFixed(2)} for '${tx.category}' is significantly higher than your 6-month average of £${avg.toFixed(2)}.`,
        metadata: {
          transactionId: tx.id,
          category: tx.category,
          amount: tx.amount,
          historicalAverage: avg,
        },
      });
    }
  }

  return anomalies;
}

module.exports = { detectAnomalies };
