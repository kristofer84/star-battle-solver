/**
 * G31 – At Sea
 *
 * A unit is "at sea" when the cells it still needs a star in are all cells that
 * another unit has already staked a claim on. Concretely: a unit U still needs
 * `remaining` stars; a cell of U is *claimed* when one of the other units
 * through it (its column or region if U is a row, its row or region if U is a
 * column, its row or column if U is a region) is itself tight — as many empty
 * cells as stars still to place — so every one of that unit's empty cells is a
 * star. If exactly `remaining` of U's empty cells are claimed, those cells are
 * all stars, because U has no other place to put the stars it owes.
 *
 * That is the whole rule of the deleted `techniques/atSea.ts`, kept with its
 * arithmetic and its unit order (rows, then columns, then regions) so the port
 * answers on the same states with the same cells.
 *
 * It is stated in the wider deduction vocabulary, not as a bag of cell marks.
 * The claim that makes a cell a star is a quota fact about another unit, so it
 * travels as an `area` deduction over that unit's candidates; the accounting
 * inside U travels as an `exclusive-set` ("exactly `remaining` of these cells
 * are stars", and there are `remaining` of them); the cell marks are the
 * conclusion, and the ones the runtime and the verifier act on.
 *
 * What the port does not keep: the old body's `place-cross` arm. It fired when
 * `empties.length - remaining === 0` together with `isolated.length < remaining`,
 * i.e. when the unit had exactly as many empties as stars left — in which case
 * every one of them is a star, so crossing the "non-isolated" ones contradicts
 * the very quota the arm reasons from. It was unsound whenever it fired, so it
 * is dropped rather than ported. No corpus state made it visible: the rule never
 * won a hint on the example board, the mid-solve boards or the regression
 * states, which is why nothing observable changed. The cases from the deleted
 * `tests/atSea.test.ts` live on in `tests/schemaG31AtSea.test.ts`, that arm's
 * board included.
 *
 * Tier 3, priority 31: a counting rule over isolation, after the shape rows and
 * the other search-shaped schemas (G27-G30) in tier 3. Every one of its
 * conclusions is a quota consequence that G2 or E1 already reach on a
 * consistent board; it earns its place as the home of the rule, not as new
 * power.
 */

import type {
  Schema,
  SchemaApplication,
  SchemaContext,
  ExplanationInstance,
  SchemaDeduction,
} from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord } from '../model/types';
import type { CellClaim } from '../explanation/claims';

type UnitKind = 'row' | 'column' | 'region';

interface UnitView {
  kind: UnitKind;
  /** Row index, column index or region id, as the board stores it. */
  areaId: number;
  /** `row_3` / `col_3` / `region_3`, the group id shape the phrasing helpers read. */
  groupId: string;
  cells: CellId[];
  starsRequired: number;
  starsPlaced: number;
  empties: CellId[];
  remaining: number;
}

function collectUnits(state: BoardState): UnitView[] {
  const units: UnitView[] = [];
  const push = (kind: UnitKind, areaId: number, groupId: string, cells: CellId[], starsRequired: number) => {
    const empties: CellId[] = [];
    let starsPlaced = 0;
    for (const cellId of cells) {
      const cellState = state.cellStates[cellId];
      if (cellState === CellState.Star) starsPlaced += 1;
      else if (cellState === CellState.Unknown) empties.push(cellId);
    }
    units.push({
      kind,
      areaId,
      groupId,
      cells,
      starsRequired,
      starsPlaced,
      empties,
      remaining: starsRequired - starsPlaced,
    });
  };

  for (const row of state.rows) push('row', row.rowIndex, `row_${row.rowIndex}`, row.cells, row.starsRequired);
  for (const col of state.cols) push('column', col.colIndex, `col_${col.colIndex}`, col.cells, col.starsRequired);
  for (const region of state.regions) push('region', region.id, `region_${region.id}`, region.cells, region.starsRequired);
  return units;
}

/** A unit that has exactly as many empty cells as stars still to place. */
function isTight(unit: UnitView): boolean {
  return unit.remaining > 0 && unit.empties.length === unit.remaining;
}

interface UnitIndex {
  row: UnitView[];
  column: UnitView[];
  region: Map<number, UnitView>;
  /** Region id per cell, so a cell's region unit can be found in O(1). */
  regionOf: Int32Array;
}

function indexUnits(state: BoardState, units: UnitView[]): UnitIndex {
  const row: UnitView[] = [];
  const column: UnitView[] = [];
  const region = new Map<number, UnitView>();
  for (const unit of units) {
    if (unit.kind === 'row') row[unit.areaId] = unit;
    else if (unit.kind === 'column') column[unit.areaId] = unit;
    else region.set(unit.areaId, unit);
  }

  const regionOf = new Int32Array(state.size * state.size).fill(-1);
  for (const regionUnit of state.regions) {
    for (const cellId of regionUnit.cells) regionOf[cellId] = regionUnit.id;
  }

  return { row, column, region, regionOf };
}

/**
 * The other units through `cellId` that are tight, so every one of their empty
 * cells is a star. `exclude` is the unit whose own candidates are being judged;
 * the old body skipped it for the same reason — a unit cannot vouch for its own
 * cells.
 */
function claimingUnits(cellId: CellId, exclude: UnitView, index: UnitIndex, size: number): UnitView[] {
  const { row, col } = cellIdToCoord(cellId, size);
  const candidates: Array<UnitView | undefined> = [
    index.row[row],
    index.column[col],
    index.region.get(index.regionOf[cellId]),
  ];

  const claims: UnitView[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.kind === exclude.kind && candidate.areaId === exclude.areaId) continue;
    if (!isTight(candidate)) continue;
    claims.push(candidate);
  }
  return claims;
}

/**
 * The typed reason for each cell of the sea unit, or null when a cell has no
 * claimant.
 *
 * The force behind a sea star is not the unit that owes it: it is the *claiming*
 * unit, which is tight - as many empty cells as stars to place - so every one of
 * its empty cells is a star. That is a saturated unit in the `unitQuota` sense,
 * and it is the claim stated here, with the claimant's own count. What the claim
 * model cannot say is the second half of the rule (the sea unit owes exactly as
 * many stars as it has claimed cells, so its other empties are crosses); no
 * reason shape counts claimed cells, so it stays in the legacy narrative.
 */
function seaClaims(isolated: CellId[], claimantFor: Map<CellId, UnitView>): CellClaim[] | null {
  const claims: CellClaim[] = [];
  for (const cellId of isolated) {
    const claimant = claimantFor.get(cellId);
    if (!claimant) return null;
    if (claimant.remaining <= 0 || claimant.empties.length !== claimant.remaining) return null;
    claims.push({
      cell: cellId,
      value: 'star',
      reason: {
        kind: 'unitQuota',
        unit: { kind: claimant.kind, index: claimant.areaId },
        need: claimant.remaining,
        cells: claimant.empties,
        placed: claimant.starsPlaced,
      },
    });
  }
  return claims.length > 0 ? claims : null;
}

function buildExplanation(
  unit: UnitView,
  isolated: CellId[],
  claimants: UnitView[],
): ExplanationInstance {
  return {
    schemaId: 'G31_atSea',
    steps: [
      {
        kind: 'seaIsolation',
        entities: {
          unit: { kind: unit.kind, id: unit.groupId, areaId: unit.areaId },
          remainingStars: unit.remaining,
          isolatedCells: isolated,
          // Read by the runtime's highlight extraction (`buildSchemaNarrative`).
          cells: isolated,
          claimingUnits: claimants.map((claimant) => ({
            kind: claimant.kind,
            id: claimant.groupId,
            areaId: claimant.areaId,
          })),
        },
      },
    ],
  };
}

export const G31Schema: Schema = {
  id: 'G31_atSea',
  kind: 'core',
  priority: 31,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const units = collectUnits(state);
    const index = indexUnits(state, units);
    const applications: SchemaApplication[] = [];

    for (const unit of units) {
      // A full unit forces nothing; a unit with fewer empties than stars is
      // already contradictory, and the old body stayed silent there too.
      if (unit.remaining <= 0) continue;
      if (unit.empties.length < unit.remaining) continue;

      const isolated: CellId[] = [];
      const claimants = new Map<string, UnitView>();
      const claimantFor = new Map<CellId, UnitView>();
      for (const cellId of unit.empties) {
        const claims = claimingUnits(cellId, unit, index, state.size);
        if (claims.length === 0) continue;
        isolated.push(cellId);
        // The first claimant in unit order is the one whose quota forces the
        // cell, so that is the unit the claim names.
        claimantFor.set(cellId, claims[0]);
        for (const claim of claims) claimants.set(`${claim.kind}_${claim.areaId}`, claim);
      }

      // No claimed cells, or not exactly as many as the unit still needs: the
      // quota does not pin them down.
      if (isolated.length === 0) continue;
      if (isolated.length !== unit.remaining) continue;

      const deductions: SchemaDeduction[] = [];
      for (const claimant of claimants.values()) {
        deductions.push({
          kind: 'area',
          areaType: claimant.kind,
          areaId: claimant.areaId,
          candidates: claimant.empties,
          starsRequired: claimant.remaining,
        });
      }
      deductions.push({
        kind: 'exclusive-set',
        cells: isolated,
        starsRequired: unit.remaining,
      });
      for (const cellId of isolated) {
        deductions.push({ cell: cellId, type: 'forceStar' });
      }

      const claims = seaClaims(isolated, claimantFor);
      applications.push({
        ...(claims ? { claims } : {}),
        schemaId: 'G31_atSea',
        params: {
          unitKind: unit.kind,
          areaId: unit.areaId,
          remainingStars: unit.remaining,
          isolatedCells: isolated,
          claimingUnits: Array.from(claimants.values()).map((claimant) => ({
            unitKind: claimant.kind,
            areaId: claimant.areaId,
          })),
        },
        deductions,
        explanation: buildExplanation(unit, isolated, Array.from(claimants.values())),
      });
    }

    return applications;
  },
};
