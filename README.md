# Rubik's Cube Solver — rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mertazyzik/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mertazyzik/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the [make.fun "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206). One program answers 10 scrambled 3×3×3 cubes in a single run, writing a move string for each that solves it as short as possible in the half-turn metric.

## How it works

`main.ts` implements Herbert Kociemba's **two-phase algorithm** from scratch (no third-party solver code):

- **Phase 1** brings the cube into the subgroup G1 — all corners and edges oriented, middle-slice edges in the slice — with an iterative-deepening search guided by a combined twist×flip pruning table plus a slice table.
- **Phase 2** finishes inside G1, where only U/D quarter turns and R/L/F/B half turns are allowed, guided by combined (corner-permutation, slice-permutation) and (edge-permutation, slice-permutation) pruning tables.
- All pruning tables are built at startup by breadth-first search over the coordinate projections. The search is fully deterministic: fixed move order, fixed node budgets, no clock, no randomness — two runs on the same input write byte-identical outputs.
- A final simplification pass merges adjacent moves on the same face.

## Results (practice set, kit's own scorer)

| instance | moves | par | points |
|----------|-------|-----|--------|
| i001 | 21 | 16 | 664.4 |
| i002 | 20 | 14 | 592.0 |
| i003 | 21 | 15 | 608.2 |
| i004 | 21 | 14 | 555.6 |
| i005 | 19 | 16 | 767.3 |
| i006 | 21 | 14 | 555.6 |
| i007 | 22 | 16 | 623.1 |
| i008 | 19 | 15 | 698.6 |
| i009 | 20 | 15 | 650.0 |
| i010 | 21 | 15 | 608.2 |

**Practice score: 632,291 / 1,000,000** (house baseline two-phase 1.0.0 scores 585,405 on the same set). Fuzz test: 120 random 16–18-move scrambles, all solved, mean 19.81 moves. A 10-cube run takes ~6 s locally, far inside the 60 s wall budget.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` for every instance. Node 22, no dependencies, no network. The program never removes an output directory — it creates each `/output/<id>/` and writes over any previous solution file.
