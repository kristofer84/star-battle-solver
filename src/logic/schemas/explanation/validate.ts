/**
 * The invariants a (claim, deduction) pair has to satisfy before a hint exists.
 *
 * These are checks on structure, not on prose, which is why they hold for every
 * schema: a claim that is not a mark cannot be emitted as one, a mark cannot be
 * missing from the claims, a reason cannot be about a different cell, and a band
 * budget cannot contain a contribution that is not exact.
 */
import type { BoardState } from '../model/types';
import type { SchemaDeduction } from '../types';
import type { CellClaim, Reason } from './claims';

export interface ClaimProblem {
  cell?: number;
  problem: string;
}

function cellsOf(reason: Reason): number[] | null {
  switch (reason.kind) {
    case 'unitQuota':
    case 'confinement':
    case 'saturation':
    case 'lastSharedCandidate':
    case 'areaQuota':
    case 'cageQuota':
    case 'intersectionCap':
    case 'bandFill':
    case 'windows':
    case 'runCells':
    case 'twoOfThreeInUnit':
    case 'oneOfTwoInUnit':
    case 'blockStar':
    case 'fish':
    case 'nRooks':
    case 'adjacency':
    case 'sharedQuota':
    case 'differential':
    case 'composite':
    case 'seaIsolation':
    case 'caseCommon':
    case 'lineSaturation':
    case 'otherUnitStars':
      return reason.cells;
    case 'linePattern':
      return reason.verdict;
    case 'projection':
      return reason.candidates;
    case 'lockedLine':
      return reason.outside;
    case 'pattern':
      return reason.proved;
    case 'allCompletions':
      return reason.cells;
    case 'bandOutside':
      return reason.outside;
    case 'maxPacking':
      return reason.cells;
    case 'setAssumption':
      return reason.assumed;
    case 'wouldStarve':
      return reason.viable;
    case 'exhaustedCase':
      return [reason.assumption.cell];
  }
}

/**
 * Check that `claims` describes exactly `deductions` on `state`.
 *
 * Returns the problems found; an application with any problem must be dropped
 * rather than shown, because the alternative - repairing the text - is what
 * produced six wrong explanations in a row.
 */
export function validateClaims(
  claims: CellClaim[],
  deductions: SchemaDeduction[],
  state: BoardState,
): ClaimProblem[] {
  const problems: ClaimProblem[] = [];
  const size = state.size;

  const deductionByCell = new Map<number, 'star' | 'cross'>();
  for (const deduction of deductions) {
    if ('kind' in deduction) continue;
    deductionByCell.set(deduction.cell, deduction.type === 'forceStar' ? 'star' : 'cross');
  }

  const claimedCells = new Set<number>();
  for (const claim of claims) {
    if (claim.context === true) {
      if (deductionByCell.has(claim.cell)) {
        problems.push({ cell: claim.cell, problem: 'context claim is also a deduction' });
      }
      continue;
    }
    claimedCells.add(claim.cell);
    const deductionValue = deductionByCell.get(claim.cell);
    if (deductionValue === undefined) {
      problems.push({ cell: claim.cell, problem: `mark claim has no deduction` });
    } else if (deductionValue !== claim.value) {
      problems.push({ cell: claim.cell, problem: `claim says ${claim.value}, deduction says ${deductionValue}` });
    }

    const reasonCells = cellsOf(claim.reason);
    // A reason may be about the cells that *block* the mark instead of containing
    // it: `wouldStarve` names what a unit would be left with, `bandOutside` the
    // unit's out-of-band cells the mark touches, `setAssumption` the set whose
    // members touch it. For those the cell's presence in the list would be the
    // opposite of what the sentence claims. Every other reason states the mark's
    // own unit or set, so the cell has to appear in it.
    const blocking =
      claim.reason.kind === 'wouldStarve' ||
      claim.reason.kind === 'bandOutside' ||
      claim.reason.kind === 'setAssumption';
    if (reasonCells && !blocking && !reasonCells.includes(claim.cell)) {
      problems.push({ cell: claim.cell, problem: `reason does not mention the cell` });
    }
    if (claim.cell < 0 || claim.cell >= size * size) {
      problems.push({ cell: claim.cell, problem: 'cell out of bounds' });
    }
    if (claim.reason.kind === 'cageQuota') {
      // The argument is: every empty cell of the band lies inside one of the
      // band's blocks, so each block holds one star; the blocks wholly inside
      // the unit are as many as the stars it has left, so they account for all
      // of them. A candidate outside the band's blocks, a unit block that is not
      // one of them, a mark inside the unit's blocks, or a star count that does
      // not match the block count is a step the sentence would overclaim.
      const key = (block: number[]) => [...block].sort((a, b) => a - b).join(',');
      const blockCells = new Set<number>(claim.reason.blocks.flat());
      const bandBlockCells = new Set<number>(claim.reason.bandBlocks.flat());
      const bandBlockKeys = new Set(claim.reason.bandBlocks.map(key));
      if (claim.reason.cells.some((cell) => blockCells.has(cell))) {
        problems.push({ cell: claim.cell, problem: 'cageQuota marks a cell inside its blocks' });
      }
      if (claim.reason.candidates.some((cell) => !bandBlockCells.has(cell))) {
        problems.push({ cell: claim.cell, problem: 'cageQuota candidate lies outside the band blocks' });
      }
      // Exact block identity, not just membership of their cells: a 2×2 block
      // straddling two of the band's blocks is a different set, and only the
      // band's own blocks are known to hold one star each.
      for (const block of claim.reason.blocks) {
        if (!bandBlockKeys.has(key(block))) {
          problems.push({ cell: claim.cell, problem: 'cageQuota block is not one of the band blocks' });
          break;
        }
      }
      if (claim.reason.quota !== claim.reason.blocks.length) {
        problems.push({ cell: claim.cell, problem: 'cageQuota quota does not match its block count' });
      }
    }
    if (claim.reason.kind === 'allCompletions') {
      // "All N completions" needs an N. Zero is not a number of completions to
      // agree over: a board with none has no completion to place anything, and
      // the mark would be vacuously forced.
      if (claim.reason.completions < 1) {
        problems.push({ cell: claim.cell, problem: 'allCompletions states no completion' });
      }
    }
    if (claim.reason.kind === 'saturation' || claim.reason.kind === 'confinement') {
      const budget = claim.reason.budget;
      const committed = budget.contributions.reduce((sum, c) => sum + c.stars, 0);
      if (committed + budget.remainingForTarget !== budget.needInBand) {
        problems.push({ cell: claim.cell, problem: 'band budget does not close' });
      }
      for (const contribution of budget.contributions) {
        if (!contribution.exact) {
          problems.push({ cell: claim.cell, problem: `contribution for region ${contribution.region} is not exact` });
        }
      }
    }
  }

  for (const cellId of deductionByCell.keys()) {
    if (!claimedCells.has(cellId)) {
      problems.push({ cell: cellId, problem: 'deduction has no claim' });
    }
  }

  return problems;
}
