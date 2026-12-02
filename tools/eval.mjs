// Runs main.ts over a set of instances and scores every answer with the kit's own checker.
//
//   node tools/eval.mjs --kit <kit dir> [--set <dir with input/ and reference/>] [--out <dir>]
//
// The default set is the kit's practice/. Prints one line an instance (points and the detail the
// checker gives), then the score the scorer would record and the wall time of the whole run against
// the 60 s budget. The wall time is this tool's measurement of one execution; the entry itself never
// reads a clock.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const kit = resolve(arg('kit', '../kit'));
const set = resolve(arg('set', join(kit, 'practice')));
const out = resolve(arg('out', 'tmp/out'));
const entry = resolve(arg('entry', 'main.ts'));

const { points } = await import(join(kit, 'program/scorer/checker/check.mjs'));

const inputDir = join(set, 'input');
const refDir = join(set, 'reference');
const manifest = JSON.parse(readFileSync(join(refDir, 'manifest.json'), 'utf8'));
const keys = new Map(manifest.instances.map((i) => [i.id, i.key]));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const started = process.hrtime.bigint();
execFileSync(process.execPath, [entry], {
  env: { ...process.env, MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: out },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const wall = Number(process.hrtime.bigint() - started) / 1e9;

let total = 0;
let answered = 0;
const ids = readdirSync(inputDir).sort();
for (const id of ids) {
  const files = { 'puzzle.txt': readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8') };
  const path = join(out, id, 'solution.txt');
  if (!existsSync(path)) {
    console.log(`${id}  MISSING`);
    continue;
  }
  const r = points(files, keys.get(id), { 'solution.txt': readFileSync(path, 'utf8') });
  total += r.points;
  if (r.valid) answered++;
  const size = files['puzzle.txt'].split('\n')[0];
  console.log(`${id}  ${String(r.points).padStart(4)}  ${size.padEnd(7)}  ${r.detail}`);
}

const score = Math.round((total / ids.length) * 1000);
console.log(`score ${score} / 1000000   solved ${total / 1000}/${ids.length}   answered ${answered}/${ids.length}`);
console.log(`wall ${wall.toFixed(2)} s / 60 s budget${wall > 20 ? '  OVER THE 20 s TARGET' : ''}`);
if (total / 1000 !== ids.length) process.exitCode = 1;
