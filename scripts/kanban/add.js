const { BOARD_PATH, loadBoard, saveBoard, nextId, makeCard } = require('./board');

function addCard({ title, description, labels }, boardPath = BOARD_PATH) {
  const cards = loadBoard(boardPath);
  const card = makeCard({
    id: nextId('REQ', cards),
    title,
    description,
    status: 'backlog',
    labels,
    source: '',
  });
  cards.push(card);
  saveBoard(cards, boardPath);
  return card;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  let title = '';
  let description = '';
  let labels = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--desc') {
      description = argv[++i] || '';
    } else if (arg === '--labels') {
      labels = (argv[++i] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (!title) {
      title = arg;
    }
  }
  if (!title) {
    console.error('usage: node add.js "<title>" [--desc "..."] [--labels "a,b"]');
    process.exit(1);
  }
  console.log(addCard({ title, description, labels }).id);
}

module.exports = { addCard };
