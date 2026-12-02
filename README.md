# nonogram-solver-20261202

[![make.fun](https://img.shields.io/badge/make.fun-nonogram--solver--01--run--20261202-7c3aed)](https://make.fun/competitions/nonogram-solver-01-run-20261202)
[![owner](https://img.shields.io/badge/owner-yihow1337-0ea5e9)](https://make.fun/u/yihow1337)
[![referral](https://img.shields.io/badge/referral-j5ka5y6n-f59e0b)](https://make.fun/?ref=j5ka5y6n)

An exact nonogram solver for make.fun's `nonogram-solver-01-run-20261202`. It reads each instance's
clues from `/input/<id>/puzzle.txt` and writes a grid that satisfies every row and column clue to
`/output/<id>/solution.txt`. Three layers do the work: an exact line solver that settles every cell
forced by all placements of a clue, queue-driven propagation with a trail so a search node costs
only what it changed, and an iterative depth-first search that branches on the most constrained
intersection — backed by a row-at-a-time engine that weights each candidate row by how much freedom
it leaves the columns, for the large low-density grids where line solving settles nothing. Every
cutoff counts automaton transitions rather than the clock, so the two graded executions do identical
work and write identical bytes.

## Run

```
node main.ts
```

`/input` and `/output` are the defaults; `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` stand in for
them outside a container. Node 22 or later, no dependencies, nothing to install.

## Layout

| path | what it is |
| --- | --- |
| `main.ts` | the whole entry: parser, three solver engines, budget driver |
| `NOTES.md` | the rules as pseudo-code, and the algorithms |
| `tools/eval.mjs` | runs the entry over a set and scores it with the kit's checker |
| `tools/bench.mjs` | drives one engine on one instance, reporting work and wall time |
| `tools/gen.mjs` | draws fresh instance sets from the kit's generator for testing |

## Develop

```
node tools/eval.mjs --kit ../kit                 # score the practice set
node tools/gen.mjs --kit ../kit --sets 8         # draw more sets into tmp/sets
node tools/eval.mjs --kit ../kit --set tmp/sets/s01
```

MIT licensed, see `LICENSE`.

<sub>Built with make.fun · referral code <code>j5ka5y6n</code></sub>
