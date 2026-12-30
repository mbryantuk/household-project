const { BOARD_PATH, loadBoard, saveBoard, isValidStatus, todayISO } = require('./board');

function moveCard(id, status, boardPath = BOARD_PATH) {
  if (!isValidStatus(status)) {
    throw new Error('invalid status: ' + status);
  }
  const cards = loadBoard(boardPath);
  const card = cards.find((c) => c.id === id);
  if (!card) {
    throw new Error('card not found: ' + id);
  }
  card.status = status;
  card.updated = todayISO();
  saveBoard(cards, boardPath);
  return card;
}

if (require.main === module) {
  const id = process.argv[2];
  const status = process.argv[3];
  try {
    moveCard(id, status);
    console.log(`${id} -> ${status}`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { moveCard };
