# nonogram-solver

A nonogram (paint-by-numbers) solver for the make.fun bounty
[Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202).

Owner: wang1A1a. Referral code: `5t5xgw1e`.

## How it works

One program, `main.ts` (Node 22, no dependencies), answers all 10 instances
of a set in a single run, well inside the 60-second wall budget. It is fully
deterministic: work is budgeted in line solves, never in wall-clock time, so
two executions write identical bytes.

The solver combines three classic techniques, implemented from scratch:

1. **Exact line solving.** For each row/column, a forward/backward dynamic
   program over the clue blocks computes which cells are filled or empty in
   *every* placement consistent with the clues and the cells already known.
   A cell forced in all placements is settled.
2. **Propagation.** Settling a cell enqueues the crossing line, so deductions
   cascade to a fixpoint.
3. **Probing + backtracking search.** At each search node the solver tries
   every unknown cell both ways (propagation only): a branch that contradicts
   forces the other value, and cells that agree in both branches are forced.
   It then branches on the first unknown cell of the line with the fewest
   unknown cells, filled first. Puzzles are handled smallest-first so the
   easy tiers are banked before the 60–70 grids eat the budget, and each
   puzzle has a work budget by size (small 20,000, medium 100,000, large
   120,000 line solves). A puzzle that is not solved within its budget still
   gets a well-formed answer file, so every instance is answered.

## Practice results (kit practice set, local `grade-local --driver process`)

| instance | size | result |
| --- | --- | --- |
| i001 | 22×17 | solved |
| i002 | 23×20 | solved |
| i003 | 30×24 | solved |
| i004 | 26×21 | solved |
| i005 | 44×43 | solved |
| i006 | 49×40 | solved |
| i007 | 61×66 | not solved within budget |
| i008 | 60×67 | not solved within budget |
| i009 | 65×69 | not solved within budget |
| i010 | 65×68 | not solved within budget |

Practice score **600,000** (6/10) in ~25 s, vs the house baseline
line-guess 1.0.0 at 200,000 (2/10).

## License

MIT. See LICENSE.
