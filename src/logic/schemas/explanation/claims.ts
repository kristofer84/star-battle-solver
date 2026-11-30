/**
 * A deduction and the reason for it, as typed values.
 *
 * Before this module a schema returned an `ExplanationInstance`: a list of steps
 * whose `entities` were `Record<string, any>`. Nothing tied those fields to the
 * numbers the schema had actually used, so hint text drifted from the deduction
 * repeatedly in 2026-11: a lower bound printed as "at least" and then concluded
 * as "exactly", a region lettered by its position in a list, a band figure that
 * ignored stars already placed, cells listed that the hint did not mark, and
 * `undefined` rendered straight into a sentence.
 *
 * The rules that make those unrepresentable:
 *   - the reason carries the numbers the decision used, typed per argument shape;
 *   - `CellClaim.cell` is the cell the argument is about, so a renderer cannot
 *     describe a different one;
 *   - a band argument can only be built from exact contributions (`BandBudget`),
 *     so a lower bound cannot be spent as if it were a total.
 */
import type { CellId } from '../model/types';
import { exactRegionBandQuota } from '../helpers/bandHelpers';
import type { BoardState, Region, RowBand, ColumnBand } from '../model/types';

export interface Band {
  kind: 'rowBand' | 'colBand';
  indices: number[];
}

/** The model's own band shape, built from {@link Band} when a helper needs it. */
export function toModelBand(band: Band, size: number): RowBand | ColumnBand {
  if (band.kind === 'rowBand') {
    const cells: CellId[] = [];
    for (const row of band.indices) {
      for (let col = 0; col < size; col += 1) cells.push(row * size + col);
    }
    return { type: 'rowBand', rows: band.indices, cells };
  }
  const cells: CellId[] = [];
  for (const col of band.indices) {
    for (let row = 0; row < size; row += 1) cells.push(row * size + col);
  }
  return { type: 'colBand', cols: band.indices, cells };
}

export interface UnitRef {
  kind: 'row' | 'column' | 'region';
  index: number;
}

/**
 * One exact contribution to a band's star budget: how many stars a region puts
 * in the band, already placed included. `exact` is what stops a search lower
 * bound being spent as a total.
 */
export interface BandContribution {
  region: number;
  stars: number;
  placed: number;
  exact: boolean;
}

/**
 * A band's star budget, in the only currency that closes: the stars the band
 * still needs, and what each region must still contribute. Construction fails
 * when any contribution is not exact, so "the target places exactly N" is only
 * expressible when nothing was guessed.
 */
export interface BandBudget {
  band: Band;
  needInBand: number;
  placedInBand: number;
  contributions: BandContribution[];
  /** `needInBand - sum(contributions.stars)` */
  remainingForTarget: number;
}

export type BudgetError =
  | { kind: 'inexact'; region: number }
  | { kind: 'overcommitted'; needInBand: number; committed: number };

/**
 * Build the budget for a band from the regions that reach into it.
 *
 * Every region is included, including those whose cells here are already
 * decided: leaving them out is what made a hint say "row 1 must contain 2 stars"
 * about a row that already held one.
 */
export function buildBandBudget(
  state: BoardState,
  band: Band,
  regions: Region[],
  starsPerUnit: number,
  needInBand: number,
): { budget: BandBudget } | { error: BudgetError } {
  const contributions: BandContribution[] = [];
  for (const region of regions) {
    const exact = exactRegionBandQuota(state, region, toModelBand(band, state.size));
    if (!exact) return { error: { kind: 'inexact', region: region.id } };
    const placed = placedInBand(state, band, region);
    contributions.push({ region: region.id, stars: exact.quota - placed, placed, exact: true });
  }
  const committed = contributions.reduce((sum, c) => sum + c.stars, 0);
  if (committed > needInBand) {
    return { error: { kind: 'overcommitted', needInBand, committed } };
  }
  return {
    budget: {
      band,
      needInBand,
      placedInBand: placedInBandForBand(state, band),
      contributions,
      remainingForTarget: needInBand - committed,
    },
  };
}

function inBand(cellId: CellId, band: Band, size: number): boolean {
  const row = Math.floor(cellId / size);
  const col = cellId % size;
  return band.kind === 'rowBand' ? band.indices.includes(row) : band.indices.includes(col);
}

function placedInBand(state: BoardState, band: Band, region: Region): number {
  return region.cells.filter(
    (cellId) => inBand(cellId, band, state.size) && state.cellStates[cellId] === 1,
  ).length;
}

function placedInBandForBand(state: BoardState, band: Band): number {
  let count = 0;
  for (let cellId = 0; cellId < state.size * state.size; cellId += 1) {
    if (inBand(cellId, band, state.size) && state.cellStates[cellId] === 1) count += 1;
  }
  return count;
}

/** Why a cell must hold a value. One variant per shape of argument. */
export type Reason =
  /** A unit's quota forces this cell: it needs `need` more and `cells` are left. */
  | { kind: 'unitQuota'; unit: UnitRef; need: number; cells: CellId[]; placed: number }
  /** A region's stars are all in this band, so it fills `cells` here. */
  | { kind: 'confinement'; budget: BandBudget; region: number; cells: CellId[] }
  /** A band's remaining stars are exactly these cells, or exactly none of them. */
  | { kind: 'saturation'; budget: BandBudget; cells: CellId[] }
  /** A hypothetical star would leave a unit short of cells. */
  | { kind: 'wouldStarve'; cell: CellId; unit: UnitRef; needed: number; viable: CellId[] }
  /** The cell is the only candidate shared by two units that both need a star. */
  | { kind: 'lastSharedCandidate'; units: UnitRef[]; cells: CellId[] }
  /** A case split: assuming the opposite dies, so this value holds. */
  | { kind: 'exhaustedCase'; assumption: { cell: CellId; value: 'star' | 'cross' }; contradiction: string; steps?: string[] }
  /** A catalogue or mined rule, with the cells it proved. */
  | { kind: 'pattern'; source: PatternSource; proved: CellId[] };

/**
 * Where a pattern's authority comes from.
 *
 * A plain string here is how prose got back into schemas: G13 was assembling
 * "region B needs 2 more stars in its 4 remaining cells, and every valid
 * arrangement..." inside the schema, so the wording could not be fixed centrally.
 * Each variant carries numbers, and the renderer writes the sentence.
 */
export type PatternSource =
  /** A named rule from the catalogue, e.g. "the 2×2 window R7C1 to R8C2". */
  | { kind: 'catalogue'; label: string }
  /** A mined pattern, named by id. */
  | { kind: 'mined'; patternId: string }
  /** Every valid placement of a region's remaining stars. */
  | { kind: 'placements'; region: number; need: number; cells: CellId[] }
  /** A four-cell strip region whose stars all fall in one line. */
  | { kind: 'stripInLine'; region: number; line: UnitRef };

export interface CellClaim {
  cell: CellId;
  value: 'star' | 'cross';
  reason: Reason;
  /** True when the claim is reasoning background, never a mark. */
  context?: boolean;
}

export interface ClaimSet {
  claims: CellClaim[];
}

/** The claims that are marks, in order. */
export function markClaims(claims: CellClaim[]): CellClaim[] {
  return claims.filter((claim) => claim.context !== true);
}
