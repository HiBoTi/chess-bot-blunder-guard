import { build } from 'esbuild';
import { mkdir, copyFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

await mkdir('dist', { recursive: true });
await build({ entryPoints: ['src/content.js'], outfile: 'dist/content.js', bundle: true,
  format: 'iife', platform: 'browser', target: 'chrome116' });
for (const file of ['manifest.json', 'src/background.js', 'src/paths.js', 'src/engine.html', 'src/engine.js']) {
  await copyFile(file, join('dist', file.split('/').at(-1)));
}
const stockfish = 'node_modules/stockfish';
for (const file of await readdir(join(stockfish, 'src'))) {
  if (/^stockfish-17\.1-lite-single-[0-9a-f]+\.(js|wasm)$/.test(file)) {
    await copyFile(join(stockfish, 'src', file), join('dist', file));
  }
}
await copyFile(join(stockfish, 'Copying.txt'), 'dist/Stockfish-Copying.txt');
await copyFile(join(stockfish, 'AUTHORS'), 'dist/Stockfish-AUTHORS.txt');
await copyFile('node_modules/chess.js/LICENSE', 'dist/chess.js-LICENSE.txt');
