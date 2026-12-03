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
import type { ChainStep, Contradiction } from '../../propagation';
import type { AssumptionChain } from '../helpers/bandCapacity';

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
 * Why a case is dead when the propagation rules are not the reason.
 *
 * `src/logic/propagation.ts` states the four rules it applies and the four ways
 * they break; the rules that reason by cases over something else (a counted
 * completion, a window's pigeonhole, a packing of 2×2 blocks) need their own
 * variants, and every one of them carries the numbers the rule read so the
 * renderer can write the clause.
 */
export type SchemaCaseArgument =
  /** A count found no completion with the assumed mark (the branch judge). */
  | { kind: 'noCompletion' }
  /** A 2×2 window must hold one of a region's stars and has only one cell left (G1). */
  | { kind: 'blockHoldsRegionStar'; block: CellId[]; region: number; crosses: number }
  /** Every packing of a band's remaining stars into 2×2 windows uses this cell (G12). */
  | { kind: 'packingUsesCell'; band: Band; cell: CellId }
  /** A band's remaining stars do not fit the cells its star-free blocks leave (G21). */
  | {
    kind: 'blockCapacity';
    band: Band;
    need: number;
    freeCells: CellId[];
    blocks: number;
    pivot: CellId;
  };

/** Every way a hypothetical position can be shown impossible. */
export type CaseFailure = Contradiction | SchemaCaseArgument;

/**
 * A case that assumed a whole line placement rather than one cell (G28).
 *
 * `cells` is what the case assumed, `deadCells` what the conclusion crosses
 * out, and the two counts are the split's own size, so the sentence can say
 * "3 of the 5 row 2 placements use R2C9, and none of them survive".
 */
export interface LinePlacement {
  line: UnitRef;
  cells: CellId[];
  deadCells: CellId[];
  deadPlacements: number;
  totalPlacements: number;
}

/**
 * The part of the board a quota is stated over.
 *
 * A row/column band (A3/A4, G3, G6), the complement of a band (G15's footprint),
 * one 2x2 block (C4) or a region itself (G35). Naming it here is what lets
 * `areaQuota` say "this unit must place N of its stars in this part of the
 * board" without inventing a variant per direction.
 */
export type Area =
  | { kind: 'band'; band: Band }
  | { kind: 'outsideBand'; band: Band }
  | { kind: 'block'; cells: CellId[] }
  | { kind: 'region'; region: number };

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
  /**
   * A hypothetical value would leave a unit short of cells.
   *
   * `assumed` is the value the argument supposes: G7/G8/G15/G30's cross side
   * suppose a star and conclude a cross, G30's star side supposes a cross and
   * concludes a star. It is the assumption the sentence names, so it cannot be
   * hardcoded in the renderer.
   *
   * `needed` is the unit's whole remaining count unless `area` is present. With
   * an area, it is the share of that count the area must hold (G15's outside
   * quota), and the sentence states the area with the number. Without this
   * field G15 said "the 1 star it still needs" about a region that still needs
   * 2, because it counted the stars outside the band.
   */
  | {
    kind: 'wouldStarve';
    cell: CellId;
    unit: UnitRef;
    needed: number;
    viable: CellId[];
    assumed?: 'star' | 'cross';
    area?: Area;
  }
  /** A unit must place exactly `quota` of its stars in `area`; `cells` is what it has there. */
  | { kind: 'areaQuota'; unit: UnitRef; area: Area; quota: number; cells: CellId[] }
  /**
   * A band's 2x2 blocks account for a unit's whole remaining star count.
   *
   * `bandBlocks` is the band's packing and `candidates` its empty cells, all of
   * which lie inside those blocks: the band needs one star per block and a block
   * holds at most one, so each block holds exactly one. `blocks` are the
   * `quota` blocks of that packing which lie wholly inside the unit, and `quota`
   * is also every star the unit has left. Both halves are premise: without the
   * first, a block wholly inside the unit says nothing, because a star could sit
   * in any other band cell; without the second, the unit could place another
   * star beside the blocks.
   */
  | {
    kind: 'cageQuota';
    unit: UnitRef;
    band: Band;
    /** Stars the unit still has to place: exactly `blocks.length`. */
    quota: number;
    /** The blocks wholly inside the unit; they hold all of its remaining stars. */
    blocks: CellId[][];
    /** The band's disjoint blocks, one star each: `bandBlocks.length` stars. */
    bandBlocks: CellId[][];
    /** Every empty cell in the band; each one lies inside one of `bandBlocks`. */
    candidates: CellId[];
    cells: CellId[];
  }
  /** A region's remaining stars all sit in one line, so the rest of the line is empty. */
  | { kind: 'lockedLine'; region: number; line: UnitRef; need: number; outside: CellId[] }
  /** A unit and a group of regions cannot spend their quotas apart. */
  | {
    kind: 'intersectionCap';
    unit: UnitRef;
    unitNeed: number;
    regions: number[];
    regionsNeed: number;
    unitOutsideCap: number;
    regionsOutsideCap: number;
    cells: CellId[];
  }
  /** A band whose mandatory regional contributions already fill it. */
  | {
    kind: 'bandFill';
    band: Band;
    needInBand: number;
    contributions: Array<{ region: number; need: number; minIn: number; maxOut: number }>;
    zeroRegions: number[];
    cells: CellId[];
  }
  /** A line whose crosses pin where its last stars can sit. */
  | {
    kind: 'linePattern';
    unit: UnitRef;
    pattern: LinePattern;
    emptyCells: CellId[];
    focus: CellId[];
    verdict: CellId[];
    crosses: number;
    /** The line's quota: "its 2 stars". */
    stars: number;
    /** Stars already on the line, which the 1+2 case reads. */
    placedStars: number;
  }
  /** A band whose stars are packed into the same 2x2 windows in every packing. */
  | {
    kind: 'windows';
    /** The band's units: the rows or columns it covers. */
    units: UnitRef[];
    /** Stars the band still needs. */
    remaining: number;
    /** The 2x2 windows every packing uses, as the four cells of each. */
    blocks: CellId[][];
    cells: CellId[];
  }
  /** A unit whose stars are packed into one contiguous run of empty cells. */
  | { kind: 'runCells'; unit: UnitRef; need: number; run: CellId[]; cells: CellId[] }
  /**
   * A unit that still needs two stars and has only three cells left.
   *
   * `run` is the three cells the unit has to spend both stars on; `cells` is what
   * that forces here (the two ends of a consecutive run, or the third cell when
   * two of the three touch), which is what makes the sentence say why *this* cell
   * is a star instead of only that the unit is short.
   */
  | { kind: 'twoOfThreeInUnit'; unit: UnitRef; need: number; run: CellId[]; cells: CellId[] }
  /**
   * A unit that still needs one star in a pair of adjacent cells.
   *
   * Whichever of `pair` holds it, the cells across the pair cannot, so `cells`
   * are crosses. `need` is the unit's shortfall, which is what makes the pair
   * exclusive.
   */
  | { kind: 'oneOfTwoInUnit'; unit: UnitRef; need: number; pair: CellId[]; cells: CellId[] }
  /**
   * A 2×2 window that already holds its one star.
   *
   * A window holds at most one star, so every other open cell of `window` is a
   * cross; `cells` is the set this claim rules out. `placedStars` is the count
   * the rule read, so the sentence states the window's own capacity rather than
   * assuming it.
   */
  | { kind: 'blockStar'; window: CellId[]; placedStars: number; cells: CellId[] }
  /**
   * A fish: `size` base units confine their remaining `remaining` stars to the
   * same `size` cover units, so every other cell of the cover units is a cross.
   */
  | {
    kind: 'fish';
    size: number;
    baseUnits: UnitRef[];
    coverUnits: UnitRef[];
    remaining: number;
    cells: CellId[];
  }
  /**
   * The empty-block permutation of a 2×2 block lattice (G26).
   *
   * Each block row and block column holds exactly one empty 2×2 block, so when
   * one block is the only candidate left for both, it is empty. `blockRow` and
   * `blockCol` are lattice indices (0-based); `block` is the block's four cells
   * and `cells` the ones this claim crosses out.
   */
  | { kind: 'nRooks'; blockRow: number; blockCol: number; block: CellId[]; cells: CellId[] }
  /** An empty cell touches a star, so it is a cross. */
  | { kind: 'adjacency'; stars: CellId[]; cells: CellId[] }
  /** Every quota-respecting placement of a region's stars keeps `minStars` in `area`. */
  | { kind: 'projection'; region: number; area: Area; minStars: number; candidates: CellId[] }
  /** A unit needs more stars than its own cells outside a shared set can hold. */
  | { kind: 'sharedQuota'; unit: UnitRef; need: number; outsideCount: number; regions: number[]; cells: CellId[] }
  /** The difference of two region composites of one unit. */
  | {
    kind: 'differential';
    unit: UnitRef;
    regionA: number;
    regionB: number;
    unitNeed: number;
    /** Lower bound on region A's stars in the shared cells; read by both cases. */
    lowA: number;
    /** Upper bound on the unit's stars in the shared cells; read by the cross case. */
    capB: number;
    /** Lower bound on region B's stars in the difference; only the star case has it. */
    lowB?: number;
    /** Upper bound on region A's stars; only the star case has it. */
    capA?: number;
    cells: CellId[];
  }
  /** A unit meeting the union of three regions. */
  | {
    kind: 'composite';
    unit: UnitRef;
    regions: number[];
    unitNeed: number;
    regionsNeed: number;
    empties: CellId[];
    cells: CellId[];
  }
  /** A unit whose remaining cells are all claimed by tight units. */
  | {
    kind: 'seaIsolation';
    unit: UnitRef;
    need: number;
    claimants: UnitRef[];
    claimed: CellId[];
    cells: CellId[];
  }
  /** A line whose remaining stars are exactly covered by disjoint lower bounds. */
  | {
    kind: 'lineSaturation';
    unit: UnitRef;
    need: number;
    subsets: Array<{ cells: CellId[]; minStars: number; source: BoundSource }>;
    cells: CellId[];
  }
  /** A mark every surviving case of a split forces. */
  | { kind: 'caseCommon'; cases: number; cells: CellId[] }
  /** Another unit's stars already fill the cells this claim crosses out. */
  | { kind: 'otherUnitStars'; other: UnitRef; otherNeed: number; otherCells: CellId[]; cells: CellId[] }
  /** The cell is the only candidate shared by two units that both need a star. */
  | { kind: 'lastSharedCandidate'; units: UnitRef[]; cells: CellId[] }
  /**
   * A case split: assuming the opposite dies, so this value holds.
   *
   * `steps` is the propagation trace, when the rule kept one (G27/G28). A case
   * that carries it is rendered by `chain.ts` as hypothesis → forced marks →
   * contradiction → conclusion; a case without it (G1/G12/G21, and the counted
   * verdict) gets the shorter "the position dies: …" sentence in `render.ts`.
   */
  | {
    kind: 'exhaustedCase';
    assumption: { cell: CellId; value: 'star' | 'cross' };
    contradiction: CaseFailure;
    steps?: ChainStep[];
    /** Set when the case assumed a whole line placement (G28). */
    placement?: LinePlacement;
  }
  /** An enumerated or mined pattern, with the cells it proved. */
  | { kind: 'pattern'; source: PatternSource; proved: CellId[] }
  /**
   * A capped exhaustive enumeration of the board's completions.
   *
   * The argument is not local and does not pretend to be: every completion of
   * *this* board was enumerated, and all of them agree on the marked cell.
   * `completions` is how many there were, which is the number the sentence
   * states, so the reader is told exactly what was proved rather than a rule
   * name that sounds like the counting rules above it.
   *
   * The premise the sentence cannot state is the one the emitter guarantees:
   * the enumeration terminated instead of hitting its cap. A truncated
   * enumeration is a sample, and agreement inside a sample is not a deduction,
   * so `H1_allCompletions` returns nothing at all when the cap binds.
   */
  | { kind: 'allCompletions'; completions: number; cells: CellId[] }
  /**
   * A band's budget is met by the *other* regions up to a bound, so this region
   * may place at most `inBandCap` stars in the band, and therefore needs
   * `needed` of its stars outside it. `outside` is what it has out there, and
   * every one of those cells touches the marked cell — so the marked cell cannot
   * be a star. Capacity, not search: `bandCapacity.ts` explains the direction.
   */
  | {
      kind: 'bandOutside';
      unit: UnitRef;
      band: Band;
      inBandCap: number;
      needed: number;
      outside: CellId[];
    }
  /**
   * The region has to place exactly what `cells` can pack, so its stars there are
   * a maximum packing: a cell in no maximum packing is a cross, a cell in every
   * one is a star.
   */
  | {
      kind: 'maxPacking';
      unit: UnitRef;
      band: Band;
      needed: number;
      cells: CellId[];
      value: 'star' | 'cross';
    }
  /**
   * Assuming every cell of `assumed` is a cross makes the position inconsistent,
   * so at least one of them is a star. Every one of them touches the marked cell,
   * so the marked cell cannot be.
   */
  | {
      kind: 'setAssumption';
      band: Band;
      assumed: CellId[];
      regions: number[];
      /**
       * The band bound the argument rests on: the band still needs `need` stars and
       * the group must place at least `groupLower` of them inside it, because it has
       * `groupRem` stars left and only `outsideCap` of them fit outside.
       */
      need: number;
      groupRem: number;
      groupLower: number;
      outsideCap: number;
      /**
       * The region the assumed position strands, and by how much. Optional so a
       * board where the run stopped before naming one still renders a sentence,
       * but a witness present is checked by `recheck` like any other number.
       */
      witness?: { region: number; needed: number; capacity: number; cells: CellId[] };
      /**
       * The links the hypothesis forced, in order: a region excluded from a band,
       * a packing it has to fill exactly, a cell that blocks its only cells. The
       * explanation prints them as lettered sub-steps. Empty when the run contradicted
       * without applying a mark.
       */
      chain?: AssumptionChain[];
    };

/**
 * Where a "at least N stars among these cells" bound comes from.
 *
 * Two producers feed it: G28's case split (every placement of one line forces a
 * star in the subset) and G35's region placements. Both used to hand the
 * renderer a finished sentence; the fields are what those sentences said.
 */
export type BoundSource =
  | { kind: 'caseSplit'; line: UnitRef; placements: number }
  | { kind: 'regionPlacement'; region: number };

/** The line configurations G33 reads: the name picks the sentence. */
export type LinePattern =
  | 'fiveAdjacent'
  | 'fiveSplit'
  | 'fourPairs'
  | 'oneThenTwoStar'
  | 'oneThenTwoCross'
  | 'threeWithStar';

/**
 * Where a pattern's authority comes from.
 *
 * A plain string here is how prose got back into schemas: G13 was assembling
 * "region B needs 2 more stars in its 4 remaining cells, and every valid
 * arrangement..." inside the schema, so the wording could not be fixed centrally.
 * Each variant carries numbers, and the renderer writes the sentence.
 *
 * The last variant, a bare `catalogue` label, went when G1/G9/G19/G25/G26/G29 had
 * their arguments typed: every one of them had numbers to carry (a window and its
 * star, a unit and its run, a region and its candidate list, a fish's units, a
 * block lattice position, a mined rule's boards). Nothing was left for a
 * hand-written sentence, and leaving the variant in place only kept the door open.
 */
export type PatternSource =
  /**
   * A mined pattern: its id (the hint panel links it into the viewer), whether it
   * is a pair pattern, the number of boards it was mined from and the constraint
   * features it holds under.
   */
  | { kind: 'mined'; patternId: string; pair: boolean; occurrences: number; features: string[] }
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
