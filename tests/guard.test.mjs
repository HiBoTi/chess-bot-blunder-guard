import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import vm from 'node:vm';
import { Chess } from 'chess.js';
import { isComputerGamePath } from '../src/paths.js';

test('recognizes bot games during play and after the game', () => {
  for (const path of ['/play/computer/Maria-BOT', '/play/computer/group/creators/Example-BOT',
    '/game/computer/3515391092']) assert.equal(isComputerGamePath(path), true, path);
  for (const path of ['/play/online', '/game/live/123', '/analysis', '/game/daily/123']) {
    assert.equal(isComputerGamePath(path), false, path);
  }
});

// Adapt the real Stockfish command line to the browser Worker interface.
class EngineWorker {
  constructor() {
    this.listeners = { message: new Set(), error: new Set() };
    this.child = spawn(process.execPath, ['node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'],
      { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.child.stdout }).on('line', data => {
      for (const fn of this.listeners.message) fn({ data });
    });
    this.child.on('error', error => {
      for (const fn of this.listeners.error) fn(error);
    });
    this.child.stderr.resume();
  }
  addEventListener(type, fn) { this.listeners[type].add(fn); }
  removeEventListener(type, fn) { this.listeners[type].delete(fn); }
  postMessage(message) { this.child.stdin.write(message + '\n'); }
  terminate() { this.child.kill(); }
}

test('evaluates a stalemate as a blunder compared with mate', { timeout: 30000 }, async () => {
  let listener;
  const chrome = { runtime: { id: 'local', onMessage: { addListener(fn) { listener = fn; } } } };
  const source = await readFile('src/engine.js', 'utf8');
  vm.runInNewContext(source, { chrome, Worker: EngineWorker, setTimeout, clearTimeout });
  const send = message => new Promise(resolve => listener({ target: 'engine', key: '1:doc', ...message },
    { id: 'local' }, resolve));
  try {
    const result = await send({ action: 'analyze', revision: 1,
      fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', moves: ['f7e6'] });
    assert.equal(result.ok, true, result.error);
    assert.ok(result.root - result.scores.f7e6 >= 200);
  } finally {
    await send({ action: 'stop' });
  }
});

test('blocks a blunder and permits a checked drag on the bot page', async () => {
  const listeners = new Map();
  const rect = { left: 0, top: 0, right: 800, bottom: 800, width: 800, height: 800 };
  const pieces = new Chess().board().flat().filter(Boolean).map(piece => {
    const file = 'abcdefgh'.indexOf(piece.square[0]) + 1, rank = Number(piece.square[1]);
    return { classList: ['piece', piece.color + piece.type, 'square-' + file + rank],
      getBoundingClientRect: () => ({ left: (file - 1) * 100, top: (8 - rank) * 100, width: 100, height: 100 }) };
  });
  const board = { getBoundingClientRect: () => rect, querySelectorAll: () => pieces,
    querySelector: () => pieces[0], contains: () => false };
  const element = { addEventListener() {}, textContent: '' };
  const shadow = { getElementById: () => element };
  const panel = { style: {}, attachShadow: () => shadow, remove() {} };
  const document = { body: { appendChild() {} }, documentElement: {},
    createElement: () => panel, querySelectorAll: () => [board] };
  const window = { addEventListener(type, fn) { listeners.set(type, fn); } };
  const chrome = { storage: { local: { get: async () => ({ enabled: true, threshold: 200 }), set() {} } },
    runtime: { sendMessage: async message => {
      if (message.priority > 0) return new Promise(() => {});
      return { ok: true, root: 0,
        scores: Object.fromEntries((message.moves || []).map(move => [move, move === 'e2e4' ? -300 : -20])) };
    } } };
  class InputEvent { constructor(type, options) { Object.assign(this, options); this.type = type; } }
  const source = await readFile('dist/content.js', 'utf8');
  vm.runInNewContext(source, { window, document, chrome, location: { pathname: '/play/computer/Maria-BOT' },
    setInterval() {}, setTimeout() { return 1; }, PointerEvent: InputEvent, MouseEvent: InputEvent });
  await new Promise(resolve => setImmediate(resolve));
  function pointer(type, square) {
    const file = 'abcdefgh'.indexOf(square[0]), rank = Number(square[1]);
    const event = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse',
      clientX: file * 100 + 50, clientY: (8 - rank) * 100 + 50, target: { dispatchEvent() {} },
      composedPath: () => [board], preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
    listeners.get(type)(event);
    return !!event.prevented;
  }
  assert.equal(pointer('pointerdown', 'e2'), false);
  assert.equal(pointer('pointerup', 'e2'), false);
  assert.equal(pointer('pointerdown', 'e4'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pointer('pointerdown', 'e4'), true, 'the evaluated blunder remains blocked');
  assert.equal(pointer('pointerdown', 'd2'), false);
  assert.equal(pointer('pointerup', 'd4'), true, 'an unchecked drag is stopped');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pointer('pointerdown', 'd2'), false);
  assert.equal(pointer('pointerup', 'd4'), false, 'the checked drag is allowed');
});
