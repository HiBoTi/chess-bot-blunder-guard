import { Chess } from 'chess.js';
import { isComputerGamePath } from './paths.js';

const initial = new Chess().fen();
const placementOf = fen => fen.split(' ')[0];
let enabled = true, threshold = 200;
let board = null, flipped = null, route = '', fen = initial, history = [initial];
let synced = false, revision = 0, selected = null, press = null, blocked = false;
let root = null, rootPending = false, scores = new Map(), pending = new Map(), failure = '';
let warmedRevision = -1, observedBoard = null, observer = null, scanTimer = null;
let notice = '', noticeUntil = 0, panel, statusEl, toggleEl, thresholdEl;
let lastMismatch = '', mismatchSince = 0, failedPlacement = '';
const nativeEvents = new WeakSet();
const computerPath = () => isComputerGamePath(location.pathname);
const send = message => chrome.runtime.sendMessage({ target: 'background', ...message });

function tell(message) {
  notice = message;
  noticeUntil = Date.now() + 4500;
  render();
}

function createPanel() {
  if (panel || !document.body) return;
  panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;';
  const shadow = panel.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<style>' +
    ':host{all:initial} .box{font:14px/1.4 system-ui,sans-serif;background:#20252c;color:#fff;padding:12px 14px;border-radius:10px;box-shadow:0 3px 16px #0005;width:255px;box-sizing:border-box}' +
    'strong{font-size:15px} label{display:flex;align-items:center;gap:7px;margin-top:8px} select,button{font:inherit;border-radius:5px;padding:3px 6px} select{margin-left:auto} button{cursor:pointer;margin-top:8px} p{margin:8px 0 0;color:#c8d5e3;font-size:13px;overflow-wrap:anywhere}' +
    '</style><div class="box"><strong>Blunder Guard · đấu máy</strong>' +
    '<label><input type="checkbox" id="enabled"> Bật chặn blunder</label>' +
    '<label>Ngưỡng mất điểm <select id="threshold"><option value="100">1,0</option><option value="200">2,0</option><option value="300">3,0</option><option value="500">5,0</option></select></label>' +
    '<p id="status" role="status" aria-live="polite"></p><button id="retry">Thử lại</button></div>';
  document.body.appendChild(panel);
  statusEl = shadow.getElementById('status');
  toggleEl = shadow.getElementById('enabled');
  thresholdEl = shadow.getElementById('threshold');
  toggleEl.addEventListener('change', () => {
    enabled = toggleEl.checked;
    chrome.storage.local.set({ enabled });
    selected = null; press = null; blocked = false;
    resetAnalysis();
    if (!enabled) send({ action: 'stop' }).catch(() => {});
    scan();
    if (enabled) prefetch();
  });
  thresholdEl.addEventListener('change', () => {
    threshold = Number(thresholdEl.value);
    chrome.storage.local.set({ threshold });
    tell('Đã đổi ngưỡng chặn.');
  });
  shadow.getElementById('retry').addEventListener('click', () => {
    resetAnalysis(); noticeUntil = 0; scan(); prefetch();
  });
}

function render() {
  if (!panel) return;
  toggleEl.checked = enabled;
  thresholdEl.value = String(threshold);
  let message = !enabled ? 'Đã tắt.' :
    !synced ? 'Chưa đồng bộ bàn. Hãy bắt đầu ván đấu máy mới nếu vừa tải lại trang.' :
    failure ? 'Lỗi: ' + failure :
    !isOurTurn() ? 'Chờ máy đi.' :
    root === null ? 'Đang khởi động và phân tích…' :
    'Sẵn sàng. Có thể bấm hoặc kéo thả quân.';
  if (Date.now() < noticeUntil) message = notice;
  if (statusEl.textContent !== message) statusEl.textContent = message;
}

function resetAnalysis() {
  revision++;
  root = null; rootPending = false; scores = new Map(); pending = new Map(); failure = '';
}

function readBoard(element) {
  const rect = element.getBoundingClientRect();
  if (rect.width < 100 || rect.height < 100) return null;
  const squares = new Map();
  let whiteFit = 0, blackFit = 0, count = 0;
  for (const piece of element.querySelectorAll('.piece')) {
    const classes = [...piece.classList];
    const p = classes.find(c => /^[wb][prnbqk]$/.test(c));
    const s = classes.map(c => c.match(/^square-([1-8])([1-8])$/)).find(Boolean);
    if (!p || !s) continue;
    const file = Number(s[1]), rank = Number(s[2]), square = 'abcdefgh'[file - 1] + rank;
    if (squares.has(square)) return null;
    squares.set(square, p[0] === 'w' ? p[1].toUpperCase() : p[1]);
    const r = piece.getBoundingClientRect();
    const x = Math.floor((r.left + r.width / 2 - rect.left) * 8 / rect.width);
    const y = Math.floor((r.top + r.height / 2 - rect.top) * 8 / rect.height);
    if (x === file - 1 && y === 8 - rank) whiteFit++;
    if (x === 8 - file && y === rank - 1) blackFit++;
    count++;
  }
  if (count < 2 || count > 32 || ![...squares.values()].includes('K') ||
      ![...squares.values()].includes('k') || Math.max(whiteFit, blackFit) < count * 0.7) return null;
  const ranks = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = '', empty = 0;
    for (const file of 'abcdefgh') {
      const p = squares.get(file + rank);
      if (!p) empty++;
      else { if (empty) row += empty; empty = 0; row += p; }
    }
    if (empty) row += empty;
    ranks.push(row);
  }
  return { placement: ranks.join('/'), flipped: blackFit > whiteFit };
}

function findBoard() {
  for (const element of document.querySelectorAll('wc-chess-board, chess-board')) {
    const r = element.getBoundingClientRect();
    if (r.width >= 100 && r.height >= 100 && element.querySelector('.piece')) return element;
  }
  return null;
}

// Recover actual game state by legal moves, preserving castling and en passant rights.
function reconcile(placement) {
  if (placementOf(fen) === placement) return true;
  for (let i = history.length - 1; i >= 0; i--) {
    if (placementOf(history[i]) === placement) {
      fen = history[i]; history = history.slice(0, i + 1); return true;
    }
  }
  if (placementOf(initial) === placement) { fen = initial; history = [initial]; return true; }
  const found = [];
  function visit(start, path, depth) {
    const c = new Chess(start);
    for (const move of c.moves({ verbose: true })) {
      const next = new Chess(start);
      next.move(move);
      const nextFen = next.fen(), nextPath = [...path, nextFen];
      if (placementOf(nextFen) === placement) found.push(nextPath);
      else if (depth > 1) visit(nextFen, nextPath, depth - 1);
    }
  }
  visit(fen, [], 2);
  if (found.length !== 1) return false;
  history.push(...found[0]);
  fen = found[0].at(-1);
  return true;
}

function isOurTurn() {
  return synced && flipped !== null && fen.split(' ')[1] === (flipped ? 'b' : 'w');
}

function request(moves = [], priority = 0) {
  const rev = revision, position = fen;
  return send({ action: 'analyze', revision: rev, fen: position, moves, priority }).then(result => {
    if (rev !== revision || position !== fen) return;
    if (!result?.ok) throw new Error(result?.error || 'Không nhận được phản hồi từ engine.');
    root = result.root;
    for (const [move, score] of Object.entries(result.scores)) scores.set(move, score);
    failure = '';
  }).catch(error => {
    if (rev === revision) failure = String(error.message || error);
  }).finally(() => { if (rev === revision) render(); });
}

function queueMove(move, priority) {
  if (scores.has(move) || (pending.has(move) && pending.get(move) <= priority)) return;
  const rev = revision;
  pending.set(move, priority);
  request([move], priority).finally(() => {
    if (rev === revision && pending.get(move) === priority) pending.delete(move);
  });
}

function warmPosition() {
  if (!enabled || !isOurTurn() || root === null || warmedRevision === revision) return;
  warmedRevision = revision;
  for (const move of new Chess(fen).moves({ verbose: true })) {
    queueMove(move.from + move.to + (move.promotion || ''), 2);
  }
}

function prioritizePiece(square) {
  if (!synced || !isOurTurn()) return;
  for (const move of new Chess(fen).moves({ square, verbose: true })) {
    queueMove(move.from + move.to + (move.promotion || ''), 1);
  }
}

function prefetch() {
  if (!enabled || !synced || !isOurTurn() || failure || rootPending) return;
  if (root !== null) { warmPosition(); return; }
  if (new Chess(fen).isGameOver()) return;
  const rev = revision;
  rootPending = true;
  request().finally(() => {
    if (rev === revision) { rootPending = false; warmPosition(); }
  });
}

function scheduleScan(delay = 25) {
  if (scanTimer !== null) return;
  scanTimer = setTimeout(() => { scanTimer = null; scan(); }, delay);
}

function watchBoard(next) {
  if (observedBoard === next) return;
  observer?.disconnect();
  observedBoard = next;
  if (!next || typeof MutationObserver === 'undefined') return;
  observer = new MutationObserver(() => scheduleScan());
  observer.observe(next, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
}

function leave() {
  if (route) send({ action: 'stop' }).catch(() => {});
  route = ''; board = null; flipped = null; synced = false;
  selected = null; press = null; blocked = false;
  fen = initial; history = [initial]; lastMismatch = ''; failedPlacement = ''; noticeUntil = 0;
  resetAnalysis();
  watchBoard(null);
  panel?.remove(); panel = null;
}

function scan() {
  if (!computerPath()) { if (route || panel) leave(); return; }
  const currentRoute = location.pathname;
  if (route && route !== currentRoute) leave();
  route = currentRoute;
  const nextBoard = findBoard();
  watchBoard(nextBoard);
  if (!nextBoard) {
    board = null; synced = false; selected = null;
    panel?.remove(); panel = null;
    return;
  }
  board = nextBoard;
  createPanel();
  if (press) { render(); return; }
  const reading = readBoard(board);
  if (!reading) { synced = false; render(); return; }
  flipped = reading.flipped;
  if (placementOf(fen) === reading.placement) {
    const wasSynced = synced;
    synced = true; lastMismatch = ''; failedPlacement = '';
    if (!wasSynced) prefetch();
    render(); return;
  }
  synced = false;
  if (lastMismatch !== reading.placement) {
    lastMismatch = reading.placement; mismatchSince = Date.now(); failedPlacement = '';
  }
  // Wait for piece animations to settle before searching legal transitions.
  if (Date.now() - mismatchSince < 40) { scheduleScan(45); render(); return; }
  if (failedPlacement === reading.placement) { render(); return; }
  if (reconcile(reading.placement)) {
    synced = true; selected = null; lastMismatch = '';
    resetAnalysis();
    if (isOurTurn()) prefetch();
    else if (enabled) send({ action: 'pause', revision }).catch(() => {});
  } else failedPlacement = reading.placement;
  render();
}

function squareAt(x, y) {
  if (!board || flipped === null) return null;
  const r = board.getBoundingClientRect();
  const col = Math.floor((x - r.left) * 8 / r.width);
  const row = Math.floor((y - r.top) * 8 / r.height);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return 'abcdefgh'[flipped ? 7 - col : col] + (flipped ? row + 1 : 8 - row);
}

function stop(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function active() { return enabled && computerPath() && !!board && !!panel; }
function boardHit(event) {
  if (!board) return false;
  const r = board.getBoundingClientRect();
  return event.clientX >= r.left && event.clientX < r.right &&
    event.clientY >= r.top && event.clientY < r.bottom;
}

function checkMove(from, to) {
  const c = new Chess(fen);
  const moves = c.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!moves.length) return false;
  const uci = moves.map(m => m.from + m.to + (m.promotion || ''));
  const missing = uci.filter(m => !scores.has(m));
  if (root === null || uci.some(m => !scores.has(m))) {
    if (failure) { tell('Engine gặp lỗi. Bấm Thử lại.'); return true; }
    for (const move of missing) queueMove(move, 0);
    tell('Đã chặn tạm để phân tích. Bấm lại ô đích khi sẵn sàng.');
    return true;
  }
  // For promotion, allow only if every possible choice passes the threshold.
  const loss = Math.max(...uci.map(m => Math.max(0, root - scores.get(m))));
  if (loss >= threshold) {
    tell(uci.length > 1 ? 'Chặn: ít nhất một lựa chọn phong cấp vượt ngưỡng.' :
      'Blunder bị chặn: mất khoảng ' + (loss / 100).toFixed(1) + ' điểm.');
    return true;
  }
  return false;
}

window.addEventListener('pointerdown', event => {
  if (nativeEvents.has(event)) return;
  blocked = false; press = null;
  if (event.composedPath().includes(panel)) return;
  if (!active() || !boardHit(event)) return;
  if (event.button !== 0 || !event.isPrimary) { blocked = true; stop(event); return; }
  // Check the visible position again at the point of input.
  const reading = readBoard(board);
  if (!synced || !reading || reading.placement !== placementOf(fen) || reading.flipped !== flipped || !isOurTurn()) {
    blocked = true; stop(event); tell('Đợi bàn đồng bộ và đến lượt bạn.'); return;
  }
  const square = squareAt(event.clientX, event.clientY);
  const c = new Chess(fen), piece = c.get(square);
  if (selected && selected !== square) {
    const legal = c.moves({ square: selected, verbose: true }).some(m => m.to === square);
    if (legal) {
      if (checkMove(selected, square)) { blocked = true; stop(event); return; }
      selected = null;
      press = { square, from: null, target: event.target, id: event.pointerId };
      return;
    }
  }
  if (piece && piece.color === c.turn()) {
    selected = square;
    press = { square, from: square, target: event.target, id: event.pointerId };
    prioritizePiece(square);
  } else {
    blocked = true; stop(event);
  }
}, true);

// Check a drag before Chess.com receives the release event.
window.addEventListener('pointerup', event => {
  if (nativeEvents.has(event)) return;
  if (blocked && active()) { stop(event); return; }
  if (!press || !active() || event.pointerId !== press.id) return;
  const p = press; press = null;
  scheduleScan();
  const to = squareAt(event.clientX, event.clientY);
  if (to !== p.square) {
    if (p.from && to && synced && isOurTurn() && checkMove(p.from, to) === false &&
        new Chess(fen).moves({ square: p.from, verbose: true }).some(m => m.to === to)) {
      selected = null;
      return;
    }
    blocked = true; selected = null; stop(event);
    const rect = board.getBoundingClientRect();
    const file = 'abcdefgh'.indexOf(p.square[0]), rank = Number(p.square[1]);
    const x = rect.left + ((flipped ? 7 - file : file) + 0.5) * rect.width / 8;
    const y = rect.top + ((flipped ? rank - 1 : 8 - rank) + 0.5) * rect.height / 8;
    for (const e of [
      new PointerEvent('pointerup', { bubbles: true, pointerId: p.id, pointerType: event.pointerType,
        isPrimary: true, button: 0, clientX: x, clientY: y }),
      new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x, clientY: y })
    ]) { nativeEvents.add(e); p.target.dispatchEvent(e); }
    if (!notice || Date.now() >= noticeUntil) tell('Không thể đi đến ô này.');
  }
}, true);
for (const type of ['mousedown', 'mouseup', 'click', 'touchstart', 'touchmove', 'touchend', 'mousemove']) {
  window.addEventListener(type, event => {
    if (nativeEvents.has(event) || !active()) return;
    if (blocked) stop(event);
  }, { capture: true, passive: false });
}
window.addEventListener('pointercancel', () => { press = null; selected = null; }, true);
window.addEventListener('blur', () => { press = null; selected = null; blocked = false; });
window.addEventListener('keydown', event => {
  if (!active() || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      !/^[a-h1-8]$/i.test(event.key) && !['Enter', ' '].includes(event.key)) return;
  const target = event.target;
  if (target === document.body || target === document.documentElement || board.contains(target)) {
    stop(event); tell('Dùng chuột để chọn quân và ô đích khi bật chặn.');
  }
}, true);

chrome.storage.local.get({ enabled: true, threshold: 200 }).then(prefs => {
  enabled = prefs.enabled;
  if ([100, 200, 300, 500].includes(prefs.threshold)) threshold = prefs.threshold;
  scan();
});
setInterval(scan, 250);
window.addEventListener('pagehide', () => { if (route) send({ action: 'stop' }).catch(() => {}); });
