const { STATUSES, loadBoard } = require('./board');

function renderBoard(cards) {
  const lines = [];
  const boardEmpty = cards.length === 0;
  for (const status of STATUSES) {
    const group = cards.filter((card) => card.status === status);
    // Skip zero-card statuses only when the board is empty; otherwise print all statuses.
    if (boardEmpty && group.length === 0) continue;
    lines.push(`${status} (${group.length})`);
    for (const card of group) {
      const labels = card.labels && card.labels.length ? ` [${card.labels.join(', ')}]` : '';
      lines.push(`  ${card.id} ${card.title}${labels}`);
    }
  }
  lines.push(`total: ${cards.length}`);
  return lines.join('\n');
}

if (require.main === module) {
  console.log(renderBoard(loadBoard()));
}

module.exports = { renderBoard };
