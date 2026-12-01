import type { PuzzleState, Coords, CellState } from '../types/puzzle';
import { neighbors8 } from './helpers';

/**
 * Shared fixed-point propagation used by the case-split techniques
 * (forcing chains, line case-split).
 *
 * Rules, applied until nothing changes:
 *   1. Star adjacency → crosses
 *   2. 2×2 single-star → crosses for the rest of the block
 *   3. Row/col/region quota met → remaining empties become crosses
 *   4. Row/col/region tightness (empty == remaining) → remaining empties become stars
 *
 * Every forced batch is recorded with the rule that forced it, and a
 * contradiction is reported together with the rule that broke, so callers can
 * explain *why* a hypothesis died instead of only that it did.
 *
 * Both records are typed: this module carries the numbers the rule read and
 * nothing else, and `schemas/explanation/chain.ts` writes the sentence. That
 * split is why the wording of "row 2 has 1 empty cell left and needs 1 more
 * star" (a shortfall read as a shortfall, not as "1 empty cell for 2 stars")
 * is one edit in the renderer and not an edit here.
 */

/** A row, column or region. `index` is 0-based; for a region it is the region id. */
export type Unit = 'row' | 'column' | 'region';

/** Why a forced batch of marks follows from the board. */
export type ChainReason =
  /** The marks touch the star at `star`. */
  | { kind: 'adjacent'; star: Coords }
  /** The 2×2 block whose top-left cell is `blockTopLeft` already holds its star. */
  | { kind: 'twoByTwo'; blockTopLeft: Coords }
  /** The unit already holds as many stars as it may. */
  | { kind: 'unitFull'; unit: Unit; index: number; placed: number }
  /** The unit has exactly as many empty cells left as stars still to place. */
  | { kind: 'unitTight'; unit: Unit; index: number; empties: number; need: number };

/** Why a hypothetical position cannot hold. */
export type Contradiction =
  /** Two stars touch each other. */
  | { kind: 'adjacentStars'; a: Coords; b: Coords }
  /** A 2×2 block holds more than the one star it may hold. */
  | { kind: 'twoByTwo'; blockTopLeft: Coords }
  /** The unit holds more stars than its quota allows. */
  | { kind: 'unitOver'; unit: Unit; index: number; stars: number; limit: number }
  /** The unit has fewer cells left than the stars it still has to place. */
  | { kind: 'unitShort'; unit: Unit; index: number; empties: number; needed: number }
  /** The hypothesis was seeded on a cell that is not empty. */
  | { kind: 'alreadyFilled'; cell: Coords };

/** One forced batch of marks: cells, value, and the rule that forced them. */
export interface ChainStep {
  cells: Coords[];
  value: 'star' | 'cross';
  reason: ChainReason;
}

export type Propagation =
  | { ok: true; steps: ChainStep[]; stars: Coords[] }
  | { ok: false; steps: ChainStep[]; contradiction: Contradiction };

/**
 * Apply a seed hypothesis (one or more cells set to `value`) and propagate the
 * standard rules to a fixed point.
 */
export function propagateFixedPoint(
  state: PuzzleState,
  seed: { cells: Coords[]; value: 'star' | 'cross' },
  maxIter = 8,
): Propagation {
  const { size, starsPerUnit, regions } = state.def;
  const cells: CellState[][] = state.cells.map((r) => [...r]);
  const steps: ChainStep[] = [];

  for (const cell of seed.cells) {
    if (cells[cell.row][cell.col] !== 'empty') {
      return { ok: false, steps, contradiction: { kind: 'alreadyFilled', cell } };
    }
    cells[cell.row][cell.col] = seed.value;
  }

  const fail = (contradiction: Contradiction): Propagation => ({
    ok: false,
    steps,
    contradiction,
  });

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;

    // 1. Star adjacency → crosses; adjacent stars → contradiction
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (cells[r][c] !== 'star') continue;
        const forced: Coords[] = [];
        for (const nb of neighbors8({ row: r, col: c }, size)) {
          if (cells[nb.row][nb.col] === 'star' && (nb.row !== r || nb.col !== c)) {
            return fail({ kind: 'adjacentStars', a: { row: r, col: c }, b: nb });
          }
          if (cells[nb.row][nb.col] === 'empty') {
            cells[nb.row][nb.col] = 'cross';
            forced.push(nb);
            changed = true;
          }
        }
        if (forced.length > 0) {
          steps.push({
            cells: forced,
            value: 'cross',
            reason: { kind: 'adjacent', star: { row: r, col: c } },
          });
        }
      }
    }

    // 2. 2×2: at most one star per 2×2 window
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        let stars = 0;
        const empties: Coords[] = [];
        for (const b of [
          { row: r, col: c }, { row: r, col: c + 1 },
          { row: r + 1, col: c }, { row: r + 1, col: c + 1 },
        ]) {
          if (cells[b.row][b.col] === 'star') stars++;
          else if (cells[b.row][b.col] === 'empty') empties.push(b);
        }
        if (stars > 1) {
          return fail({ kind: 'twoByTwo', blockTopLeft: { row: r, col: c } });
        }
        if (stars === 1) {
          for (const e of empties) { cells[e.row][e.col] = 'cross'; changed = true; }
          if (empties.length > 0) {
            steps.push({
              cells: empties,
              value: 'cross',
              reason: { kind: 'twoByTwo', blockTopLeft: { row: r, col: c } },
            });
          }
        }
      }
    }

    // 3. Row quota & tightness
    for (let r = 0; r < size; r++) {
      let stars = 0;
      const emptyList: Coords[] = [];
      for (let c = 0; c < size; c++) {
        if (cells[r][c] === 'star') stars++;
        else if (cells[r][c] === 'empty') emptyList.push({ row: r, col: c });
      }
      if (stars > starsPerUnit) {
        return fail({ kind: 'unitOver', unit: 'row', index: r, stars, limit: starsPerUnit });
      }
      if (stars + emptyList.length < starsPerUnit) {
        return fail({
          kind: 'unitShort',
          unit: 'row',
          index: r,
          empties: emptyList.length,
          needed: starsPerUnit,
        });
      }
      if (stars === starsPerUnit && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'cross'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'cross',
          reason: { kind: 'unitFull', unit: 'row', index: r, placed: starsPerUnit },
        });
      } else if (starsPerUnit - stars === emptyList.length && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'star',
          reason: {
            kind: 'unitTight',
            unit: 'row',
            index: r,
            empties: emptyList.length,
            need: starsPerUnit - stars,
          },
        });
      }
    }

    // 4. Column quota & tightness
    for (let c = 0; c < size; c++) {
      let stars = 0;
      const emptyList: Coords[] = [];
      for (let r = 0; r < size; r++) {
        if (cells[r][c] === 'star') stars++;
        else if (cells[r][c] === 'empty') emptyList.push({ row: r, col: c });
      }
      if (stars > starsPerUnit) {
        return fail({ kind: 'unitOver', unit: 'column', index: c, stars, limit: starsPerUnit });
      }
      if (stars + emptyList.length < starsPerUnit) {
        return fail({
          kind: 'unitShort',
          unit: 'column',
          index: c,
          empties: emptyList.length,
          needed: starsPerUnit,
        });
      }
      if (stars === starsPerUnit && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'cross'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'cross',
          reason: { kind: 'unitFull', unit: 'column', index: c, placed: starsPerUnit },
        });
      } else if (starsPerUnit - stars === emptyList.length && emptyList.length > 0) {
        for (const e of emptyList) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: emptyList,
          value: 'star',
          reason: {
            kind: 'unitTight',
            unit: 'column',
            index: c,
            empties: emptyList.length,
            need: starsPerUnit - stars,
          },
        });
      }
    }

    // 5. Region quota & tightness
    const regionStars = new Map<number, number>();
    const regionEmpties = new Map<number, Coords[]>();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const id = regions[r][c];
        if (cells[r][c] === 'star') {
          regionStars.set(id, (regionStars.get(id) ?? 0) + 1);
        } else if (cells[r][c] === 'empty') {
          if (!regionEmpties.has(id)) regionEmpties.set(id, []);
          regionEmpties.get(id)!.push({ row: r, col: c });
        }
      }
    }
    for (const [id, stars] of regionStars) {
      const empties = regionEmpties.get(id) ?? [];
      if (stars > starsPerUnit) {
        return fail({ kind: 'unitOver', unit: 'region', index: id, stars, limit: starsPerUnit });
      }
      if (stars + empties.length < starsPerUnit) {
        return fail({
          kind: 'unitShort',
          unit: 'region',
          index: id,
          empties: empties.length,
          needed: starsPerUnit,
        });
      }
      if (stars === starsPerUnit && empties.length > 0) {
        for (const e of empties) { cells[e.row][e.col] = 'cross'; changed = true; }
        steps.push({
          cells: empties,
          value: 'cross',
          reason: { kind: 'unitFull', unit: 'region', index: id, placed: starsPerUnit },
        });
      } else if (starsPerUnit - stars === empties.length && empties.length > 0) {
        for (const e of empties) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: empties,
          value: 'star',
          reason: {
            kind: 'unitTight',
            unit: 'region',
            index: id,
            empties: empties.length,
            need: starsPerUnit - stars,
          },
        });
      }
    }
    for (const [id, empties] of regionEmpties) {
      if (regionStars.has(id)) continue;
      if (empties.length < starsPerUnit) {
        return fail({
          kind: 'unitShort',
          unit: 'region',
          index: id,
          empties: empties.length,
          needed: starsPerUnit,
        });
      }
      if (starsPerUnit === empties.length) {
        for (const e of empties) { cells[e.row][e.col] = 'star'; changed = true; }
        steps.push({
          cells: empties,
          value: 'star',
          reason: {
            kind: 'unitTight',
            unit: 'region',
            index: id,
            empties: empties.length,
            need: starsPerUnit,
          },
        });
      }
    }

    if (!changed) break;
  }

  const stars: Coords[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (cells[r][c] === 'star') stars.push({ row: r, col: c });
    }
  }

  return { ok: true, steps, stars };
}
