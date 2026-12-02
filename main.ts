// nonogram-solver-01-run-20261202 — an exact nonogram solver.
//
// Reads /input/<id>/puzzle.txt and writes /output/<id>/solution.txt (see NOTES.md for the format,
// for the algorithms and for what each of them is measured to be worth).
//
// Engine 1, below, is the exact solver and the one the score comes from: a line solver that settles
// every cell forced by all placements of a clue, queue-driven propagation over the W + H lines with
// a trail of changed cells so a search node costs only what it changed, and an iterative
// depth-first search branching on the most constrained intersection. Engines 2 and 3 follow, for
// the large low-density tiers where a single line has ~10^8 consistent arrangements and so line
// solving settles nothing at all; they take turns with engine 1 in the later rounds.
//
// Every cutoff counts automaton transitions, never the clock, so two executions do identical work
// and write identical bytes on any machine, fast or slow.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILL = 1;
const GAP = 2;

// The budget. The unit is one automaton transition, counted (never timed), so both executions do
// exactly the same work and write the same bytes whatever the machine. About 150 million of them go
// by a second here; the grader's sandbox is slower, and RULES asks for the slowest execution to sit
// near a third of the 60 s wall, so the whole set is held to a few seconds of local time.
const TOTAL_OPS = 1_100_000_000;
/** What one instance may spend before any of them gets a second look. */
const FIRST_OPS = 40_000_000;
/** One slice of a later round, so a lucky short attempt is tried before a long one. */
const ROUND_OPS = 120_000_000;

type Puzzle = { w: number; h: number; clues: Int32Array[] };

/** puzzle.txt -> {w, h, clues}: clues[0..h-1] the rows top to bottom, clues[h..h+w-1] the columns. */
export function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const head = lines[0].trim().split(/\s+/);
  const w = Number(head[0]);
  const h = Number(head[1]);
  const clues: Int32Array[] = [];
  for (let i = 0; i < w + h; i++) {
    const raw = (lines[1 + i] ?? '').trim();
    const parts = raw === '' || raw === '0' ? [] : raw.split(/\s+/).map(Number);
    clues.push(Int32Array.from(parts));
  }
  return { w, h, clues };
}

export function makeSolver(p: Puzzle) {
  const W = p.w;
  const H = p.h;
  const N = W * H;
  const NL = W + H;
  const clues = p.clues;

  // Line li: cells base[li] + q * step[li] for q in [0, len[li]). Rows are 0..H-1, columns H..H+W-1.
  const len = new Int32Array(NL);
  const base = new Int32Array(NL);
  const step = new Int32Array(NL);
  for (let y = 0; y < H; y++) {
    len[y] = W;
    base[y] = y * W;
    step[y] = 1;
  }
  for (let x = 0; x < W; x++) {
    len[H + x] = H;
    base[H + x] = x;
    step[H + x] = W;
  }

  const maxL = W > H ? W : H;
  let maxK = 1;
  for (let li = 0; li < NL; li++) if (clues[li].length > maxK) maxK = clues[li].length;
  const S = maxL + 1;
  const fwd = new Uint8Array((maxK + 1) * S);
  const bwd = new Uint8Array((maxK + 1) * S);
  const buf = new Uint8Array(maxL);
  const eC = new Int32Array(maxL + 1);
  const fC = new Int32Array(maxL + 1);
  const cover = new Int32Array(maxL + 2);

  const cell = new Uint8Array(N);
  const unk = new Int32Array(NL); // unknown cells left in each line
  const queue = new Int32Array(NL);
  const inQ = new Uint8Array(NL);
  const trail = new Int32Array(N);
  const stCell = new Int32Array(N + 1);
  const stVal = new Uint8Array(N + 1);
  const stFlipped = new Uint8Array(N + 1);
  const stMark = new Int32Array(N + 1);

  let unkTotal = 0;
  let qh = 0;
  let qt = 0;
  let qn = 0;
  let tl = 0;
  let work = 0;
  let ops = 0;
  let cap = 0;
  let over = false;
  let rngState = 0;
  let nodes = 0;
  let backs = 0;
  let afterLines = 0;

  function reset(pre: Uint8Array | null): void {
    cell.fill(UNKNOWN);
    for (let li = 0; li < NL; li++) unk[li] = len[li];
    unkTotal = N;
    if (pre) {
      for (let i = 0; i < N; i++) {
        const v = pre[i];
        if (v === UNKNOWN) continue;
        cell[i] = v;
        unkTotal--;
        const y = (i / W) | 0;
        unk[y]--;
        unk[H + (i - y * W)]--;
      }
    }
    inQ.fill(0);
    qh = 0;
    qt = 0;
    qn = 0;
    tl = 0;
    over = false;
    for (let li = 0; li < NL; li++) {
      queue[qt++] = li;
      inQ[li] = 1;
    }
    qt = qt === NL ? 0 : qt;
    qn = NL;
  }

  function push(li: number): void {
    if (inQ[li]) return;
    inQ[li] = 1;
    queue[qt] = li;
    qt = qt + 1 === NL ? 0 : qt + 1;
    qn++;
  }

  function clearQueue(): void {
    while (qn > 0) {
      inQ[queue[qh]] = 0;
      qh = qh + 1 === NL ? 0 : qh + 1;
      qn--;
    }
    qh = 0;
    qt = 0;
  }

  /** A line with no unknown cell left, checked straight against its clue. */
  function checkLine(li: number): boolean {
    const L = len[li];
    const st = step[li];
    const cl = clues[li];
    const k = cl.length;
    let j = 0;
    let run = 0;
    for (let q = 0, i = base[li]; q < L; q++, i += st) {
      if (cell[i] === FILL) run++;
      else if (run > 0) {
        if (j >= k || cl[j] !== run) return false;
        j++;
        run = 0;
      }
    }
    if (run > 0) {
      if (j >= k || cl[j] !== run) return false;
      j++;
    }
    return j === k;
  }

  /** Settles every forced cell of line li. -1 on a contradiction, else the number of cells settled. */
  function lineSolve(li: number): number {
    if (unk[li] === 0) return checkLine(li) ? 0 : -1;
    work++;
    ops += (clues[li].length + 2) * (len[li] + 1) * 3;
    const L = len[li];
    const b = base[li];
    const st = step[li];
    const cl = clues[li];
    const k = cl.length;

    for (let q = 0, i = b; q < L; q++, i += st) buf[q] = cell[i];
    eC[0] = 0;
    fC[0] = 0;
    for (let q = 0; q < L; q++) {
      const v = buf[q];
      eC[q + 1] = eC[q] + (v === GAP ? 1 : 0);
      fC[q + 1] = fC[q] + (v === FILL ? 1 : 0);
    }

    for (let i = 0; i <= L; i++) fwd[i] = fC[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const o = j * S;
      const o1 = o - S;
      const bl = cl[j - 1];
      fwd[o] = 0;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[o + i - 1] === 1 && buf[i - 1] !== FILL;
        if (!ok) {
          const s = i - bl;
          if (s >= 0 && eC[i] === eC[s]) {
            ok = j === 1 ? fC[s] === 0 : s >= 1 && buf[s - 1] !== FILL && fwd[o1 + s - 1] === 1;
          }
        }
        fwd[o + i] = ok ? 1 : 0;
      }
    }
    const last = k * S;
    if (fwd[last + L] !== 1) return -1;

    const total = fC[L];
    for (let i = 0; i <= L; i++) bwd[last + i] = total === fC[i] ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const o = j * S;
      const o1 = o + S;
      const bl = cl[j];
      bwd[o + L] = 0;
      for (let i = L - 1; i >= 0; i--) {
        let ok = buf[i] !== FILL && bwd[o + i + 1] === 1;
        if (!ok) {
          const e = i + bl;
          if (e <= L && eC[e] === eC[i]) {
            ok = j === k - 1 ? bwd[last + e] === 1 : e < L && buf[e] !== FILL && bwd[o1 + e + 1] === 1;
          }
        }
        bwd[o + i] = ok ? 1 : 0;
      }
    }

    cover.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const o = j * S;
      const o1 = o + S;
      const bl = cl[j];
      const lim = L - bl;
      for (let s = 0; s <= lim; s++) {
        const e = s + bl;
        if (eC[e] !== eC[s]) continue;
        if (j === 0 ? fC[s] !== 0 : !(s >= 1 && buf[s - 1] !== FILL && fwd[o + s - 1] === 1)) continue;
        if (j === k - 1 ? bwd[last + e] !== 1 : !(e < L && buf[e] !== FILL && bwd[o1 + e + 1] === 1)) continue;
        cover[s]++;
        cover[e]--;
      }
    }

    const cross = li < H ? H : 0;
    let settled = 0;
    let run = 0;
    for (let q = 0; q < L; q++) {
      run += cover[q];
      if (buf[q] !== UNKNOWN) continue;
      let canGap = false;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * S + q] === 1 && bwd[j * S + q + 1] === 1) {
          canGap = true;
          break;
        }
      }
      const canFill = run > 0;
      if (canFill === canGap) {
        if (!canFill) return -1;
        continue;
      }
      const i = b + q * st;
      cell[i] = canFill ? FILL : GAP;
      trail[tl++] = i;
      unkTotal--;
      unk[li]--;
      unk[cross + q]--;
      push(cross + q);
      settled++;
    }
    return settled;
  }

  function assign(i: number, v: number): void {
    cell[i] = v;
    trail[tl++] = i;
    unkTotal--;
    const y = (i / W) | 0;
    unk[y]--;
    unk[H + (i - y * W)]--;
    push(y);
    push(H + (i - y * W));
  }

  function undoTo(mark: number): void {
    while (tl > mark) {
      const i = trail[--tl];
      cell[i] = UNKNOWN;
      unkTotal++;
      const y = (i / W) | 0;
      unk[y]++;
      unk[H + (i - y * W)]++;
    }
  }

  function propagate(): boolean {
    while (qn > 0) {
      const li = queue[qh];
      qh = qh + 1 === NL ? 0 : qh + 1;
      qn--;
      inQ[li] = 0;
      if (lineSolve(li) < 0) return false;
      if (ops > cap) {
        over = true;
        return false;
      }
    }
    return true;
  }

  function rnd(n: number): number {
    rngState = (Math.imul(rngState, 1103515245) + 12345) | 0;
    return ((rngState >>> 8) & 0x7fffff) % n;
  }

  /** The unknown cell of the line with fewest unknowns whose crossing line has fewest unknowns. */
  function branchCell(jitter: number): number {
    let bestLine = -1;
    let bestU = 1 << 30;
    for (let li = 0; li < NL; li++) {
      const u = unk[li];
      if (u === 0) continue;
      const score = jitter > 0 ? u * jitter + rnd(jitter) : u;
      if (score < bestU) {
        bestU = score;
        bestLine = li;
      }
    }
    const L = len[bestLine];
    const b = base[bestLine];
    const st = step[bestLine];
    const cross = bestLine < H ? H : 0;
    let bestIdx = -1;
    let bestC = 1 << 30;
    for (let q = 0; q < L; q++) {
      const i = b + q * st;
      if (cell[i] !== UNKNOWN) continue;
      const u = unk[cross + q];
      const score = jitter > 0 ? u * jitter + rnd(jitter) : u;
      if (score < bestC) {
        bestC = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  /** 1 solved (the grid is in `cell`), 0 out of budget, -1 no solution. */
  function run(allow: number, seed: number, jitter: number, pre: Uint8Array | null = null): number {
    cap = ops + allow;
    reset(pre);
    rngState = seed | 1;
    const flipFirst = jitter > 0;
    let sp = 0;
    for (;;) {
      if (propagate()) {
        if (sp === 0) afterLines = unkTotal;
        if (unkTotal === 0) return 1;
        nodes++;
        const i = branchCell(jitter);
        const v = flipFirst && rnd(4) === 0 ? GAP : FILL;
        stCell[sp] = i;
        stVal[sp] = v;
        stFlipped[sp] = 0;
        stMark[sp] = tl;
        sp++;
        assign(i, v);
        continue;
      }
      if (over) return 0;
      for (;;) {
        if (sp === 0) return -1;
        sp--;
        backs++;
        clearQueue();
        undoTo(stMark[sp]);
        if (stFlipped[sp]) continue;
        stFlipped[sp] = 1;
        const v = stVal[sp] === FILL ? GAP : FILL;
        stVal[sp] = v;
        sp++;
        assign(stCell[sp - 1], v);
        break;
      }
    }
  }

  function render(): string {
    const row = new Array<string>(W);
    const out = new Array<string>(H);
    for (let y = 0; y < H; y++) {
      const b = y * W;
      for (let x = 0; x < W; x++) row[x] = cell[b + x] === FILL ? '#' : '.';
      out[y] = row.join('');
    }
    return out.join('\n') + '\n';
  }

  return {
    run,
    render,
    spent: () => ops,
    stats: () => `lines=${work} nodes=${nodes} backs=${backs} afterLines=${afterLines}/${N} left=${unkTotal}`,
  };
}

// ---------------------------------------------------------------------------------------------
// Engine 2: best-response local search, for the big tiers.
//
// On a 60-wide line of density 0.5 a clue has ~10^8 consistent arrangements, so engine 1's
// propagation settles nothing there — but that same slack means the puzzle has astronomically many
// solutions, and the checker takes any one of them. So: hold every row at an exact arrangement of
// its clue and drive the columns' total "fewest flips to satisfy this clue" cost down to zero.
//
// A clue is read as a finite automaton over cell values: state `gap j` (j blocks done, in a gap)
// and state `block j,t` (t cells of block j laid). A line satisfies its clue exactly when a walk
// from `gap 0` ends in `gap k` or in the last cell of the last block. With a per-cell cost of
// emitting 0 and of emitting 1, one backward pass over the automaton gives the cheapest walk, and a
// forward pass as well gives, for every cell, the cheapest walk through each of its two values.
// For a column that is its flip distance with one cell forced, which is exactly the weight the row
// needs; and the row's cheapest walk under those weights is the row's best response — the
// arrangement of this row that leaves the smallest total column cost.

const INF = 1 << 28;

type Machine = { m: number; n0: Int32Array; n1: Int32Array; acc: Uint8Array };

/** The clue's automaton: n0/n1 the state after emitting an empty/filled cell, -1 where impossible. */
function machineOf(cl: Int32Array): Machine {
  const k = cl.length;
  let sum = 0;
  for (let j = 0; j < k; j++) sum += cl[j];
  const m = k + 1 + sum;
  const n0 = new Int32Array(m).fill(-1);
  const n1 = new Int32Array(m).fill(-1);
  const acc = new Uint8Array(m);
  const off = new Int32Array(k + 1);
  for (let j = 0; j < k; j++) off[j + 1] = off[j] + cl[j];
  const blk = (j: number, t: number) => k + 1 + off[j] + t - 1;
  for (let j = 0; j <= k; j++) {
    n0[j] = j;
    if (j < k) n1[j] = blk(j, 1);
  }
  for (let j = 0; j < k; j++) {
    for (let t = 1; t <= cl[j]; t++) {
      const s = blk(j, t);
      if (t < cl[j]) n1[s] = blk(j, t + 1);
      else n0[s] = j + 1;
    }
  }
  acc[k] = 1;
  if (k > 0) acc[blk(k - 1, cl[k - 1])] = 1;
  return { m, n0, n1, acc };
}

export function makeSearch(p: Puzzle) {
  const W = p.w;
  const H = p.h;
  const N = W * H;
  const rowM: Machine[] = [];
  const colM: Machine[] = [];
  for (let y = 0; y < H; y++) rowM.push(machineOf(p.clues[y]));
  for (let x = 0; x < W; x++) colM.push(machineOf(p.clues[H + x]));
  let maxM = 1;
  for (const mc of rowM) if (mc.m > maxM) maxM = mc.m;
  for (const mc of colM) if (mc.m > maxM) maxM = mc.m;
  const span = (W > H ? W : H) + 1;

  const F = new Int32Array(span * maxM);
  const G = new Int32Array(span * maxM);
  const w0 = new Int32Array(span);
  const w1 = new Int32Array(span);
  const grid = new Uint8Array(N);
  const h0 = new Int32Array(N); // h0[x * H + y]: column x's flip cost with cell (x, y) empty
  const h1 = new Int32Array(N);
  const colCost = new Int32Array(W);
  const wt = new Int32Array(W); // a column that stays violated at a local minimum gains weight
  const dirty = new Uint8Array(W);
  const order = new Int32Array(H);
  let ops = 0;
  let seed = 1;

  function rnd(n: number): number {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0;
    return ((seed >>> 9) & 0x3fffff) % n;
  }

  function backward(mc: Machine, L: number): void {
    const m = mc.m;
    const n0 = mc.n0;
    const n1 = mc.n1;
    ops += (L + 1) * m;
    for (let s = 0; s < m; s++) G[L * m + s] = mc.acc[s] ? 0 : INF;
    for (let q = L - 1; q >= 0; q--) {
      const o = q * m;
      const o1 = o + m;
      const a0 = w0[q];
      const a1 = w1[q];
      for (let s = 0; s < m; s++) {
        let best = INF;
        const t0 = n0[s];
        if (t0 >= 0) {
          const c = a0 + G[o1 + t0];
          if (c < best) best = c;
        }
        const t1 = n1[s];
        if (t1 >= 0) {
          const c = a1 + G[o1 + t1];
          if (c < best) best = c;
        }
        G[o + s] = best;
      }
    }
  }

  function forward(mc: Machine, L: number): void {
    const m = mc.m;
    const n0 = mc.n0;
    const n1 = mc.n1;
    ops += (L + 1) * m;
    F.fill(INF, 0, (L + 1) * m);
    F[0] = 0;
    for (let q = 0; q < L; q++) {
      const o = q * m;
      const o1 = o + m;
      const a0 = w0[q];
      const a1 = w1[q];
      for (let s = 0; s < m; s++) {
        const v = F[o + s];
        if (v >= INF) continue;
        const t0 = n0[s];
        if (t0 >= 0 && v + a0 < F[o1 + t0]) F[o1 + t0] = v + a0;
        const t1 = n1[s];
        if (t1 >= 0 && v + a1 < F[o1 + t1]) F[o1 + t1] = v + a1;
      }
    }
  }

  /** Column x's flip cost and, for every cell of it, that cost with the cell forced either way. */
  function refresh(x: number): void {
    const mc = colM[x];
    const m = mc.m;
    for (let y = 0; y < H; y++) {
      const f = grid[y * W + x];
      w0[y] = f ? 1 : 0;
      w1[y] = f ? 0 : 1;
    }
    forward(mc, H);
    backward(mc, H);
    let c = INF;
    for (let s = 0; s < m; s++) if (mc.acc[s] && F[H * m + s] < c) c = F[H * m + s];
    colCost[x] = c;
    const b = x * H;
    for (let y = 0; y < H; y++) {
      const o = y * m;
      const o1 = o + m;
      let b0 = INF;
      let b1 = INF;
      for (let s = 0; s < m; s++) {
        const v = F[o + s];
        if (v >= INF) continue;
        const t0 = mc.n0[s];
        if (t0 >= 0 && v + G[o1 + t0] < b0) b0 = v + G[o1 + t0];
        const t1 = mc.n1[s];
        if (t1 >= 0 && v + G[o1 + t1] < b1) b1 = v + G[o1 + t1];
      }
      h0[b + y] = b0;
      h1[b + y] = b1;
    }
  }

  /** Lays row y along its clue by the cheapest walk, `noise` in 1024 cells taken at random. */
  function layRow(y: number, noise: number): number {
    const mc = rowM[y];
    const m = mc.m;
    backward(mc, W);
    const base = y * W;
    let s = 0;
    for (let x = 0; x < W; x++) {
      const o1 = (x + 1) * m;
      const t0 = mc.n0[s];
      const t1 = mc.n1[s];
      const c0 = t0 >= 0 ? w0[x] + G[o1 + t0] : INF;
      const c1 = t1 >= 0 ? w1[x] + G[o1 + t1] : INF;
      let v: number;
      if (c0 >= INF) v = 1;
      else if (c1 >= INF) v = 0;
      else if (noise > 0 && rnd(1024) < noise) v = rnd(2);
      else if (c0 < c1) v = 0;
      else if (c1 < c0) v = 1;
      else v = rnd(2);
      if (grid[base + x] !== v) {
        grid[base + x] = v;
        dirty[x] = 1;
      }
      s = v ? t1 : t0;
    }
    return G[0];
  }

  /** Row y to the cheapest walk under the columns' weighted forced costs. */
  function bestRow(y: number, noise: number): void {
    for (let x = 0; x < W; x++) {
      const a = h0[x * H + y];
      const b = h1[x * H + y];
      const k = wt[x];
      w0[x] = k * (a < b + 1 ? a : b + 1);
      w1[x] = k * (b < a + 1 ? b : a + 1);
    }
    layRow(y, noise);
  }

  function scatter(y: number): void {
    for (let x = 0; x < W; x++) {
      w0[x] = rnd(8);
      w1[x] = rnd(8);
    }
    layRow(y, 0);
  }

  /**
   * 1 when `grid` satisfies every clue, 0 when the ops budget ran out. Rows always satisfy their
   * clues, so the search drives the columns' total flip cost to zero.
   */
  function run(allow: number, s0: number, noise: number): number {
    const cap = ops + allow;
    seed = s0 | 1;
    for (let y = 0; y < H; y++) {
      order[y] = y;
      scatter(y);
    }
    dirty.fill(0);
    wt.fill(1);
    for (let x = 0; x < W; x++) refresh(x);
    let best = INF;
    let stale = 0;
    while (ops < cap) {
      for (let y = H - 1; y > 0; y--) {
        const j = rnd(y + 1);
        const t = order[y];
        order[y] = order[j];
        order[j] = t;
      }
      let cost = 0;
      for (let i = 0; i < H; i++) {
        bestRow(order[i], noise);
        for (let x = 0; x < W; x++) {
          if (!dirty[x]) continue;
          dirty[x] = 0;
          refresh(x);
        }
      }
      for (let x = 0; x < W; x++) cost += colCost[x];
      if (cost === 0) return 1;
      if (cost < best) {
        best = cost;
        stale = 0;
      } else if (++stale > 2) {
        // A local minimum: the columns still broken get heavier, so the next sweep cannot settle
        // for the same grid. Weights that have grown far are pulled back in, to keep the landscape
        // from freezing around whichever column was unlucky early.
        stale = 0;
        for (let x = 0; x < W; x++) {
          if (colCost[x] > 0) wt[x] += 1;
          else if (wt[x] > 1 && rnd(8) === 0) wt[x] -= 1;
        }
        best = INF;
      }
    }
    return 0;
  }

  function render(): string {
    const row = new Array<string>(W);
    const out = new Array<string>(H);
    for (let y = 0; y < H; y++) {
      const b = y * W;
      for (let x = 0; x < W; x++) row[x] = grid[b + x] ? '#' : '.';
      out[y] = row.join('');
    }
    return out.join('\n') + '\n';
  }

  return { run, render, spent: () => ops, cost: () => colCost.reduce((a, b) => a + b, 0) };
}

// ---------------------------------------------------------------------------------------------
// Engine 3: row by row, guided by how many ways the columns could still be finished.
//
// The grid is laid one row at a time. Reading a column top to bottom walks its clue's automaton, so
// after y rows every column sits in a known state, and cnt[s][r] — how many ways r more cells can
// finish the clue from state s — is a table the column can be given once, up front. Choosing row y
// then means choosing a walk through row y's own automaton, and weighting each cell by
// -log cnt[next state][rows left] makes the cheapest walk the row that maximises the product over
// the columns of their remaining freedom: a mean-field estimate of how many solutions still lie
// below. Dense random puzzles have so many solutions that this guidance alone usually reaches the
// last row; where it does not, the walk is re-drawn with fresh jitter, a few rows are given up, and
// failing that the whole grid is drawn again. One attempt costs about H x W x states of work, so
// thousands of attempts fit in the budget.

/** A weight no real path carries, so a path holding one is infeasible. */
const BAR = 1e7;

export function makeSeq(p: Puzzle) {
  const W = p.w;
  const H = p.h;
  const T = H + 1;
  const rowM: Machine[] = [];
  const colM: Machine[] = [];
  for (let y = 0; y < H; y++) rowM.push(machineOf(p.clues[y]));
  for (let x = 0; x < W; x++) colM.push(machineOf(p.clues[H + x]));
  let maxM = 1;
  for (const mc of rowM) if (mc.m > maxM) maxM = mc.m;
  for (const mc of colM) if (mc.m > maxM) maxM = mc.m;

  // lg[x][s * T + r] = how much freedom column x gives up by reaching state s with r cells left:
  // log(2^H) - log(ways to finish from there), or BAR where there is no way at all. The log(2^H)
  // keeps every weight at or above zero, so one BAR on a path always outweighs every other cell
  // and the walk can tell an impossible row from an expensive one.
  const roof = H * Math.LN2;
  const lg: Float64Array[] = [];
  const cnt = new Float64Array(maxM * T);
  for (let x = 0; x < W; x++) {
    const mc = colM[x];
    const m = mc.m;
    for (let s = 0; s < m; s++) cnt[s * T] = mc.acc[s] ? 1 : 0;
    for (let r = 1; r <= H; r++) {
      for (let s = 0; s < m; s++) {
        let v = 0;
        const t0 = mc.n0[s];
        if (t0 >= 0) v += cnt[t0 * T + r - 1];
        const t1 = mc.n1[s];
        if (t1 >= 0) v += cnt[t1 * T + r - 1];
        cnt[s * T + r] = v;
      }
    }
    const table = new Float64Array(m * T);
    for (let i = 0; i < m * T; i++) table[i] = cnt[i] > 0 ? roof - Math.log(cnt[i]) : BAR;
    lg.push(table);
  }

  const G = new Float64Array((W + 1) * maxM);
  const w0 = new Float64Array(W);
  const w1 = new Float64Array(W);
  const grid = new Uint8Array(W * H);
  const ex = makeSolver(p); // finishes the last rows exactly, or refutes the rows above them
  const pre = new Uint8Array(W * H);
  let exWon = false;
  const st = new Int32Array((H + 1) * W);
  const tries = new Int32Array(H + 1);
  let ops = 0;
  let seed = 1;
  let attempts = 0;
  let deep = 0;

  function rnd(): number {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0;
    return (seed >>> 8) / 0x1000000;
  }

  /** The cost of each value of each cell of row y, given the columns' states above it. */
  function weigh(y: number, jitter: number): void {
    const left = H - y - 1;
    const sb = y * W;
    for (let x = 0; x < W; x++) {
      const mc = colM[x];
      const s = st[sb + x];
      const t0 = mc.n0[s];
      const t1 = mc.n1[s];
      w0[x] = t0 >= 0 ? lg[x][t0 * T + left] + (jitter > 0 ? jitter * rnd() : 0) : BAR;
      w1[x] = t1 >= 0 ? lg[x][t1 * T + left] + (jitter > 0 ? jitter * rnd() : 0) : BAR;
    }
  }

  /** The cheapest walk of row y under the current weights, left in G; its cost. */
  function walkCost(y: number): number {
    const mc = rowM[y];
    const m = mc.m;
    const n0 = mc.n0;
    const n1 = mc.n1;
    ops += (W + 1) * m;
    for (let s = 0; s < m; s++) G[W * m + s] = mc.acc[s] ? 0 : BAR;
    for (let q = W - 1; q >= 0; q--) {
      const o = q * m;
      const o1 = o + m;
      const a0 = w0[q];
      const a1 = w1[q];
      for (let s = 0; s < m; s++) {
        let best = BAR;
        const t0 = n0[s];
        if (t0 >= 0) {
          const c = a0 + G[o1 + t0];
          if (c < best) best = c;
        }
        const t1 = n1[s];
        if (t1 >= 0) {
          const c = a1 + G[o1 + t1];
          if (c < best) best = c;
        }
        G[o + s] = best;
      }
    }
    return G[0];
  }

  /** Row y laid along its clue by the cheapest jittered walk; false when no walk is left. */
  function layRow(y: number, jitter: number): boolean {
    const sb = y * W;
    weigh(y, jitter);
    if (walkCost(y) >= BAR) return false;
    const mc = rowM[y];
    const m = mc.m;
    let s = 0;
    const nb = sb + W;
    for (let x = 0; x < W; x++) {
      const o1 = (x + 1) * m;
      const t0 = mc.n0[s];
      const t1 = mc.n1[s];
      const c0 = t0 >= 0 ? w0[x] + G[o1 + t0] : BAR;
      const c1 = t1 >= 0 ? w1[x] + G[o1 + t1] : BAR;
      const v = c1 < c0 ? 1 : 0;
      grid[sb + x] = v;
      s = v ? t1 : t0;
      const mc2 = colM[x];
      st[nb + x] = v ? mc2.n1[st[sb + x]] : mc2.n0[st[sb + x]];
    }
    // Look one row down: a column mid-block forces the cell under it, so about half of the next
    // row is already dictated, and a row that leaves the next one impossible is no use.
    if (y + 1 < H) {
      weigh(y + 1, 0);
      if (walkCost(y + 1) >= BAR) return false;
    }
    return true;
  }

  /** 1 when the grid satisfies every clue, 0 when the ops budget ran out. */
  function run(allow: number, s0: number, jitter: number, hand = 4, exAllow = 3_000_000): number {
    const cap = ops + ex.spent() + allow;
    const stop = H - (hand < H ? hand : H - 1);
    seed = s0 | 1;
    let y = 0;
    st.fill(0, 0, W);
    tries.fill(0);
    attempts = 1;
    let back = 0;
    const backCap = H * 4;
    while (ops + ex.spent() < cap) {
      let ok = false;
      if (y >= stop) {
        pre.fill(UNKNOWN);
        for (let i = y * W - 1; i >= 0; i--) pre[i] = grid[i] ? FILL : GAP;
        if (ex.run(exAllow, (seed ^ 0x5bf03635) | 1, 0, pre) === 1) {
          exWon = true;
          return 1;
        }
      } else {
        ok = layRow(y, jitter);
        if (ok) {
          tries[++y] = 0;
          if (y > deep) deep = y;
        }
      }
      if (ok) continue;
      if (++back > backCap) {
        attempts++;
        back = 0;
        y = 0;
        tries.fill(0);
        seed = (seed + 0x9e3779b9) | 0;
        continue;
      }
      for (;;) {
        if (y === 0) break;
        y--;
        if (++tries[y] < 4) break;
      }
    }
    return 0;
  }

  function render(): string {
    if (exWon) return ex.render();
    const row = new Array<string>(W);
    const out = new Array<string>(H);
    for (let y = 0; y < H; y++) {
      const b = y * W;
      for (let x = 0; x < W; x++) row[x] = grid[b + x] ? '#' : '.';
      out[y] = row.join('');
    }
    return out.join('\n') + '\n';
  }

  return {
    run,
    render,
    spent: () => ops + ex.spent(),
    stats: () => `attempts=${attempts} deepest=${deep}/${H} handed=${ex.spent()}`,
  };
}

/** Diagnostics on stderr, which the scorer never reads: the answer bytes never depend on it. */
const trace = process.env.MAKEFUN_TRACE === '1' ? (s: string) => process.stderr.write(s + '\n') : () => {};

function main(): void {
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids: string[] = [];
  for (const id of readdirSync(inDir).sort()) {
    try {
      readFileSync(join(inDir, id, 'puzzle.txt'));
      ids.push(id);
    } catch {
      /* not an instance directory */
    }
  }

  const puzzles = ids.map((id) => parsePuzzle(readFileSync(join(inDir, id, 'puzzle.txt'), 'utf8')));
  const exact = puzzles.map(makeSolver);
  const seq: (ReturnType<typeof makeSeq> | null)[] = ids.map(() => null);
  const done = ids.map(() => false);
  const spentOn = ids.map(() => 0);

  const write = (k: number, text: string): void => {
    mkdirSync(join(outDir, ids[k]), { recursive: true });
    writeFileSync(join(outDir, ids[k], 'solution.txt'), text);
  };

  const budget = (): number => {
    let used = 0;
    for (let k = 0; k < ids.length; k++) used += spentOn[k];
    return TOTAL_OPS - used;
  };

  /** Spends `allow` on instance k with the engine `round` names; answers whether it is solved. */
  const attempt = (k: number, round: number, allow: number): boolean => {
    try {
      if (round % 2 === 0) {
        const before = exact[k].spent();
        const r = exact[k].run(allow, 0x9e3779b9 * (round + 1) + k * 7919 + 1, round === 0 ? 0 : 2 + round);
        spentOn[k] += exact[k].spent() - before;
        if (r === 1) write(k, exact[k].render());
        trace(`${ids[k]} r${round} exact=${r} ${exact[k].stats()}`);
        return r === 1;
      }
      if (!seq[k]) seq[k] = makeSeq(puzzles[k]);
      const s = seq[k]!;
      const before = s.spent();
      const r = s.run(allow, 0x85ebca6b * (round + 1) + k * 104729 + 1, 4, 4, 3_000_000);
      spentOn[k] += s.spent() - before;
      if (r === 1) write(k, s.render());
      trace(`${ids[k]} r${round} seq=${r} ${s.stats()}`);
      return r === 1;
    } catch {
      return false;
    }
  };

  for (let k = 0; k < ids.length; k++) {
    done[k] = attempt(k, 0, Math.min(FIRST_OPS, Math.max(0, budget())));
    if (!done[k]) write(k, exact[k].render()); // always answer, in the format the checker reads
  }

  // Whatever is left goes round robin to the instances still open, so a hard one never starves the
  // others, and the two engines take turns at each of them.
  for (let round = 1; ; round++) {
    const open: number[] = [];
    for (let k = 0; k < ids.length; k++) if (!done[k]) open.push(k);
    if (open.length === 0) break;
    const share = Math.floor(budget() / open.length);
    if (share < 1_000_000) break;
    const allow = share < ROUND_OPS ? share : ROUND_OPS;
    for (const k of open) if (budget() > 0) done[k] = attempt(k, round, allow);
  }
}

main();
