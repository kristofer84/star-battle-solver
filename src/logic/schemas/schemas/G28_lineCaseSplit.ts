/**
 * G28 – Line Case-Split (branch schema, with the saturation step kept plain)
 *
 * The rule the deleted `techniques/lineCaseSplit.ts` implemented has two halves,
 * and they do not both fit the branch shape.
 *
 * **1. The split itself (`branch`).** For a row or column that still needs one
 * or two stars among at most four empty cells, enumerate every valid placement
 * of those stars (`enumerateLinePlacements`) and propagate each hypothesis to a
 * fixed point with the shared kernel in `src/logic/propagation.ts`. Every
 * placement is one case, its cells are the hypothesis, and the propagation trace
 * is what the case forces. Both consumers of `specs/schema-engine.md` §2.3 then
 * read the split:
 *
 *   - `deadHypothesisDeductions` — a placement that dies in propagation takes
 *     its cells with it: no surviving placement uses them, so they are crosses.
 *     That is the technique's "every placement that uses this cell dies" step,
 *     including its preference for the first dead branch when it wrote the
 *     sentence (`explainDeadBranch` is ported with it, so the chain prose is
 *     unchanged).
 *   - `commonDeductions` — a star forced in every surviving case is a plain
 *     deduction, which is the technique's cross-case intersection in the one
 *     form the branch pass can act on: a cell.
 *
 * **2. The saturation step (`apply`), which stayed out of the branch shape.**
 * The other half of the technique was never about one line. It collected the
 * per-line "at least one star in this subset" facts the split produces, merged
 * them with `forced-placement`'s region projections, and when the bounds summed
 * to a line's remaining stars it crossed every other empty cell of that line.
 * Its intersection fact is a *union of witnesses over the cases* ("each case
 * forces a star somewhere in {A, B}"), which is not a fact any single case
 * asserts, and it is an area bound, which the branch pass does not carry: that
 * pass emits cell marks only and the area vocabulary needs the deduction pool
 * tier 4 installs. So the step cannot be a branch rule in either direction, and
 * it is kept as a plain-pass application instead, with the technique's prose
 * (the "Two disjoint subsets" paragraph and its per-subset bullets) verbatim.
 *
 * The same boundary shows up on the input side: the projections it combines come
 * from `techniques/forcedPlacement.ts`, which is tier 2 of the migration and has
 * no schema yet. This schema calls its `findResult` for those facts, exactly as
 * the deleted technique did. When forced-placement's schema lands, that call
 * becomes a read of the deduction pool and nothing else here changes.
 *
 * Guards carried over unchanged: at least 40 cells decided before any split is
 * tried, at most 30 propagations per call, at most 2 remaining stars, at most 4
 * empty cells in the line, 2 to 4 placements, 8 propagation rounds.
 *
 * Ordering: priority 14, so the branch pass asks this split first and the
 * forcing-chain split second, matching the order the two techniques had in the
 * registry (`specs/schema-engine.md` §3 lists line-case-split before
 * forcing-chains before by-a-thread). The split that owns the dead branch owns
 * the sentence the user reads, so the order is also the copy order.
 *
 * Tier 3, priority 14: the first branch rule of the tier.
 */

import type {
  BranchSchema,
  SchemaApplication,
  SchemaBranch,
  SchemaContext,
} from '../types';
import type { Coords, PuzzleState } from '../../../types/puzzle';
import type { AreaDeduction as CanonicalAreaDeduction } from '../../../types/deductions';
import type { Propagation } from '../../propagation';
import { describeChain, propagateFixedPoint } from '../../propagation';
import type { CellId } from '../model/types';
import { coordToCellId } from '../model/types';
import {
  rowCells,
  colCells,
  regionCells,
  emptyCells,
  countStars,
  neighbors8,
  getCell,
  formatRow,
  formatCol,
  cellLabelList,
} from '../../helpers';
import { lineCaseSplitBranchesToSchemaBranches } from '../branchAdapters';
import { commonDeductions } from '../branchResolver';
import { findForcedPlacementResult } from '../../techniques/forcedPlacement';

/** Propagation rounds per case; the deleted technique's bound. */
const MAX_PROPAGATION_ITERATIONS = 8;

/** Propagation calls one call may spend across all lines. */
const PROPAGATION_BUDGET = 30;

/** Below this many decided cells no line can satisfy the split preconditions. */
const MIN_DECIDED_CELLS = 40;

/** A line is only enumerated when it needs at most this many stars. */
const MAX_REMAINING_STARS = 2;

/** A line is only enumerated when it has at most this many empty cells. */
const MAX_LINE_EMPTIES = 4;

/** A split needs at least two cases to compare and at most this many. */
const MAX_PLACEMENTS = 4;

/** One line's complete case split: the placements and what each propagates to. */
interface LineSplit {
  lineType: 'row' | 'column';
  lineId: number;
  placements: Coords[][];
  results: Propagation[];
}

/**
 * One "at least `minStars` of the line's stars are among `candidates`" fact, with
 * the sentence that names where it came from. Areas are held in `CellId` space
 * because that is the schema vocabulary; the explanation strings are the ones
 * the deleted technique wrote, kept verbatim.
 */
interface AreaFact {
  areaType: 'row' | 'column' | 'region';
  areaId: number;
  candidates: CellId[];
  minStars: number;
  explanation: string;
}

function cellKey(cell: Coords): string {
  return `${cell.row},${cell.col}`;
}

function lineCellsOf(state: PuzzleState, lineType: 'row' | 'column', lineId: number): Coords[] {
  return lineType === 'row' ? rowCells(state, lineId) : colCells(state, lineId);
}

function lineLabel(lineType: 'row' | 'column', lineId: number): string {
  return lineType === 'row' ? formatRow(lineId) : formatCol(lineId);
}

/**
 * Enumerate every valid combination of `remaining` non-adjacent stars that
 * could fill the empties of a line. Respects current adjacency to existing stars
 * and the per-unit quotas.
 *
 * Moved from `techniques/lineCaseSplit.ts` unchanged, and exported for the same
 * reason it was exported there: the test that pins the enumeration calls it
 * directly.
 */
export function enumerateLinePlacements(
  state: PuzzleState,
  lineEmpties: Coords[],
  remaining: number,
): Coords[][] {
  const { size, starsPerUnit } = state.def;
  const MAX = 32;

  // First filter: drop empties that already conflict with existing stars.
  const viable = lineEmpties.filter((cell) => {
    for (const nb of neighbors8(cell, size)) {
      if (getCell(state, nb) === 'star') return false;
    }
    const cellRegionId = state.def.regions[cell.row][cell.col];
    if (countStars(state, rowCells(state, cell.row)) >= starsPerUnit) return false;
    if (countStars(state, colCells(state, cell.col)) >= starsPerUnit) return false;
    if (countStars(state, regionCells(state, cellRegionId)) >= starsPerUnit) return false;
    return true;
  });

  if (viable.length < remaining) return [];

  const results: Coords[][] = [];

  function recurse(startIdx: number, picked: Coords[]) {
    if (picked.length === remaining) {
      results.push(picked.slice());
      return;
    }
    for (let i = startIdx; i < viable.length; i += 1) {
      if (results.length >= MAX) return;
      const cell = viable[i];

      // Adjacency to other picks.
      let conflict = false;
      for (const p of picked) {
        if (Math.abs(cell.row - p.row) <= 1 && Math.abs(cell.col - p.col) <= 1) {
          conflict = true;
          break;
        }
      }
      if (conflict) continue;

      // Per-unit quota checks accounting for previously-picked stars in the
      // same row/col/region. The viable filter only checked existing-state
      // quotas; without this, two picks in the same region/column could
      // overshoot starsPerUnit.
      const regId = state.def.regions[cell.row][cell.col];
      let pickedInRegion = 0;
      let pickedInRow = 0;
      let pickedInCol = 0;
      for (const p of picked) {
        if (state.def.regions[p.row][p.col] === regId) pickedInRegion += 1;
        if (p.row === cell.row) pickedInRow += 1;
        if (p.col === cell.col) pickedInCol += 1;
      }
      if (countStars(state, regionCells(state, regId)) + pickedInRegion + 1 > starsPerUnit) continue;
      if (countStars(state, rowCells(state, cell.row)) + pickedInRow + 1 > starsPerUnit) continue;
      if (countStars(state, colCells(state, cell.col)) + pickedInCol + 1 > starsPerUnit) continue;

      picked.push(cell);
      recurse(i + 1, picked);
      picked.pop();
    }
  }

  recurse(0, []);
  return results;
}

/**
 * Every qualifying line split on the board, in the technique's scan order (rows
 * first, then columns), within the propagation budget.
 */
function collectSplits(state: PuzzleState): LineSplit[] {
  const { size, starsPerUnit } = state.def;

  let decided = 0;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (state.cells[row][col] !== 'empty') decided += 1;
    }
  }
  if (decided < MIN_DECIDED_CELLS) return [];

  let budget = PROPAGATION_BUDGET;
  const splits: LineSplit[] = [];

  for (const lineType of ['row', 'column'] as const) {
    for (let lineId = 0; lineId < size; lineId += 1) {
      if (budget <= 0) return splits;

      const lineCellList = lineCellsOf(state, lineType, lineId);
      const lineStars = countStars(state, lineCellList);
      const remaining = starsPerUnit - lineStars;
      if (remaining <= 0) continue;

      const lineEmpties = emptyCells(state, lineCellList);
      if (lineEmpties.length === 0) continue;
      if (remaining > MAX_REMAINING_STARS) continue;
      if (lineEmpties.length > MAX_LINE_EMPTIES) continue;

      const placements = enumerateLinePlacements(state, lineEmpties, remaining);
      // Need at least two cases to compare, and a bounded set of them.
      if (placements.length < 2) continue;
      if (placements.length > MAX_PLACEMENTS) continue;

      const results: Propagation[] = [];
      for (const placement of placements) {
        if (budget <= 0) break;
        budget -= 1;
        results.push(
          propagateFixedPoint(state, { cells: placement, value: 'star' }, MAX_PROPAGATION_ITERATIONS),
        );
      }
      // The budget ran out mid-line: drop the incomplete line rather than
      // compare a partial enumeration.
      if (results.length < placements.length) continue;

      splits.push({ lineType, lineId, placements, results });
    }
  }

  return splits;
}

/**
 * Why a candidate cell may never take one of the line's stars: every placement
 * that uses it dies, and the first such dead branch is spelled out (hypothesis,
 * forced marks, the rule that breaks).
 *
 * Ported from `techniques/lineCaseSplit.ts`. The only change is the subject of
 * the conclusion: a dead placement can kill several cells at once, so the
 * sentence names the cells the split actually crosses instead of the single cell
 * the technique's caller had asked about. For a one-cell placement the sentence
 * is byte-identical to the old one.
 */
function deadBranchProse(
  split: LineSplit,
  deadCells: Coords[],
  placement: Coords[],
  result: Propagation,
): string {
  const label = lineLabel(split.lineType, split.lineId).toLowerCase();

  const deadPlacements = split.placements.filter(
    (candidate, index) =>
      !split.results[index].ok && candidate.some((cell) => deadCells.some((d) => cellKey(d) === cellKey(cell))),
  );

  const prefix =
    deadPlacements.length > 1
      ? `${deadPlacements.length} of the ${split.placements.length} ${label} placements use ${cellLabelList(deadCells)}, and none of them survive. `
      : '';

  return (
    prefix +
    describeChain({
      hypothesis: `Placing the ${label} stars at ${cellLabelList(placement)}`,
      conclusion: `no ${label} placement may use ${cellLabelList(deadCells)}`,
      result,
    })
  );
}

/**
 * One split as schema branches, with the chain prose attached to the dead cases
 * whose cells the split crosses.
 */
function splitToBranches(state: PuzzleState, split: LineSplit): SchemaBranch[] {
  const size = state.def.size;
  const cases = split.placements.map((placement, index) => ({
    placement,
    result: split.results[index],
  }));
  const branches = lineCaseSplitBranchesToSchemaBranches(size, cases);

  // A placement's cells are crosses only when no surviving placement uses them.
  // That is the technique's "used in valid" set, and it is what the prose has to
  // conclude.
  const usedInSurvivingPlacement = new Set<string>();
  for (const oneCase of cases) {
    if (!oneCase.result.ok) continue;
    for (const cell of oneCase.placement) usedInSurvivingPlacement.add(cellKey(cell));
  }

  cases.forEach((oneCase, index) => {
    if (oneCase.result.ok) return;
    const deadCells = oneCase.placement.filter(
      (cell) => !usedInSurvivingPlacement.has(cellKey(cell)),
    );
    if (deadCells.length === 0) return;
    branches[index].explanation = deadBranchProse(split, deadCells, oneCase.placement, oneCase.result);
  });

  return branches;
}

/**
 * The per-line "at least one star in this subset" facts the split produces.
 *
 * For every other line, the union of the stars the surviving cases force there.
 * Skipped when a case forces nothing in that line, and when the union covers the
 * whole line (which says nothing a line does not already say about itself).
 */
function lineAreaFacts(state: PuzzleState, splits: LineSplit[]): AreaFact[] {
  const { size } = state.def;
  const facts: AreaFact[] = [];

  for (const split of splits) {
    const surviving = split.results
      .map((result, index) => ({ result, placement: split.placements[index] }))
      .filter((oneCase) => oneCase.result.ok);
    if (surviving.length < 2) continue;

    for (const otherType of ['row', 'column'] as const) {
      for (let otherId = 0; otherId < size; otherId += 1) {
        if (otherType === split.lineType && otherId === split.lineId) continue;

        const perCaseCells: Coords[][] = [];
        let everyCaseForcesOne = true;
        for (const oneCase of surviving) {
          const stars = oneCase.result.ok ? oneCase.result.stars : [];
          const inOther = stars.filter((cell) => {
            const onLine = otherType === 'row' ? cell.row === otherId : cell.col === otherId;
            if (!onLine) return false;
            // Only cells that were empty before the case ran carry the case's
            // information; a star already on the board forces nothing.
            return state.cells[cell.row][cell.col] === 'empty';
          });
          if (inOther.length === 0) {
            everyCaseForcesOne = false;
            break;
          }
          perCaseCells.push(inOther);
        }
        if (!everyCaseForcesOne) continue;

        const unionKeys = new Set<string>();
        const unionCells: Coords[] = [];
        for (const cells of perCaseCells) {
          for (const cell of cells) {
            const key = cellKey(cell);
            if (unionKeys.has(key)) continue;
            unionKeys.add(key);
            unionCells.push(cell);
          }
        }
        if (unionCells.length === 0) continue;

        const otherEmpties = emptyCells(state, lineCellsOf(state, otherType, otherId));
        if (unionCells.length >= otherEmpties.length) continue;

        const candidateCells = unionCells.filter(
          (cell) => state.cells[cell.row][cell.col] === 'empty',
        );
        if (candidateCells.length === 0) continue;
        if (candidateCells.length >= otherEmpties.length) continue;

        const splitLabel = lineLabel(split.lineType, split.lineId);
        const otherLabel = lineLabel(otherType, otherId);
        facts.push({
          areaType: otherType,
          areaId: otherId,
          candidates: candidateCells.map((cell) => coordToCellId(cell, size)),
          minStars: 1,
          explanation: `Splitting on ${splitLabel}'s ${split.placements.length} possible placement${split.placements.length === 1 ? '' : 's'}, every case forces a star in ${otherLabel} within {${cellLabelList(candidateCells)}}.`,
        });
      }
    }
  }

  return facts;
}

/**
 * `forced-placement`'s region projections, converted to the area fact shape.
 * See the header: that rule is tier 2 and still a technique, so its facts are
 * read from its result. The explanation strings travel with them, because the
 * saturation paragraph names where each contributing bound came from.
 */
function forcedPlacementFacts(state: PuzzleState): AreaFact[] {
  const result = findForcedPlacementResult(state);
  const deductions =
    result.type === 'none'
      ? []
      : (result.deductions ?? []).filter((deduction): deduction is CanonicalAreaDeduction => deduction.kind === 'area');

  return deductions.map((deduction) => ({
    areaType: deduction.areaType,
    areaId: deduction.areaId,
    candidates: deduction.candidateCells.map((cell) => coordToCellId(cell, state.def.size)),
    minStars: deduction.starsRequired ?? deduction.minStars ?? 0,
    explanation: deduction.explanation ?? deduction.technique,
  }));
}

/**
 * The saturation step, ported from the deleted technique's `trySaturationHint`:
 * on a line whose remaining stars are exactly accounted for by disjoint
 * "at least k stars in this subset" bounds, every other empty cell of the line is
 * a cross, and the explanation names each contributing bound and its source.
 */
function trySaturation(
  facts: AreaFact[],
  state: PuzzleState,
): {
  lineType: 'row' | 'column';
  lineId: number;
  remaining: number;
  crosses: Coords[];
  selected: Array<{ fact: AreaFact; emptyCandidates: Coords[] }>;
  explanation: string;
} | null {
  const { size, starsPerUnit } = state.def;

  for (const lineType of ['row', 'column'] as const) {
    for (let lineId = 0; lineId < size; lineId += 1) {
      const lineCellList = lineCellsOf(state, lineType, lineId);
      const remaining = starsPerUnit - countStars(state, lineCellList);
      if (remaining <= 0) continue;

      const lineEmpties = emptyCells(state, lineCellList);
      if (lineEmpties.length === 0) continue;

      const candidates = facts
        .filter((fact) => fact.areaType === lineType && fact.areaId === lineId)
        .map((fact) => {
          const emptyCandidates = fact.candidates
            .map((cell) => ({ row: Math.floor(cell / size), col: cell % size }))
            .filter((cell) => state.cells[cell.row][cell.col] === 'empty');
          return { fact, emptyCandidates, minStars: fact.minStars };
        })
        .filter((candidate) => candidate.emptyCandidates.length > 0 && candidate.minStars >= 1)
        .filter((candidate) => candidate.emptyCandidates.length < lineEmpties.length);

      if (candidates.length === 0) continue;
      if (candidates.length > 12) continue;

      const count = candidates.length;
      for (let mask = 1; mask < 1 << count; mask += 1) {
        let sum = 0;
        const selected: typeof candidates = [];
        for (let i = 0; i < count; i += 1) {
          if (mask & (1 << i)) {
            selected.push(candidates[i]);
            sum += candidates[i].minStars;
            if (sum > remaining) break;
          }
        }
        if (sum !== remaining) continue;

        const seen = new Set<string>();
        let disjoint = true;
        for (const candidate of selected) {
          for (const cell of candidate.emptyCandidates) {
            const key = cellKey(cell);
            if (seen.has(key)) {
              disjoint = false;
              break;
            }
            seen.add(key);
          }
          if (!disjoint) break;
        }
        if (!disjoint) continue;

        const crosses = lineEmpties.filter((cell) => !seen.has(cellKey(cell)));
        if (crosses.length === 0) continue;

        const label = lineLabel(lineType, lineId);
        const bullets = selected.map((subset) => {
          const cellsStr = cellLabelList(subset.emptyCandidates);
          const where = subset.fact.explanation;
          return `• ≥${subset.minStars} star${subset.minStars === 1 ? '' : 's'} in {${cellsStr}}  —  ${where}`;
        });

        const explanation =
          `${label} needs ${remaining} more star${remaining === 1 ? '' : 's'}. ` +
          `Two disjoint subsets together account for all of them, so every other empty cell in ${label.toLowerCase()} must be a cross:\n` +
          bullets.join('\n');

        return {
          lineType,
          lineId,
          remaining,
          crosses,
          selected: selected.map((subset) => ({
            fact: subset.fact,
            emptyCandidates: subset.emptyCandidates,
          })),
          explanation,
        };
      }
    }
  }

  return null;
}

export const G28Schema: BranchSchema = {
  id: 'G28_lineCaseSplit',
  kind: 'core',
  priority: 14,
  tier: 3,
  /**
   * The saturation step. Not a branch rule: see the header for why the
   * intersection fact it needs cannot be stated per case, and why area bounds do
   * not survive the branch pass.
   */
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    const splits = collectSplits(state);
    if (splits.length === 0) return [];

    const facts = [...lineAreaFacts(state, splits), ...forcedPlacementFacts(state)];
    const saturation = trySaturation(facts, state);
    if (!saturation) return [];

    const size = state.def.size;
    return [
      {
        schemaId: 'G28_lineCaseSplit',
        params: {
          lineType: saturation.lineType,
          lineId: saturation.lineId,
          remaining: saturation.remaining,
          crosses: saturation.crosses,
          subsets: saturation.selected.map((subset) => ({
            areaType: subset.fact.areaType,
            areaId: subset.fact.areaId,
            minStars: subset.fact.minStars,
          })),
        },
        deductions: saturation.crosses.map((cell) => ({
          cell: coordToCellId(cell, size),
          type: 'forceEmpty' as const,
        })),
        explanation: {
          schemaId: 'G28_lineCaseSplit',
          steps: [
            {
              kind: 'branchChain',
              entities: {
                text: saturation.explanation,
                unit: { kind: saturation.lineType, areaId: saturation.lineId },
                cells: saturation.crosses.map((cell) => coordToCellId(cell, size)),
              },
            },
          ],
        },
      },
    ];
  },
  /**
   * One line's split: the first line whose cases kill a placement, otherwise the
   * first line whose surviving cases share a forced star. Cases are never mixed
   * across lines — a branch array is one complete split of one unit, which is
   * what makes the hypothesis negations sound.
   */
  async branch(ctx: SchemaContext): Promise<SchemaBranch[]> {
    const state = ctx.puzzleState;
    if (!state) return [];

    let firstIntersection: SchemaBranch[] | null = null;
    for (const split of collectSplits(state)) {
      const branches = splitToBranches(state, split);
      // A dead case needs no second line: its negation is a forced mark.
      if (branches.some((branch) => branch.contradiction)) return branches;
      if (!firstIntersection && commonDeductions(branches).length > 0) {
        firstIntersection = branches;
      }
    }

    return firstIntersection ?? [];
  },
};
