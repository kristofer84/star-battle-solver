/**
 * G35 – Forced Placement (projection schema, emits deductions only)
 *
 * A region that still needs `remaining` stars has a finite list of ways to place
 * them: non-adjacent, on empty cells, clear of existing stars, and without
 * overfilling a row or a column. Two facts follow from that list, and neither is
 * a cell mark on its own:
 *
 *   - **Candidate restriction.** When the quota filter removes some of the
 *     region's empty cells, the surviving cells are the only places its stars
 *     can go: a region-level bound with `minStars = remaining`.
 *   - **Line projection.** If every surviving placement puts at least k stars in
 *     row r, then row r holds at least k of them, among the region's candidate
 *     cells in r. Same for a column.
 *
 * Those are bounds, not placements, so a schema that emitted them as hints would
 * be guessing which line the reader should combine them with. This schema emits
 * them as `area` deductions and nothing else; two consumers read them:
 *
 *   1. `G28_lineCaseSplit`'s saturation step, which sums disjoint bounds over one
 *      line and crosses the rest of the line when they account for its remaining
 *      stars. It reads the same facts through
 *      {@link findForcedPlacementAreaFacts} — the function this schema's
 *      `apply()` is built on — so the projection survives the technique's
 *      deletion unchanged. The deleted `techniques/forcedPlacement.ts` was that
 *      function's caller until port 35.
 *   2. `src/logic/mainSolver.ts`'s `resolveLineSaturation`, which reads the same
 *      bounds out of the deduction pool. That pool currently receives cell
 *      deductions only (`techniques/schemaBased.ts`), so on today's wiring the
 *      projections reach a hint through G28 and not through `mainSolver`. The
 *      bridge in `deductionBridge.ts` already maps this variant; wiring the pool
 *      is tier 4 of `specs/schema-engine.md`, not this port.
 *
 * What the deleted technique also emitted was a *hint*: cells that appear in
 * every placement are stars. That rule is `G19_regionCandidates` (tier 2,
 * priority 19) — "a candidate in every placement is a star, a candidate in no
 * placement is a cross" — and it runs before this schema. The two enumerations
 * differ only in their bounds (22 candidates vs 20 empty cells per region), so
 * the star case stays covered; what G19 additionally states is the crosses,
 * which this schema never did.
 *
 * Tier 2, priority 35: the last projection rule of the tier. It is not a hint
 * rule, so it must not shadow the branch pass: `findBestSchemaApplication`
 * ignores applications that carry no cell deduction (see `runtime.ts`). That is
 * the same guard G3_lockedLine and G4_adjacentUnits needed.
 */

import type {
  AreaDeduction,
  ExplanationInstance,
  Schema,
  SchemaApplication,
  SchemaContext,
} from '../types';
import type { Coords, PuzzleState } from '../../../types/puzzle';
import { coordToCellId } from '../model/types';
import type { CellId } from '../model/types';
import { regionCells, emptyCells, idToLetter, formatRow, formatCol } from '../../helpers';
import { getPuzzleCache } from '../../puzzleCache';
import { getRegionPlacements } from '../../regionCandidatesCache';

const SCHEMA_ID = 'G35_forcedPlacement';

/**
 * One projection fact: `minStars` of a region's remaining stars sit inside
 * `candidates`, which are cells of one row, one column or the region itself.
 * `explanation` is the sentence G28's saturation paragraph names the bound with.
 */
export interface ForcedPlacementAreaFact {
  areaType: 'row' | 'column' | 'region';
  areaId: number;
  /** The region whose placements produced the bound. */
  regionId: number;
  candidates: CellId[];
  minStars: number;
  explanation: string;
}

/**
 * The region's placements that respect the row and column quotas, or null when
 * the region gives this rule nothing to say (no stars left, no placements, or
 * too many empty cells to enumerate).
 */
function quotaFilteredPlacements(
  state: PuzzleState,
  regionId: number,
): { placements: Coords[][]; remaining: number } | null {
  const { starsPerUnit } = state.def;
  const regionPlacements = getRegionPlacements(state, regionId);
  if (regionPlacements === null) return null;
  if (regionPlacements.starsNeeded <= 0) return null;
  if (regionPlacements.placements.length === 0) return null;

  const cache = getPuzzleCache(state);
  const placements = regionPlacements.placements.filter((placement) => {
    const rowAdd = new Map<number, number>();
    const colAdd = new Map<number, number>();
    for (const cell of placement) {
      rowAdd.set(cell.row, (rowAdd.get(cell.row) ?? 0) + 1);
      colAdd.set(cell.col, (colAdd.get(cell.col) ?? 0) + 1);
    }
    for (const [row, count] of rowAdd) {
      if (cache.rowStars[row] + count > starsPerUnit) return false;
    }
    for (const [col, count] of colAdd) {
      if (cache.colStars[col] + count > starsPerUnit) return false;
    }
    return true;
  });
  if (placements.length === 0) return null;

  return { placements, remaining: regionPlacements.starsNeeded };
}

/** The cells that some surviving placement could use, in placement order. */
function unionCandidatesFromPlacements(placements: Coords[][]): Coords[] {
  const seen = new Set<string>();
  const out: Coords[] = [];
  for (const placement of placements) {
    for (const cell of placement) {
      const key = `${cell.row},${cell.col}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cell);
    }
  }
  return out;
}

/** The region's own bound, when the quota filter narrowed its candidate set. */
function regionFact(
  state: PuzzleState,
  regionId: number,
  remaining: number,
  candidateCells: Coords[],
): ForcedPlacementAreaFact | null {
  const empties = emptyCells(state, regionCells(state, regionId));
  if (candidateCells.length >= empties.length) return null;
  if (candidateCells.length < remaining) return null;

  return {
    areaType: 'region',
    areaId: regionId,
    regionId,
    candidates: candidateCells.map((cell) => coordToCellId(cell, state.def.size)),
    minStars: remaining,
    explanation: `Region ${idToLetter(regionId)} needs ${remaining} star(s) but has only ${candidateCells.length} candidate cells left after filtering out placements that break a quota.`,
  };
}

/**
 * One row and one column bound per line the placements touch: at least
 * `minInLine` of the region's stars go there, among the region's candidate cells
 * in that line. A line the candidates already cover completely says nothing, so
 * it is skipped.
 */
function projectionFacts(
  state: PuzzleState,
  regionId: number,
  placements: Coords[][],
  candidateCells: Coords[],
): ForcedPlacementAreaFact[] {
  if (placements.length === 0) return [];
  const { size } = state.def;
  const facts: ForcedPlacementAreaFact[] = [];

  const rowsTouched = new Set<number>();
  const colsTouched = new Set<number>();
  for (const cell of candidateCells) {
    rowsTouched.add(cell.row);
    colsTouched.add(cell.col);
  }

  for (const row of rowsTouched) {
    let minInRow = Infinity;
    for (const placement of placements) {
      const count = placement.reduce((acc, cell) => acc + (cell.row === row ? 1 : 0), 0);
      if (count < minInRow) minInRow = count;
    }
    if (minInRow < 1) continue;

    const rowCands = candidateCells.filter((cell) => cell.row === row);
    if (rowCands.length === 0) continue;
    const rowEmpties = emptyCells(
      state,
      Array.from({ length: size }, (_, col) => ({ row, col })),
    );
    if (rowCands.length === rowEmpties.length) continue;

    facts.push({
      areaType: 'row',
      areaId: row,
      regionId,
      candidates: rowCands.map((cell) => coordToCellId(cell, size)),
      minStars: minInRow,
      explanation: `Every quota-respecting placement of region ${idToLetter(regionId)}'s stars puts at least ${minInRow} of them in ${formatRow(row)}.`,
    });
  }

  for (const col of colsTouched) {
    let minInCol = Infinity;
    for (const placement of placements) {
      const count = placement.reduce((acc, cell) => acc + (cell.col === col ? 1 : 0), 0);
      if (count < minInCol) minInCol = count;
    }
    if (minInCol < 1) continue;

    const colCands = candidateCells.filter((cell) => cell.col === col);
    if (colCands.length === 0) continue;
    const colEmpties = emptyCells(
      state,
      Array.from({ length: size }, (_, row) => ({ row, col })),
    );
    if (colCands.length === colEmpties.length) continue;

    facts.push({
      areaType: 'column',
      areaId: col,
      regionId,
      candidates: colCands.map((cell) => coordToCellId(cell, size)),
      minStars: minInCol,
      explanation: `Every quota-respecting placement of region ${idToLetter(regionId)}'s stars puts at least ${minInCol} of them in ${formatCol(col)}.`,
    });
  }

  return facts;
}

/**
 * Every area fact this rule can state for the position, in one pass.
 *
 * This is the function `G28_lineCaseSplit` reads. It is pure over the position
 * and returns nothing for a region whose placements cost more than the cache's
 * own enumeration bound, so a caller can ask it at any point of a solve.
 */
export function findForcedPlacementAreaFacts(state: PuzzleState): ForcedPlacementAreaFact[] {
  const facts: ForcedPlacementAreaFact[] = [];
  const cache = getPuzzleCache(state);

  for (const regionId of cache.regionCellsById.keys()) {
    const data = quotaFilteredPlacements(state, regionId);
    if (!data) continue;

    const candidateCells = unionCandidatesFromPlacements(data.placements);
    const regionBound = regionFact(state, regionId, data.remaining, candidateCells);
    if (regionBound) facts.push(regionBound);
    facts.push(...projectionFacts(state, regionId, data.placements, candidateCells));
  }

  return facts;
}

function buildExplanation(fact: ForcedPlacementAreaFact): ExplanationInstance {
  if (fact.areaType === 'region') {
    return {
      schemaId: SCHEMA_ID,
      steps: [
        {
          kind: 'regionProjection',
          entities: {
            mode: 'region',
            region: { kind: 'region', id: `region_${fact.regionId}`, regionId: fact.regionId },
            candidates: fact.candidates,
            minStars: fact.minStars,
            cells: [...fact.candidates],
          },
        },
      ],
    };
  }

  return {
    schemaId: SCHEMA_ID,
    steps: [
      {
        kind: 'regionProjection',
        entities: {
          mode: 'line',
          region: { kind: 'region', id: `region_${fact.regionId}`, regionId: fact.regionId },
          unit: {
            kind: fact.areaType,
            id: fact.areaType === 'row' ? `row_${fact.areaId}` : `col_${fact.areaId}`,
            areaId: fact.areaId,
          },
          candidates: fact.candidates,
          minStars: fact.minStars,
          cells: [...fact.candidates],
        },
      },
    ],
  };
}

export const G35Schema: Schema = {
  id: SCHEMA_ID,
  kind: 'core',
  priority: 35,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { puzzleState: state } = ctx;
    // The rule enumerates placements through the solver's own region cache, so
    // it needs the PuzzleState. A BoardState-only caller gets no applications.
    if (!state) return [];

    return findForcedPlacementAreaFacts(state).map((fact): SchemaApplication => {
      const deduction: AreaDeduction = {
        kind: 'area',
        areaType: fact.areaType,
        areaId: fact.areaId,
        candidates: fact.candidates,
        minStars: fact.minStars,
      };

      return {
        schemaId: SCHEMA_ID,
        params: {
          areaType: fact.areaType,
          areaId: fact.areaId,
          minStars: fact.minStars,
          candidateCount: fact.candidates.length,
        },
        deductions: [deduction],
        explanation: buildExplanation(fact),
      };
    });
  },
};
