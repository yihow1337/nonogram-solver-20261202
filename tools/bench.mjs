// Benchmarks one engine of main.ts on a set of puzzle.txt files, reporting work and wall time.
//
//   node tools/bench.mjs --engine search|exact --allow <ops> --dir <dir of instance dirs> [--only i005]
//
// main.ts is imported, not spawned, so the engines can be driven directly; it finds no instance to
// answer because MAKEFUN_INPUT_DIR is pointed at an empty directory first, so importing it is inert.

import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

mkdirSync('tmp/empty', { recursive: true });
process.env.MAKEFUN_INPUT_DIR = 'tmp/empty';
process.env.MAKEFUN_OUTPUT_DIR = 'tmp/empty';
const { parsePuzzle, makeSolver, makeSearch, makeSeq } = await import(resolve('main.ts'));
const engines = { exact: makeSolver, search: makeSearch, seq: makeSeq };

const engine = arg('engine', 'search');
const allow = Number(arg('allow', '20000000'));
const dir = resolve(arg('dir', '../kit/practice/input'));
const only = arg('only', '');
const seed = Number(arg('seed', '1'));
const noise = Number(arg('noise', '20'));

let solved = 0;
let count = 0;
let wallAll = 0;
for (const id of readdirSync(dir).sort()) {
  if (only && id !== only) continue;
  let text;
  try {
    text = readFileSync(join(dir, id, 'puzzle.txt'), 'utf8');
  } catch {
    continue;
  }
  const p = parsePuzzle(text);
  const s = engines[engine](p);
  const t0 = process.hrtime.bigint();
  const restarts = Number(arg('restarts', '1'));
  let r = 0;
  for (let n = 0; n < restarts && r !== 1; n++) {
    r =
      engine === 'seq'
        ? s.run(allow, seed + n * 7919, noise, Number(arg('hand', '4')), Number(arg('ex', '3000000')))
        : s.run(allow, seed + n * 7919, n === 0 && noise === 0 ? 0 : noise);
  }
  const wall = Number(process.hrtime.bigint() - t0) / 1e9;
  wallAll += wall;
  count++;
  if (r === 1) solved++;
  const extra = engine === 'search' ? 'cost=' + s.cost() : s.stats();
  console.log(
    `${id} ${String(p.w).padStart(2)}x${String(p.h).padStart(2)} ${r === 1 ? 'SOLVED' : r === 0 ? 'budget' : 'UNSAT '}` +
      ` work=${s.spent()} wall=${wall.toFixed(2)}s ${extra}`,
  );
}
console.log(`solved ${solved}/${count}  wall ${wallAll.toFixed(2)}s`);
