const fs = require('node:fs');
const path = require('node:path');

const STATUSES = ['backlog', 'planning', 'in-progress', 'qa', 'done', 'cancelled'];

const BOARD_PATH = path.join(__dirname, 'board.json');

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function isValidStatus(s) {
  return STATUSES.includes(s);
}

function loadBoard(filePath = BOARD_PATH) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return [];
  }
}

function saveBoard(cards, filePath = BOARD_PATH) {
  fs.writeFileSync(filePath, JSON.stringify(cards, null, 2) + '\n');
}

function nextId(prefix, cards) {
  const re = new RegExp('^' + prefix + '-(\\d+)$');
  let max = 0;
  let found = false;
  for (const card of cards) {
    const match = typeof card.id === 'string' && card.id.match(re);
    if (match) {
      found = true;
      max = Math.max(max, parseInt(match[1], 10));
    }
  }
  if (!found) return `${prefix}-001`;
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

function makeCard(input) {
  return { ...input, notes: '', added: todayISO(), updated: todayISO() };
}

module.exports = {
  STATUSES,
  BOARD_PATH,
  todayISO,
  isValidStatus,
  loadBoard,
  saveBoard,
  nextId,
  makeCard,
};
