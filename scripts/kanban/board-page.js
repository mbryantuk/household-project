// The board page's move logic, extracted so it can be unit-tested (see
// tests/board-page.test.js). board.html keeps an inline copy of this function
// so the page stays a single self-contained file with no build step; keep the
// two in sync.
//
// `deps` lets tests inject fakes:
//   fetchMove(id, status) -> Promise<{ ok, json() }>  (the POST /api/move response)
//   load()                -> Promise<void>            (re-fetch + re-render the board)
//   showError(msg)        -> void                     (display an error inline)
function createMoveHandler({ fetchMove, load, showError }) {
  return async function move(id, status) {
    let errMsg = null;
    try {
      const res = await fetchMove(id, status);
      const body = await res.json();
      if (!body.ok) errMsg = body.error || 'Move failed';
    } catch (err) {
      errMsg = 'Move failed: ' + err.message;
    }
    // Re-render from the server so the UI never drifts, then re-apply the error:
    // load() clears the error banner on success, so the move error must be
    // shown *after* the re-render or the user never sees why the move failed.
    await load();
    if (errMsg) showError(errMsg);
  };
}

module.exports = { createMoveHandler };
