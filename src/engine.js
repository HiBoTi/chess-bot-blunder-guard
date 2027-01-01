const sessions = new Map();
const workerFile = 'stockfish-17.1-lite-single-03e3232.js';
const stale = () => new Error('Đã đổi vị trí.');

function close(session, error = stale()) {
  if (!session || session.closed) return;
  session.closed = true;
  session.fail?.(error);
  session.worker.terminate();
  for (const job of session.jobs) job.reject(error);
  session.jobs.length = 0;
}

function command(session, input, done, onLine, timeout = 15000) {
  return new Promise((resolve, reject) => {
    if (session.closed) { reject(stale()); return; }
    let timer;
    const finish = (error, value) => {
      clearTimeout(timer);
      session.worker.removeEventListener('message', receive);
      session.worker.removeEventListener('error', fail);
      session.fail = null;
      error ? reject(error) : resolve(value);
    };
    const fail = error => finish(error instanceof Error ? error : new Error('Không chạy được engine.'));
    const receive = event => {
      for (const line of String(event.data).split('\n')) {
        onLine?.(line);
        if (done(line)) { finish(null, line); break; }
      }
    };
    session.fail = fail;
    session.worker.addEventListener('message', receive);
    session.worker.addEventListener('error', fail);
    timer = setTimeout(() => fail(new Error('Engine quá thời gian chờ.')), timeout);
    session.worker.postMessage(input);
  });
}

async function evaluate(session, fen, move = '') {
  let score = null;
  session.worker.postMessage('position fen ' + fen);
  const go = 'go depth 10 movetime ' + (move ? 60 : 100) + (move ? ' searchmoves ' + move : '');
  session.searching = true;
  try {
    const best = await command(session, go, line => line.startsWith('bestmove '), line => {
      if (!line.startsWith('info depth ') || /\b(lowerbound|upperbound)\b/.test(line)) return;
      const m = line.match(/\bscore (cp|mate) (-?\d+)/);
      if (!m) return;
      const n = Number(m[2]);
      score = m[1] === 'cp' ? n : (n > 0 ? 100000 - n * 10 : -100000 - n * 10);
    });
    if (score === null) throw new Error('Engine chưa trả điểm đánh giá.');
    return { score, best: best.split(/\s+/)[1] };
  } finally { session.searching = false; }
}

function makeSession(fen, revision) {
  const session = { fen, revision, worker: new Worker(workerFile), cache: new Map(),
    jobs: [], closed: false, running: false, searching: false, root: null };
  session.ready = (async () => {
    await command(session, 'uci', line => line === 'uciok');
    await command(session, 'isready', line => line === 'readyok');
  })();
  session.ready.catch(() => {});
  return session;
}

function changePosition(session, fen, revision) {
  session.fen = fen;
  session.revision = revision;
  session.root = null;
  session.cache.clear();
  if (session.searching) session.worker.postMessage('stop');
  for (const job of session.jobs) job.reject(stale());
  session.jobs.length = 0;
}

// A requested move jumps ahead of background work. Searches already running
// finish within their short time budget before the next job starts.
async function pump(key, session) {
  if (session.running) return;
  session.running = true;
  try {
    await session.ready;
    while (!session.closed && session.jobs.length) {
      session.jobs.sort((a, b) => a.priority - b.priority);
      const job = session.jobs.shift();
      try {
        if (job.revision !== session.revision || !session.fen) throw stale();
        const fen = session.fen;
        if (!session.root) {
          const result = await evaluate(session, fen);
          if (job.revision !== session.revision) throw stale();
          session.root = result;
        }
        const scores = {};
        for (const move of job.moves) {
          if (!session.cache.has(move)) {
            const result = move === session.root.best ? session.root : await evaluate(session, fen, move);
            if (job.revision !== session.revision) throw stale();
            session.cache.set(move, result.score);
          }
          scores[move] = session.cache.get(move);
        }
        job.resolve({ ok: true, root: session.root.score, scores });
      } catch (error) {
        job.reject(error);
        if (job.revision === session.revision && !session.closed) throw error;
      }
    }
  } catch (error) {
    close(session, error);
    if (sessions.get(key) === session) sessions.delete(key);
  } finally { session.running = false; }
}

function analyze(message) {
  if (typeof message.fen !== 'string' || !/^[prnbqkPRNBQK1-8/]+ [wb] (?:-|[KQkq]+) (?:-|[a-h][36]) \d+ \d+$/.test(message.fen) ||
      !Number.isSafeInteger(message.revision) || !Array.isArray(message.moves) ||
      message.moves.length > 4 || message.moves.some(m => !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m))) {
    throw new Error('Vị trí không hợp lệ.');
  }
  let session = sessions.get(message.key);
  if (!session || session.closed) {
    session = makeSession(message.fen, message.revision);
    sessions.set(message.key, session);
  } else if (message.revision < session.revision) {
    throw stale();
  } else if (message.revision > session.revision) {
    changePosition(session, message.fen, message.revision);
  } else if (session.fen !== message.fen) {
    throw stale();
  }
  return new Promise((resolve, reject) => {
    session.jobs.push({ revision: message.revision, moves: message.moves,
      priority: [0, 1, 2].includes(message.priority) ? message.priority : 0, resolve, reject });
    pump(message.key, session);
  });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'engine' || sender.id !== chrome.runtime.id) return;
  if (message.action === 'stop' || message.action === 'stopTab') {
    for (const [key, session] of sessions) {
      if (key === message.key || (message.action === 'stopTab' && key.startsWith(message.tabId + ':'))) {
        close(session); sessions.delete(key);
      }
    }
    reply({ ok: true });
    return;
  }
  if (message.action === 'pause') {
    const session = sessions.get(message.key);
    if (session && Number.isSafeInteger(message.revision) && message.revision > session.revision) {
      changePosition(session, null, message.revision);
    }
    reply({ ok: true });
    return;
  }
  if (message.action !== 'analyze') return;
  Promise.resolve().then(() => analyze(message)).then(reply,
    error => reply({ ok: false, error: String(error.message || error) }));
  return true;
});
