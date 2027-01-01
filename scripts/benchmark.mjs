import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';
import { Chess } from 'chess.js';

const positions = [
  { name: 'Opening', moves: [], candidate: 'e2e4' },
  { name: 'Hanging queen', moves: ['d4', 'd5', 'Qd3', 'e6'], candidate: 'd3h7' },
  { name: 'Italian', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O'], candidate: 'c3c4' }
];

function startEngine() {
  const child = spawn(process.execPath, ['node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js']);
  const lines = createInterface({ input: child.stdout });
  child.stderr.resume();
  function command(input, done, onLine = () => {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { lines.off('line', receive); reject(Error('Engine timeout')); }, 20000);
      function receive(line) {
        onLine(line);
        if (done(line)) { clearTimeout(timer); lines.off('line', receive); resolve(line); }
      }
      lines.on('line', receive);
      child.stdin.write(input + '\n');
    });
  }
  async function search(fen, move, depth, ms) {
    child.stdin.write('position fen ' + fen + '\n');
    let score;
    const start = performance.now();
    await command('go depth ' + depth + ' movetime ' + ms + (move ? ' searchmoves ' + move : ''),
      line => line.startsWith('bestmove '), line => {
        if (!line.startsWith('info depth ') || /\b(lowerbound|upperbound)\b/.test(line)) return;
        const match = line.match(/\bscore (cp|mate) (-?\d+)/);
        if (match) score = match[1] === 'cp' ? Number(match[2]) :
          (Number(match[2]) > 0 ? 100000 - Number(match[2]) * 10 : -100000 - Number(match[2]) * 10);
      });
    return { ms: Math.round(performance.now() - start), score };
  }
  return { command, search, stop() { child.kill(); } };
}

const engine = startEngine();
try {
  await engine.command('uci', line => line === 'uciok');
  await engine.command('isready', line => line === 'readyok');
  const results = [];
  for (const position of positions) {
    const chess = new Chess();
    for (const move of position.moves) chess.move(move);
    for (const profile of [{ name: 'Previous', depth: 12, root: 900, move: 900 },
      { name: 'Fast', depth: 10, root: 100, move: 60 }]) {
      await engine.command('ucinewgame\nisready', line => line === 'readyok');
      const root = await engine.search(chess.fen(), '', profile.depth, profile.root);
      const candidate = await engine.search(chess.fen(), position.candidate, profile.depth, profile.move);
      results.push({ position: position.name, profile: profile.name, rootMs: root.ms,
        candidateMs: candidate.ms, totalMs: root.ms + candidate.ms, lossCp: Math.max(0, root.score - candidate.score) });
    }
  }
  console.table(results);
} finally { engine.stop(); }
