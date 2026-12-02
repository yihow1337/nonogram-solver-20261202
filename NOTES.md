# nonogram-solver-01-run-20261202 — working notes

## 1. The contract, read off RULES.txt and the kit

Entry point: `main.ts` at the repository root, run as `node main.ts` on Node 22. Node strips
TypeScript types natively (erasable syntax only), so the file is plain JavaScript with optional
type annotations. Only Node built-ins; nothing is installed.

### Input
`/input/<id>/puzzle.txt` for `<id>` in `i001 … i010` (read the directory, do not assume the ids).
Format (generator/subject/generate.mjs header, checker/check.mjs reader):

```
line 0            "<width> <height>"
lines 1 .. H      one row clue per line, top to bottom
lines H+1 .. H+W  one column clue per line, left to right
```

A clue line is block lengths separated by one space; an empty line's clue is the single token `0`.
The checker parses with `text.trim().split('\n')`, `l.trim()`, `split(' ')`, `Number`. I parse the
same but tolerate any run of whitespace, and treat a clue line of `0` (or empty) as the empty clue.

### Output
`/output/<id>/solution.txt`, which the program creates the directory for. One line per row, top to
bottom, each exactly `width` characters of `#` (filled) and `.` (empty), `\n` after each line (the
last one's is optional). At most 8,192 bytes — 70×70 + 70 newlines = 4,970, so always fine.

### Scoring, and what it implies
* Any grid whose row clues and column clues all match earns 1,000 points; the planted grid is not
  privileged. **Uniqueness is irrelevant: the first satisfying grid found wins.**
* A wrong-size grid or a stray character makes the instance *unanswered*, and an entry with any
  unanswered instance ranks below every entry that answers all ten. So: **always write a
  width×height grid of `#`/`.`**, even when the search gives up. A giving-up instance then scores 0
  but costs the entry no rank against passing entries.
* No time term in the score. Ties break on repository size.

### Limits
* One wall of 60 s per execution, over the whole 10-instance set. 1 CPU, 512 MB, no network.
* The entry is executed twice and the two outputs must match byte for byte.
* **The program must not read the wall clock.** So every cutoff is a counted-work cutoff: the unit
  is one line-DP call. Deterministic by construction — the same input gives the same output on any
  machine, fast or slow. RULES advises keeping the slowest execution near a third of the wall.

### The instance distribution (generator/subject/generate.mjs)
Tiers, in instance order: 2 × side 15–25 density 0.58–0.66, 2 × 20–30 / 0.58–0.64,
2 × 40–50 / 0.5–0.56, 4 × 60–70 / 0.49–0.53. Width and height are drawn independently, so grids are
not square. Every grid is planted cell by cell i.i.d. at the drawn density and its clues read off
it, then **kept only if line solving alone leaves at least one cell unknown** — so every instance
needs search, but only just: it is the easiest kind of puzzle that defeats a line solver. Dense
random grids have many solutions, which is exactly the case a "find any solution" DFS is good at.

## 2. Line solver (exact, settles every cell that is forced)

A line is `L` cells (0 unknown, 1 filled, 2 empty) and a clue `b[0..k-1]`. "Placement" = a choice of
start positions for all k blocks, in order, non-adjacent, in range, consistent with the known cells.

```
eCnt[i] = #{p < i : cell[p] = empty}      fCnt[i] = #{p < i : cell[p] = filled}
noEmpty(s,e) = eCnt[e] - eCnt[s] == 0     noFilled(s,e) = fCnt[e] - fCnt[s] == 0

fwd[j][i] : blocks 0..j-1 fit inside cells [0,i) and cover every filled cell there
  fwd[0][i] = noFilled(0,i)
  fwd[j][i] = (fwd[j][i-1] and cell[i-1] != filled)                      # i-1 left empty
           or (s = i-b[j-1] >= 0 and noEmpty(s,i) and                    # block j-1 ends at i-1
                 (j == 1 ? fwd[0][s] : s >= 1 and cell[s-1] != filled and fwd[j-1][s-1]))
  infeasible  <=>  not fwd[k][L]

bwd[j][i] : blocks j..k-1 fit inside [i,L) and cover every filled cell there
  bwd[k][i] = noFilled(i,L)
  bwd[j][i] = (cell[i] != filled and bwd[j][i+1])
           or (e = i+b[j] <= L and noEmpty(i,e) and
                 (j == k-1 ? bwd[k][e] : e < L and cell[e] != filled and bwd[j+1][e+1]))

canEmpty[c] = cell[c] != filled and exists j in 0..k : fwd[j][c] and bwd[j][c+1]
canFill[c]  = some feasible placement of some block covers c:
              for each block j and start s with noEmpty(s,s+b[j]),
                  left  = (j == 0   ? fwd[0][s]   : s >= 1 and cell[s-1] != filled and fwd[j][s-1])
                  right = (j == k-1 ? bwd[k][s+b[j]] : s+b[j] < L and cell[s+b[j]] != filled
                                                       and bwd[j+1][s+b[j]+1])
              mark [s, s+b[j]) when left and right     # difference array, then prefix sum

settle: not canFill and not canEmpty -> contradiction
        canFill and not canEmpty     -> filled
        canEmpty and not canFill     -> empty
        both                         -> stays unknown
```

A line with no unknown cell is checked directly against its clue instead (O(L)), which catches a
contradiction the moment the crossing direction completes a line.

## 3. Propagation, search

```
propagate():
  while the dirty queue is not empty:
    pop line li (FIFO, each line at most once in the queue)
    r = lineSolve(li)                  # writes settled cells, logs them on the trail,
    if r < 0: return false             # pushes each crossing line that changed
  return true

solve():
  push every line; loop:
    if propagate():
       if no unknown cell left: done                      # every line was validated on completion
       pick a branch cell and a first value; push the frame; assign; continue
    else:
       unwind: pop frames, undo the trail to the frame's mark, clear the queue;
               the first frame with an untried second value flips to it and continues;
               no such frame -> unsatisfiable (cannot happen: every instance has a solution)
```

Undo is a trail of changed cell indices, not a grid copy, so a node costs O(cells changed).
The search is iterative, so depth costs no JS stack.

Branching: keep per-line unknown counts. Choose the line with the fewest unknown cells > 0, and
inside it the unknown cell whose crossing line has the fewest unknown cells — the most constrained
intersection, so a wrong guess is refuted at once. Value order: filled first (every tier's density
is ≥ 0.49, so filled is the likelier value and finding *a* solution is all that is asked).

Restarts: if a pass exceeds its work cap, restart with a seeded-random tie-break in the branch
choice and a larger cap. Dense random puzzles have many solutions, so a different branch order
usually walks straight into one. The seed sequence is fixed, so the run stays deterministic.

## 4. What the tiers actually do, measured

The decisive measurement (`MAKEFUN_TRACE=1`, the `afterLines` field) is how much pure line solving
settles on each tier of the practice set:

| instance | size | unknown cells after line solving to a fixed point |
| --- | --- | --- |
| i001 | 22×17 | 8 of 374 |
| i003 | 30×24 | 4 of 720 |
| i005 | 44×43 | **1,874 of 1,892** |
| i007 | 61×66 | **4,024 of 4,026** |

The small tiers are dense and short, so a 22-cell line of 5 blocks has only ~250 arrangements and
line solving nearly finishes the grid. A 61-cell line of ~12 blocks at density 0.5 has ~2×10^8
arrangements, so **nothing at all is forced** and propagation carries no information: engine 1's DFS
is then effectively blind, and 2.5 billion line-DP calls (13 s) do not finish a 41×43.

The same slack means those grids have astronomically many solutions, which is why two further
engines are in the file and take turns with engine 1 in the later rounds:

* **Engine 2, best-response local search.** Hold every row at an exact arrangement of its clue and
  minimise the columns' total "fewest flips to satisfy this clue" cost. One forward and one backward
  pass of a column's clue automaton give, for every cell of it, that flip cost with the cell forced
  either way — which is exactly the weight the row needs, so re-laying a row by its cheapest walk is
  an exact best response. Columns still broken at a local minimum gain weight, which is the standard
  escape. Measured: drives the cost from several hundred down to 80–210 and then plateaus.
* **Engine 3, row at a time.** Reading a column top to bottom walks its clue's automaton, so after
  y rows every column sits in a known state, and the number of ways r more cells can finish from a
  state is a table computed once up front. Weighting each cell by −log(that count) makes the row's
  cheapest walk the one maximising the product over columns of their remaining freedom: a mean-field
  estimate of how many solutions still lie below. With one row of lookahead (a column mid-block
  forces the cell under it, so about half of each row is dictated by the one above), the last rows
  are handed to engine 1 to finish or refute exactly.

Honest result: neither engine 2 nor engine 3 has yet solved an instance engine 1 cannot, so the
score comes from engine 1. They are kept because they fail differently, and the hidden set is drawn
fresh. Two weight-scale bugs found along the way are worth recording: `−log(count)` is negative, so
a path carrying one "impossible" marker could still total under it and infeasible rows passed the
check (fixed by shifting the weights up by log 2^H); and laying the first row with near-zero jitter
made every restart redraw the same row and walk into the same dead end.

## 5. Budget

The unit of work is one automaton transition, counted rather than timed. Each instance gets
`FIRST_OPS`; whatever is left then goes round robin to the instances still open, so a hard one never
starves the others and the engines take turns at it. The total is calibrated by measuring throughput
locally (~150 M/s) and leaving room for the grader's slower sandbox (gVisor on shared nodes): RULES
asks for the slowest execution at about a third of the 60 s wall, and the practice set runs in ~5.5 s
here. Nothing reads the clock, so both executions do exactly the same work and write the same bytes
— checked by running the entry twice and diffing the output trees.

## 6. Results

* Practice set: **5/10 solved, 10/10 answered, score 500,000**. The house baseline, line-guess
  1.0.0, scores **200,000** (2/10) on the same set.
* Three further sets drawn with `tools/gen.mjs` from the kit's own generator: 4/10 each (the four
  small instances), 10/10 answered. So 400,000–500,000 is the expected range, twice the baseline.
* Edge cases checked: a 1×1 grid, a clue of `0` for an empty line, and an all-empty grid.
