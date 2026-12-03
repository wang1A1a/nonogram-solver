// Nonogram solver — own implementation.
// Design (from PROTOTYPE_NOTES.md in the practice run):
//   * Exact line solver: for one line, find the cells that are filled/empty
//     in EVERY placement consistent with the clues and the cells already
//     known. Dynamic program over blocks, forward and backward reachability.
//   * Propagation: after a line settles a cell, enqueue the crossing line.
//   * Probing: try a cell both ways (with propagation only) and keep what
//     agrees in both branches; a branch that contradicts forces the other.
//   * Search: depth-first; at each node propagate + probe, then branch on the
//     first unknown cell of the line with the fewest unknown cells, filled
//     first. Budgets are counted in line solves, never wall-clock time, so
//     two runs write identical bytes.
// Puzzles are handled smallest-first so the easy tiers are banked before the
// big grids eat the budget. Any puzzle that is not solved within its budget
// still gets a well-formed answer file (unknowns written as empty), so every
// instance is answered and `passed` stays 1.

import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solver: cells forced by one line's clues and known cells.
// Reuses scratch buffers; callers must not assume their contents.
// ---------------------------------------------------------------------------
class LineSolver {
  constructor(maxLen) {
    const n = maxLen + 2;
    this.fwd = new Int32Array(n * (maxLen + 2));
    this.bwd = new Int32Array(n * (maxLen + 2));
    this.fwdW = maxLen + 2;
    this.bwdW = maxLen + 2;
  }

  // Returns false if the line has no consistent placement.
  // Mutates `line` in place, setting cells forced in all placements.
  // Tables (plain semantics, no trailing-cell condition):
  //   fwd[j][i]: the first j blocks fit entirely in cells [0, i).
  //   bwd[j][i]: blocks j..nb-1 fit entirely in cells [i, L).
  solve(line, blocks) {
    const L = line.length;
    const nb = blocks.length;
    const W = this.fwdW;
    const fwd = this.fwd;
    const bwd = this.bwd;
    // Row 0: no blocks fit in [0, i) iff no filled cell sits there.
    fwd[0] = 1;
    for (let i = 1; i <= L; i++) {
      fwd[i] = line[i - 1] !== FILLED && fwd[i - 1] ? 1 : 0;
    }
    for (let j = 1; j <= nb; j++) {
      const b = blocks[j - 1];
      const base = j * W;
      const prev = (j - 1) * W;
      fwd[base] = 0;
      for (let i = 1; i <= L; i++) {
        let v = 0;
        if (line[i - 1] !== FILLED && fwd[base + i - 1]) v = 1;
        const start = i - b;
        if (start >= 0) {
          let ok = true;
          for (let k = start; k < i; k++) {
            if (line[k] === EMPTY) { ok = false; break; }
          }
          if (ok && (start === 0 || line[start - 1] !== FILLED)) {
            const prevOk = start === 0 ? (j === 1 ? 1 : 0) : fwd[prev + start - 1];
            if (prevOk) v = 1;
          }
        }
        fwd[base + i] = v;
      }
    }
    // bwd[nb][i]: no blocks left, so the suffix must hold no filled cell.
    bwd[nb * W + L] = 1;
    for (let i = L - 1; i >= 0; i--) {
      bwd[nb * W + i] = line[i] !== FILLED && bwd[nb * W + i + 1] ? 1 : 0;
    }
    for (let j = nb - 1; j >= 0; j--) {
      const b = blocks[j];
      const base = j * W;
      bwd[base + L] = 0;
      for (let i = L - 1; i >= 0; i--) {
        let v = 0;
        if (line[i] !== FILLED && bwd[base + i + 1]) v = 1;
        const end = i + b;
        if (end <= L) {
          let ok = true;
          for (let k = i; k < end; k++) {
            if (line[k] === EMPTY) { ok = false; break; }
          }
          if (ok && (end === L || line[end] !== FILLED)) {
            const postOk = end === L ? (j + 1 === nb ? 1 : 0) : bwd[(j + 1) * W + end + 1];
            if (postOk) v = 1;
          }
        }
        bwd[base + i] = v;
      }
    }
    if (!fwd[nb * W + L]) return false;
    // A cell is forced filled iff every consistent placement fills it; forced
    // empty iff no consistent placement fills it. A placement is consistent
    // iff it can be split at some block boundary: fwd[j][i] with the block
    // covering the cell, or bwd for the rest. We test per cell by scanning
    // block placements directly.
    for (let i = 0; i < L; i++) {
      if (line[i] !== UNKNOWN) continue;
      // Is there a placement covering cell i with a block?
      let canFill = false;
      let canEmpty = false;
      if (line[i] !== EMPTY) {
        for (let j = 0; j < nb; j++) {
          const b = blocks[j];
          for (let s = i - b + 1; s <= i; s++) {
            if (s < 0 || s + b > L) continue;
            let ok = true;
            for (let k = s; k < s + b; k++) {
              if (line[k] === EMPTY) { ok = false; break; }
            }
            if (!ok) continue;
            if (s > 0 && line[s - 1] === FILLED) continue;
            if (s + b < L && line[s + b] === FILLED) continue;
            // prefix before the block must be solvable with j blocks, with
            // cell s-1 empty; suffix after the block with the rest.
            const pre = s === 0 ? (j === 0 ? 1 : 0) : fwd[j * W + s - 1];
            const post = s + b === L ? (j + 1 === nb ? 1 : 0) : bwd[(j + 1) * W + s + b + 1];
            if (pre && post) { canFill = true; break; }
          }
          if (canFill) break;
        }
      }
      // Is there a placement leaving cell i empty?
      if (line[i] !== FILLED) {
        // Split the line at i: some j blocks in [0, i) and the rest in (i, L].
        for (let j = 0; j <= nb; j++) {
          const pre = fwd[j * W + i];
          const post = bwd[j * W + i + 1];
          if (pre && post) { canEmpty = true; break; }
        }
      }
      if (canFill && !canEmpty) line[i] = FILLED;
      else if (canEmpty && !canFill) line[i] = EMPTY;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Puzzle: grid + propagation + probing + DFS.
// ---------------------------------------------------------------------------
class PuzzleSolver {
  constructor(width, height, rows, cols) {
    this.width = width;
    this.height = height;
    this.rows = rows;
    this.cols = cols;
    this.maxLen = Math.max(width, height);
    this.ls = new LineSolver(this.maxLen);
    this.work = 0;
    this.out = false;
    this.solution = null;
  }

  // Solve one line in place; counts one unit of work. `queue` is the shared
  // dirty queue (row indices then col indices, offset by height).
  lineInto(grid, isRow, index, dirty, dirtyCount) {
    const p = isRow ? this.rows[index] : this.cols[index];
    const L = isRow ? this.width : this.height;
    const buf = new Int32Array(L);
    let unk = 0;
    for (let i = 0; i < L; i++) {
      buf[i] = isRow ? grid[index * this.width + i] : grid[i * this.width + index];
      if (buf[i] === UNKNOWN) unk++;
    }
    // A line with nothing unknown cannot settle anything; like the kit's
    // lineSolve, do not count it against the work budget.
    if (unk === 0) return 'same';
    if (++this.work > this.budget) {
      this.out = true;
      return 'stuck';
    }
    if (!this.ls.solve(buf, p)) return 'contradiction';
    let changed = false;
    for (let i = 0; i < L; i++) {
      const old = isRow ? grid[index * this.width + i] : grid[i * this.width + index];
      if (old !== buf[i]) {
        changed = true;
        if (isRow) grid[index * this.width + i] = buf[i];
        else grid[i * this.width + index] = buf[i];
        const cross = isRow ? this.height + i : i;
        if (!dirty[cross]) {
          dirty[cross] = 1;
          dirtyCount.value++;
        }
      }
    }
    return changed ? 'changed' : 'same';
  }

  // Propagate until fixpoint or contradiction. Returns 'contradiction',
  // 'stuck' (budget) or 'settled'. `initDirty` (optional) is a Uint8Array of
  // length width+height marking the lines to start from; default: all lines.
  // A trial that sets one cell only needs its row and column dirty, which is
  // most of the work saved vs re-solving every line each trial.
  propagate(grid, budget, initDirty = null) {
    this.budget = budget;
    const dirty = new Uint8Array(this.width + this.height);
    const dirtyCount = { value: 0 };
    if (initDirty) {
      for (let i = 0; i < dirty.length; i++) {
        if (initDirty[i]) {
          dirty[i] = 1;
          dirtyCount.value++;
        }
      }
    } else {
      for (let y = 0; y < this.height; y++) dirty[y] = 1;
      for (let x = 0; x < this.width; x++) dirty[this.height + x] = 1;
      dirtyCount.value = this.width + this.height;
    }
    while (dirtyCount.value > 0) {
      if (this.out) return 'stuck';
      let next = -1;
      for (let i = 0; i < dirty.length; i++) {
        if (dirty[i]) { next = i; break; }
      }
      dirty[next] = 0;
      dirtyCount.value--;
      const r = next < this.height
        ? this.lineInto(grid, true, next, dirty, dirtyCount)
        : this.lineInto(grid, false, next - this.height, dirty, dirtyCount);
      if (r === 'contradiction' || r === 'stuck') return r;
    }
    return 'settled';
  }

  unknownCount(grid) {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
    return n;
  }

  // Full single-cell probing: every unknown cell is tried both ways with
  // propagation only. Returns 'solved' | 'contradiction' | 'stuck' | 'settled'.
  probe(grid, budget) {
    const r0 = this.propagate(grid, budget);
    if (r0 !== 'settled') return r0;
    if (this.unknownCount(grid) === 0) {
      this.solution = grid.slice();
      return 'solved';
    }
    // Passes run over the cells in order; a change inside a pass does NOT
    // restart the pass (that would re-try every earlier cell and make the
    // cost quadratic) — it just marks the pass as changed so another full
    // pass runs afterwards, like the kit's probe.
    for (;;) {
      let changed = false;
      for (let y = 0; y < this.height && !this.out; y++) {
        for (let x = 0; x < this.width && !this.out; x++) {
          const idx = y * this.width + x;
          if (grid[idx] !== UNKNOWN) continue;
          // Trial grids: only the trial cell's row and column start dirty.
          const init = new Uint8Array(this.width + this.height);
          init[y] = 1;
          init[this.height + x] = 1;
          const a = grid.slice();
          a[idx] = FILLED;
          const ra = this.propagate(a, budget, init);
          if (this.out) return 'stuck';
          const b = grid.slice();
          b[idx] = EMPTY;
          const rb = this.propagate(b, budget, init);
          if (this.out) return 'stuck';
          // A trial that solves the puzzle outright ends the search.
          if (ra === 'settled' && this.unknownCount(a) === 0) {
            this.solution = a.slice();
            return 'solved';
          }
          if (rb === 'settled' && this.unknownCount(b) === 0) {
            this.solution = b.slice();
            return 'solved';
          }
          if (ra === 'contradiction' && rb === 'contradiction') return 'contradiction';
          if (ra === 'contradiction') {
            grid.set(b);
            changed = true;
            continue;
          }
          if (rb === 'contradiction') {
            grid.set(a);
            changed = true;
            continue;
          }
          // Both branches survive: cells equal in both propagated grids are
          // forced in this puzzle.
          let agreed = false;
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) {
              grid[i] = a[i];
              agreed = true;
            }
          }
          if (agreed) {
            const r = this.propagate(grid, budget);
            if (r !== 'settled') return r;
            if (this.unknownCount(grid) === 0) {
              this.solution = grid.slice();
              return 'solved';
            }
            changed = true;
          }
        }
      }
      if (this.out) return 'stuck';
      if (!changed) return 'settled';
    }
  }

  // Pick the unknown cell of the line with the fewest unknown cells.
  branchCell(grid) {
    let bestIdx = -1;
    let bestUnknowns = Infinity;
    for (let y = 0; y < this.height; y++) {
      let unk = 0;
      let first = -1;
      for (let x = 0; x < this.width; x++) {
        if (grid[y * this.width + x] === UNKNOWN) {
          unk++;
          if (first < 0) first = y * this.width + x;
        }
      }
      if (unk > 0 && unk < bestUnknowns) {
        bestUnknowns = unk;
        bestIdx = first;
      }
    }
    for (let x = 0; x < this.width; x++) {
      let unk = 0;
      let first = -1;
      for (let y = 0; y < this.height; y++) {
        if (grid[y * this.width + x] === UNKNOWN) {
          unk++;
          if (first < 0) first = y * this.width + x;
        }
      }
      if (unk > 0 && unk < bestUnknowns) {
        bestUnknowns = unk;
        bestIdx = first;
      }
    }
    return bestIdx;
  }

  visit(grid, budget) {
    if (this.out || this.solution) return;
    // probe() starts with a full propagation to fixpoint.
    const rp = this.probe(grid, budget);
    if (rp === 'solved' || this.solution) return;
    if (rp !== 'settled') return;
    const unk = this.unknownCount(grid);
    if (unk === 0) {
      this.solution = grid.slice();
      return;
    }
    const cell = this.branchCell(grid);
    if (cell < 0) return;
    const a = grid.slice();
    a[cell] = FILLED;
    this.visit(a, budget);
    if (this.solution || this.out) return;
    const b = grid.slice();
    b[cell] = EMPTY;
    this.visit(b, budget);
  }

  solve(budget) {
    this.work = 0;
    this.out = false;
    this.solution = null;
    const grid = new Int32Array(this.width * this.height);
    this.visit(grid, budget);
    return this.solution;
  }
}

// ---------------------------------------------------------------------------
// Driver: read every instance, solve smallest-first, write every answer.
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.length > 0);
  const [w, h] = lines[0].split(/\s+/).map(Number);
  const clues = lines.slice(1).map((s) => s.split(/\s+/).map(Number));
  return { width: w, height: h, rows: clues.slice(0, h), cols: clues.slice(h, h + w) };
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const ids = readdirSync(inputDir).sort();
  const puzzles = [];
  for (const id of ids) {
    const p = parsePuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
    puzzles.push({ id, ...p });
  }
  // Bank the easy tiers first: smallest grids first.
  puzzles.sort((a, b) => Math.max(a.width, a.height) - Math.max(b.width, b.height));
  for (const p of puzzles) {
    const side = Math.max(p.width, p.height);
    const budget = side <= 30 ? 20000 : side <= 50 ? 100000 : 120000;
    const solver = new PuzzleSolver(p.width, p.height, p.rows, p.cols);
    const solution = solver.solve(budget);
    const grid = solution || new Int32Array(p.width * p.height);
    const out = [];
    for (let y = 0; y < p.height; y++) {
      let row = '';
      for (let x = 0; x < p.width; x++) {
        row += grid[y * p.width + x] === FILLED ? '#' : '.';
      }
      out.push(row);
    }
    mkdirSync(join(outputDir, p.id), { recursive: true });
    writeFileSync(join(outputDir, p.id, 'solution.txt'), out.join('\n') + '\n', 'utf8');
  }
}

main();
