// Draws fresh instance sets with the kit's own generator, so the entry can be tested on far more
// than the one public practice set.
//
//   node tools/gen.mjs --kit <kit dir> [--sets 8] [--out tmp/sets]
//
// Each set is drawn from a made-up seed the same way the competition draws its own (one stream an
// instance, from sha256 of the seed, "instance" and the index), and is written as
// <out>/sNN/input/<id>/puzzle.txt with the reference/manifest.json the scorer and tools/eval.mjs
// read. The seeds here are not the competition's — only the draw is the same.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const kit = resolve(arg('kit', '../kit'));
const sets = Number(arg('sets', '8'));
const out = resolve(arg('out', 'tmp/sets'));
const from = Number(arg('from', '1'));

const { streamFor } = await import(join(kit, 'program/generator/rng.ts'));
const { generate } = await import(join(kit, 'program/generator/subject/generate.mjs'));

const sha = (s) => createHash('sha256').update(s).digest('hex');

for (let n = from; n < from + sets; n++) {
  const seed = sha('nonogram-solver-20261202/local/' + n);
  const dir = join(out, 's' + String(n).padStart(2, '0'));
  const instances = [];
  for (let k = 0; k < 10; k++) {
    const id = 'i' + String(k + 1).padStart(3, '0');
    const drawn = generate(streamFor(seed, 'instance', k), k);
    const text = drawn.files['puzzle.txt'];
    for (const side of ['input', 'reference']) {
      mkdirSync(join(dir, side, id), { recursive: true });
      writeFileSync(join(dir, side, id, 'puzzle.txt'), text);
    }
    instances.push({ id, files: [{ name: 'puzzle.txt', kind: 'text', sha256: sha(text) }], key: drawn.key });
  }
  writeFileSync(
    join(dir, 'reference', 'manifest.json'),
    JSON.stringify({ format: 'makefun/solver-home/manifest/v1', instances }) + '\n',
  );
  console.log(`${dir}  ${instances.map((i) => i.key.width + 'x' + i.key.height).join(' ')}`);
}
