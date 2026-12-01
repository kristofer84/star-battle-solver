/**
 * The one place a case split is written as a sentence.
 *
 * A propagation trace is typed (`ChainReason`, `Contradiction` in
 * `src/logic/propagation.ts`): cells, a unit and its index, how many stars or
 * empty cells the rule counted. This module turns those numbers into the clause
 * the sentence needs, and assembles the sentence around them:
 *
 *   "If R3C4 were a cross, then R3C8 and R3C9 must be stars (row 3 has 2 empty
 *    cells left and needs 2 more stars), but …, so R3C4 cannot be a cross."
 *
 * Two wording bugs are why this lives here and not next to the propagation:
 * "region D has only 1 empty cell for 2 stars" was a tightness rule rendered as
 * a shortfall, and "Placing the row 2 stars at R2C9" stated a tested hypothesis
 * as a move the hint was making. Both were logic edits while the strings lived
 * in `propagation.ts` and the rules that built them. Here the numbers cannot
 * drift from the sentence, and a rephrasing is one function.
 */
import type { ChainReason, ChainStep } from '../../propagation';
import type { CaseFailure, LinePlacement } from './claims';
import { coordToCellId } from '../model/types';
import type { CellId } from '../model/types';
import { bandLabel, blockLabel, cellLabel, cellListLabel, regionListLabel, starWord, unitLabel } from './labels';

/** `a star` / `stars`, `a cross` / `crosses`. */
function valueWord(value: 'star' | 'cross', plural: boolean): string {
  if (value === 'star') return plural ? 'stars' : 'a star';
  return plural ? 'crosses' : 'a cross';
}

/** The `unitLabel` shape, from the three fields the unions carry separately. */
function unitRef(unit: 'row' | 'column' | 'region', index: number) {
  return { kind: unit, index };
}

function cellsText(cells: CellId[], size: number): string {
  // The marks and the cells a case assumed are never summarised: the reader has
  // to find each one on the board.
  return cellListLabel(cells, size, cells.length);
}

/**
 * The rule that forced a batch of marks, as a parenthetical clause:
 * "adjacent to the star at R3C4", "row 3 already has 2 stars".
 */
export function renderChainReason(reason: ChainReason, size: number): string {
  switch (reason.kind) {
    case 'adjacent':
      return `adjacent to the star at ${cellLabel(coordToCellId(reason.star, size), size)}`;
    case 'twoByTwo':
      return `the 2×2 block at ${cellLabel(coordToCellId(reason.blockTopLeft, size), size)} already holds a star`;
    case 'unitFull':
      return `${unitLabel(unitRef(reason.unit, reason.index))} already has ${reason.placed} ${starWord(reason.placed)}`;
    case 'unitTight': {
      // Both numbers, on purpose: "has 1 empty cell for 2 stars" read as a
      // shortfall when the rule is "exactly enough left, so all of them are
      // stars".
      const cells = `${reason.empties} empty ${reason.empties === 1 ? 'cell' : 'cells'} left`;
      const stars = `needs ${reason.need} more ${starWord(reason.need)}`;
      return `${unitLabel(unitRef(reason.unit, reason.index))} has ${cells} and ${stars}`;
    }
  }
}

/**
 * Why a case cannot hold, as a clause: "the stars at R3C8 and R3C9 are
 * adjacent", "region D already has 2 stars", "a full search finds no completion
 * with that mark".
 */
export function renderContradiction(failure: CaseFailure, size: number): string {
  switch (failure.kind) {
    case 'adjacentStars':
      return `the stars at ${cellLabel(coordToCellId(failure.a, size), size)} and ${cellLabel(coordToCellId(failure.b, size), size)} are adjacent`;
    case 'twoByTwo':
      return `the 2×2 block at ${cellLabel(coordToCellId(failure.blockTopLeft, size), size)} would hold more than one star`;
    case 'unitOver':
      return `${unitLabel(unitRef(failure.unit, failure.index))} would hold ${failure.stars} stars instead of ${failure.limit}`;
    case 'unitShort':
      return `${unitLabel(unitRef(failure.unit, failure.index))} could no longer reach ${failure.needed} stars`;
    case 'alreadyFilled':
      return `${cellLabel(coordToCellId(failure.cell, size), size)} is already filled`;
    case 'noCompletion':
      return 'a full search finds no completion with that mark';
    case 'blockHoldsRegionStar':
      return (
        `the 2×2 window ${blockLabel(failure.block, size)} has to hold one of ` +
        `${regionListLabel([failure.region])}'s stars and its other ${failure.crosses} cells are already crosses`
      );
    case 'packingUsesCell':
      return (
        `${bandText(failure.band)} place their remaining stars in non-overlapping 2×2 windows, ` +
        `and every such packing uses ${cellLabel(failure.cell, size)}`
      );
    case 'blockCapacity':
      return (
        `${bandText(failure.band)} would then have to place the ${failure.need} ` +
        `${starWord(failure.need)} it still needs in the ${failure.freeCells.length} cells that do not ` +
        `touch ${cellLabel(failure.pivot, size)}, and the ${failure.blocks} disjoint ` +
        `2×2 ${failure.blocks === 1 ? 'block' : 'blocks'} that cover those cells and hold no star can ` +
        `take at most ${failure.blocks} of them`
      );
  }
}

function bandText(band: { kind: 'rowBand' | 'colBand'; indices: number[] }): string {
  return bandLabel(band.indices, band.kind === 'rowBand' ? 'row' : 'column');
}

export interface DescribeChainOptions {
  /** The single cell the case assumed. */
  assumption: { cell: CellId; value: 'star' | 'cross' };
  /** The whole placement the case assumed, when it was more than one cell (G28). */
  placement?: LinePlacement;
  contradiction: CaseFailure;
  /** The propagation trace; empty when the case died on its own seed. */
  steps: ChainStep[];
  /** How many forced steps to spell out before summarising the rest. */
  maxSteps?: number;
  size: number;
}

/**
 * Render hypothesis → forced marks → contradiction in one sentence.
 *
 * A case that dies on its own seed has no forced marks to spell out, so it gets
 * the contradiction straight after the hypothesis:
 *
 *   "If R3C4 were a star, the position dies: the stars at R3C4 and R3C5 are
 *    adjacent, so R3C4 cannot be a star."
 *
 * A case that assumed a whole line placement names the placement and concludes
 * about every placement of that line, and says how many of the line's
 * placements the dead ones are when there is more than one:
 *
 *   "If row 2's star sat at R2C9, then …, but column 5 could no longer reach 2
 *    stars, so no row 2 placement may use R2C9."
 */
export function describeChain({
  assumption,
  placement,
  contradiction,
  steps,
  maxSteps = 3,
  size,
}: DescribeChainOptions): string {
  const prefix = placement && placement.deadPlacements > 1
    ? `${placement.deadPlacements} of the ${placement.totalPlacements} ` +
      `${unitLabel(placement.line)} placements use ${cellsText(placement.deadCells, size)}, ` +
      'and none of them survive. '
    : '';

  const hypothesis = placement
    ? `${unitLabel(placement.line)}'s ${starWord(placement.cells.length)} sat at ${cellsText(placement.cells, size)}`
    : `${cellLabel(assumption.cell, size)} were ${assumption.value === 'star' ? 'a star' : 'a cross'}`;

  const conclusion = placement
    ? `no ${unitLabel(placement.line)} placement may use ${cellsText(placement.deadCells, size)}`
    : `${cellLabel(assumption.cell, size)} cannot be ${assumption.value === 'star' ? 'a star' : 'a cross'}`;

  const failure = renderContradiction(contradiction, size);

  if (steps.length === 0) {
    return `${prefix}If ${hypothesis}, the position dies: ${failure}, so ${conclusion}.`;
  }

  const clause = (step: ChainStep) =>
    `${cellsText(step.cells.map((coord) => coordToCellId(coord, size)), size)} must be ` +
    `${valueWord(step.value, step.cells.length > 1)} (${renderChainReason(step.reason, size)})`;

  // Short chains read as one sequence. Long ones show the first forced batch
  // and the last few (the ones next to the contradiction), so the reader sees
  // both how it starts and what breaks, without a wall of intermediate marks.
  let parts: string[];
  if (steps.length <= maxSteps) {
    parts = steps.map(clause);
  } else {
    const head = steps[0];
    const tail = steps.slice(-(maxSteps - 1));
    const omitted = steps.slice(1, steps.length - (maxSteps - 1));
    const omittedCells = omitted.reduce((sum, step) => sum + step.cells.length, 0);
    parts = [
      clause(head),
      `… ${omittedCells} further forced ${omittedCells === 1 ? 'mark' : 'marks'} …`,
      ...tail.map(clause),
    ];
  }

  return `${prefix}If ${hypothesis}, then ${parts.join(', then ')}, but ${failure}, so ${conclusion}.`;
}
