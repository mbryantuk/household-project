const fs = require('node:fs');
const path = require('node:path');
const { BOARD_PATH, isValidStatus, loadBoard, saveBoard, makeCard } = require('./board');

function parseCsv(text) {
  const lines = text.split('\n');
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    let s = line;
    if (s.startsWith('"')) s = s.slice(1);
    if (s.endsWith('"')) s = s.slice(0, -1);
    const [summary, description, status, labelsField = ''] = s.split('","');
    rows.push({
      summary,
      description,
      status,
      labels: labelsField
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    });
  }
  return rows;
}

function seed(csvText, boardPath = BOARD_PATH) {
  const cards = loadBoard(boardPath);
  const existing = new Set(cards.map((c) => c.id));
  const rows = parseCsv(csvText);
  let added = 0;
  let skipped = 0;
  rows.forEach((row, idx) => {
    const i = idx + 1;
    const id = 'US-' + String(i).padStart(3, '0');
    if (existing.has(id)) {
      skipped++;
      return;
    }
    let status = row.status.trim().toLowerCase().replace(/\s+/g, '-');
    if (!isValidStatus(status)) status = 'backlog';
    cards.push(
      makeCard({
        id,
        title: row.summary,
        description: row.description,
        status,
        labels: row.labels,
        source: 'USER_STORIES.csv#' + i,
      })
    );
    added++;
  });
  saveBoard(cards, boardPath);
  return { added, skipped };
}

if (require.main === module) {
  const csvPath = path.join(__dirname, '../../docs/USER_STORIES.csv');
  const csvText = fs.readFileSync(csvPath, 'utf8');
  const { added, skipped } = seed(csvText);
  console.log(`Added ${added}, skipped ${skipped}`);
}

module.exports = { parseCsv, seed };
