/**
 * Adapters from the two case-split rules to the schema branch shape.
 *
 * The two rule modules that used to live here, `line-case-split` and
 * `forcing-chains`, reasoned by cases already but reported their result as
 * technique deductions (`src/types/deductions.ts`) and `Hint`s. They are
 * `G28_lineCaseSplit` and `G27_forcingChains` now; the schema engine reads cases
 * in `CellId` space (`SchemaBranch` in `./types.ts`). This file is the
 * conversion and nothing else: it does not
 * enumerate cases, it does not propagate, and it does not decide soundness. A
 * caller that has already run `propagateFixedPoint` over a hypothesis hands the
 * hypothesis plus the propagation result here.
 *
 * Faithfulness notes, both of which the two rules rely on:
 *
 * - `G28_lineCaseSplit`: the hypothesis is a whole placement of the line's
 *   remaining stars, so it is several cell assumptions at once. Negating a
 *   single cell of a dead placement is only sound because the placements are
 *   exhaustive and mutually exclusive (`enumerateLinePlacements`), which is why
 *   `deadHypothesisDeductions` reproduces the technique's own
 *   "cross every candidate that only dead branches use" step.
 * - `G27_forcingChains`: the hypothesis is one cell and one value, exactly the
 *   shape `deadHypothesisDeductions` negates. A hypothesis cell that is
 *   already filled propagates to `{ ok: true, steps: [] }`, which becomes an
 *   empty surviving branch, matching the technique skipping that cell.
 *
 * Forced marks are the propagation steps in `CellId` space, deduplicated: the
 * steps carry a batch of cells per rule, several rules can name the same cell,
 * and the branch vocabulary is a set of facts.
 */

import type { Coords } from '../../types/puzzle';
import type { Propagation } from '../propagation';
import type { CellId } from './model/types';
import { coordToCellId } from './model/types';
import type { Deduction, SchemaBranch } from './types';

/** One case of `lineCaseSplit`: a complete placement and what it forces. */
export interface LineCaseSplitBranch {
  /** The line's remaining stars, placed: the case being assumed. */
  placement: Coords[];
  /** `propagateFixedPoint` seeded with `placement`, one star per cell. */
  result: Propagation;
}

/** One case of `forcingChains`: one cell set to one value, and what it forces. */
export interface ForcingChainBranch {
  cell: Coords;
  value: 'star' | 'cross';
  /** `propagateFixedPoint` seeded with `cell` set to `value`. */
  result: Propagation;
}

/** Propagation steps as deduplicated clause deductions in `CellId` space. */
function stepsToDeductions(size: number, result: Propagation): Deduction[] {
  const deductions: Deduction[] = [];
  const seen = new Set<string>();

  for (const step of result.steps) {
    const type = step.value === 'star' ? 'forceStar' : 'forceEmpty';
    for (const coord of step.cells) {
      const cell = coordToCellId(coord, size);
      const key = `${cell}|${type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deductions.push({ cell, type });
    }
  }

  return deductions;
}

function cellId(size: number, coord: Coords): CellId {
  return coordToCellId(coord, size);
}

/**
 * Convert one `lineCaseSplit` case to a `SchemaBranch`.
 *
 * `hypothesis` is every cell of the placement marked `forceStar`; `forced` is
 * the propagation trace; `contradiction` carries the typed failure when the
 * case dies. The adapters stop there: only the rules that want a chain sentence
 * (G27/G28) attach `steps`, because a rule that does not (G16, G32) is better
 * served by the short "the position dies" sentence than by a spelled-out chain.
 */
export function lineCaseSplitBranchToSchemaBranch(
  size: number,
  branch: LineCaseSplitBranch,
): SchemaBranch {
  const schemaBranch: SchemaBranch = {
    hypothesis: branch.placement.map((coord): Deduction => ({
      cell: cellId(size, coord),
      type: 'forceStar',
    })),
    forced: stepsToDeductions(size, branch.result),
  };

  if (!branch.result.ok) {
    schemaBranch.contradiction = branch.result.contradiction;
  }

  return schemaBranch;
}

/** Convert every case of one `lineCaseSplit` line enumeration. */
export function lineCaseSplitBranchesToSchemaBranches(
  size: number,
  branches: LineCaseSplitBranch[],
): SchemaBranch[] {
  return branches.map((branch) => lineCaseSplitBranchToSchemaBranch(size, branch));
}

/**
 * Convert one `forcingChains` hypothesis to a `SchemaBranch`.
 *
 * `hypothesis` is the single cell assumption; `forced` is the propagation
 * trace; `contradiction` carries the typed failure when the hypothesis dies,
 * which is what `deadHypothesisDeductions` negates back into the mark the
 * technique reports.
 */
export function forcingChainBranchToSchemaBranch(
  size: number,
  branch: ForcingChainBranch,
): SchemaBranch {
  const schemaBranch: SchemaBranch = {
    hypothesis: [
      {
        cell: cellId(size, branch.cell),
        type: branch.value === 'star' ? 'forceStar' : 'forceEmpty',
      },
    ],
    forced: stepsToDeductions(size, branch.result),
  };

  if (!branch.result.ok) {
    schemaBranch.contradiction = branch.result.contradiction;
  }

  return schemaBranch;
}

/** Convert both hypotheses tested for one cell (star first, then cross). */
export function forcingChainBranchesToSchemaBranches(
  size: number,
  branches: ForcingChainBranch[],
): SchemaBranch[] {
  return branches.map((branch) => forcingChainBranchToSchemaBranch(size, branch));
}
