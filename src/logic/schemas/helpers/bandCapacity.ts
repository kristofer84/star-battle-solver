/**
 * Band capacity bounds: what a band's star budget forces about the regions that
 * cross it, computed from packing capacity rather than from an exact quota.
 *
 * The A-family rules (`A1`, `A2`, `B1`, `B2`) subtract *exact* in-band quotas: a
 * band's remaining stars minus the settled contributions of the other regions is
 * what the target region must place there. `exactRegionBandQuota` answers with
 * nothing at all when a region's share cannot be pinned down, so a position whose
 * argument only needs a *bound* is invisible to them. The board that exposed this
 * (Maho Yokota, hint 2) needs exactly that: regions I and J can place at most one
 * of their four stars outside rows 9-10, because their outside cells are three
 * pairwise-adjacent cells (R8C9, R7C10, R8C10). That is a capacity fact, and it
 * caps every other region in the band at `need - 3`.
 *
 * Everything here is combinatorics over one position (`maxPackableStars`), never
 * a search: no hypothesis is followed past the packing capacity of a cell set,
 * and every conclusion is a statement about cells the position has not decided.
 * The one place a hypothesis appears (the assumption run) is bounded: a set of at
 * most four cells is assumed to be crosses, the capacity analysis is repeated, and
 * the conclusion is only used when the position becomes *inconsistent* — that is,
 * when no completion of the assumed position exists at all. That is the same
 * reading the branch pass takes of a dead hypothesis, and it is why the marks it
 * yields are sound; the schema still hands every mark to the verifier.
 *
 * ## The four conclusions
 *
 * 1. `inBandCap` is 0 — the region places no star in the band, so its in-band
 *    candidates are crosses.
 * 2. A cell that touches every one of the region's out-of-band cells — the region
 *    has to place `outsideNeed >= 1` stars there, so that cell cannot be a star.
 * 3. The region has to place *exactly* what its out-of-band cells can pack — then
 *    its stars there form a maximum packing: a cell in no maximum packing is a
 *    cross, a cell in every maximum packing is a star.
 * 4. A group of regions whose out-of-band cells can hold at most one of the
 *    band's stars: assuming all of them are crosses makes the position
 *    inconsistent, so at least one is a star, and a cell touching all of them is
 *    a cross.
 *
 * ## Direction
 *
 * The bounds are used in one direction only, and it is the direction that is
 * sound: `lower(R) = rem(R) - capacity(R outside the band)` is a *lower* bound on
 * the stars the region must place in the band, and a band's need minus a sum of
 * lower bounds is an *upper* bound on what is left for everybody else. Every
 * capacity answer is an upper bound on a packing, so `maxPackableStars` may
 * over-estimate freely (it returns `limit` for sets larger than eight cells) and
 * a lower bound built from it stays sound; under-estimating would invent a mark.
 * That asymmetry is the one `cageQuota` got wrong in the other direction, and it
 * is the reason the pair-merge below only ever *raises* the committed total.
 */

import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord, coordToCellId } from '../model/types';
import { buildPackingView, isViableStarCandidate, maxPackableStars } from './packingCapacity';
import type { PackingView } from './packingCapacity';
import { enumerateColumnBands, enumerateRowBands } from './bandHelpers';
import type { Band } from '../explanation/claims';

/** How many cells a conclusion is allowed to reason about at once. */
const MAX_SMALL_SET = 8;
/** Sets larger than this are not assumed to be crosses (the run would be wasted). */
const MAX_ASSUMED_SET = 4;
/**
 * Assumption runs one pass may spend. Each run repeats the whole band analysis, so
 * this is the pass's real cost bound: with it, the work is a function of the
 * position rather than of machine speed, which is what keeps the soundness corpus
 * the same on a busy machine as on an idle one.
 */
const MAX_ASSUMPTION_RUNS = 12;
/** Rounds of the capacity fixpoint. Two are enough for the bound/blocked cascade. */
const MAX_ROUNDS = 3;

/**
 * What went wrong under the assumption: the region that is left with fewer
 * packable cells than the stars it needs. The sentence names it, because "leaves
 * the position unplaceable" is a verdict while this is an argument.
 */
export interface CapacityWitness {
  /**
   * What the witness is about. A region is the common case; a row, a column or a
   * band is the same argument ("it needs k, its cells can hold m < k") applied to a
   * different unit, and the derivation hits all of them.
   */
  kind?: 'region' | 'row' | 'column' | 'band';
  /** Region id when the witness is a region, -1 otherwise. */
  region: number;
  /** Row/column index, or the band, when the witness is not a region. */
  index?: number;
  band?: Band;
  /** Stars the unit still needs. */
  needed: number;
  /** How many its remaining cells can hold. */
  capacity: number;
  /** The cells it has left. */
  cells: CellId[];
}

/**
 * One link in an assumption's cascade, in the shape a sentence can read: the band
 * bounds applied their marks to the assumed position, and these are the marks, in
 * order, each with the argument that produced it.
 */
export type AssumptionChain =
  | { kind: 'bandTaken'; band: Band; regions: number[]; need: number }
  | {
      kind: 'capZero';
      band: Band;
      region: number;
      cells: CellId[];
      rem: number;
      /** The band's remaining stars, and what the other regions must place there. */
      need: number;
      committed: number;
      committedBy: number[];
      others: number[];
      othersRem: number;
      othersOutsideCap: number;
    }
  | {
      kind: 'forced';
      band: Band;
      region: number;
      value: 'star' | 'cross';
      cells: CellId[];
      /**
       * The region's remaining stars when this link was derived. A round's links
       * share one snapshot, so a later link's count can be stale against the links
       * above it; the explanation drops any link whose count does not match the
       * state the earlier links imply.
       */
      rem: number;
      /** `maxPacking`: the outside cells the region has to fill exactly. */
      outside?: CellId[];
      /** `blocksOutside`: what the marked cell touches. */
      touched?: CellId[];
      /** `blocksOutside`: the region's cap in the band, which is why it needs them outside. */
      inBandCap?: number;
      /** `blocksOutside`: the band's need, and the others' stars and capacity. */
      need?: number;
      committedBy?: number[];
      others?: number[];
      othersRem?: number;
      othersOutsideCap?: number;
      committed?: number;
      needed?: number;
    };

/** One cell the analysis decided, with the argument that decided it. */
export type BandCapacityMark =
  | {
      kind: 'inBandCapZero';
      cell: CellId;
      band: Band;
      region: number;
      /** The band's remaining stars (`need`) the subtraction started from. */
      need: number;
      /** What the other regions are committed to in the band. */
      committed: number;
      /** The regions those commitments belong to, for the sentence. */
      committedBy: number[];
      /** All other regions reaching the band, and the stars they still need. */
      others: number[];
      othersRem: number;
      /** What those regions' cells outside the band can hold between them. */
      othersOutsideCap: number;
      /** The region's remaining stars when the bound was computed (for narration). */
      rem: number;
    }
  | {
      kind: 'blocksOutside';
      cell: CellId;
      band: Band;
      region: number;
      need: number;
      committed: number;
      /** Upper bound on the region's stars in the band. */
      inBandCap: number;
      /** Stars the region must place outside the band: `rem - inBandCap`. */
      outsideNeed: number;
      /** The region's remaining stars when the bound was computed (for narration). */
      rem: number;
      /** The regions whose commitments produced the cap, for the sentence. */
      committedBy: number[];
      /** All other regions reaching the band, and the stars they still need. */
      others: number[];
      othersRem: number;
      /** What those regions' cells outside the band can hold between them. */
      othersOutsideCap: number;
      /** The region's out-of-band candidates the marked cell touches. */
      outside: CellId[];
    }
  | {
      kind: 'maxPacking';
      cell: CellId;
      band: Band;
      region: number;
      /** Stars the region must place outside the band. */
      outsideNeed: number;
      /** The region's remaining stars when the bound was computed (for narration). */
      rem: number;
      /** The region's out-of-band candidates. */
      outside: CellId[];
      value: 'star' | 'cross';
    }
  | {
      kind: 'setAssumption';
      cell: CellId;
      band: Band;
      /** The assumed-to-be-crosses cells: at least one of them is a star. */
      assumedCells: CellId[];
      /** Regions whose stars were assumed away. */
      regions: number[];
      /**
       * The bound the assumption turns on: the band needs `need` stars, and the
       * group must place at least `groupLower` of them inside (it has `groupRem`
       * stars left, and its cells outside the band can hold only `outsideCap`).
       * Carried because the sentence is otherwise a non sequitur — it says the
       * assumption strands a region without saying why the group's stars are
       * involved at all.
       */
      need: number;
      groupRem: number;
      groupLower: number;
      outsideCap: number;
      /** Why the assumption fails, when the run found the region that breaks. */
      witness: CapacityWitness | null;
      /** The marks the hypothesis forced before it contradicted, for the steps. */
      chain: AssumptionChain[];
    };

export interface BandCapacityOptions {
  /** Wall-clock ceiling; the analysis stops cleanly and returns what it has. */
  budgetMs?: number;
  /** Injected clock so tests can pin the budget without sleeping. */
  now?: () => number;
  /**
   * Whether the group-assumption rule may run. It is the expensive one (each run
   * repeats the whole analysis under a hypothesis), so tests that only care about
   * the bounds turn it off.
   */
  allowSetAssumption?: boolean;
}

/**
 * What the last run cost and did. The pass is silent in several different ways,
 * and the numbers are what tells them apart when a position that should yield a
 * mark does not.
 */
export const lastBandCapacityRun = {
  ms: 0,
  bands: 0,
  bandsAnalysed: 0,
  assumptionRuns: 0,
  assumptionMs: 0,
  rounds: 0,
  stoppedByBudget: false,
};

interface BandInfo {
  region: number;
  /** Stars the region still needs. */
  rem: number;
  /** Viable candidates outside the band. */
  out: CellId[];
  /** Viable candidates inside the band. */
  in: CellId[];
  /** `rem - capacity(out)`, i.e. stars the region must place in the band. */
  lower: number;
  /** Upper bound on the region's stars in the band, filled in after the merge. */
  cap: number;
}

/** Capacity of a cell set, memoised for the run: bands ask about the same sets. */
function makeCapacity(view: PackingView): (cells: CellId[], limit: number) => number {
  const cache = new Map<string, number>();
  return (cells, limit) => {
    if (cells.length === 0) return 0;
    const key = `${limit}|${cells.join(',')}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const value = maxPackableStars(view, cells, limit);
    cache.set(key, value);
    return value;
  };
}

function viableCellsOf(state: BoardState, view: PackingView, cells: CellId[]): CellId[] {
  return cells.filter((cell) => isViableStarCandidate(state, view, cell));
}

function neighbours8(cell: CellId, size: number): CellId[] {
  const { row, col } = cellIdToCoord(cell, size);
  const out: CellId[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < size && c >= 0 && c < size) out.push(coordToCellId({ row: r, col: c }, size));
    }
  }
  return out;
}

/**
 * Every packing of `cells` that uses exactly `k` stars, respecting the quotas the
 * board has already spent. Only called with small sets.
 */
function maximumPackings(
  view: PackingView,
  cells: CellId[],
  k: number,
  size: number,
): CellId[][] {
  const out: CellId[][] = [];
  const chosen: CellId[] = [];
  const rows = new Map<number, number>();
  const cols = new Map<number, number>();
  const regions = new Map<number, number>();

  const touches = (a: CellId, b: CellId): boolean => {
    const A = cellIdToCoord(a, size);
    const B = cellIdToCoord(b, size);
    return Math.abs(A.row - B.row) <= 1 && Math.abs(A.col - B.col) <= 1;
  };

  const visit = (index: number): void => {
    if (chosen.length === k) {
      out.push([...chosen]);
      return;
    }
    if (index >= cells.length) return;
    if (chosen.length + (cells.length - index) < k) return;
    const cell = cells[index];
    const { row, col } = cellIdToCoord(cell, size);
    const region = view.regionByCell[cell];
    const fits =
      (view.rowStars[row] ?? 0) + (rows.get(row) ?? 0) < view.starsPerLine &&
      (view.colStars[col] ?? 0) + (cols.get(col) ?? 0) < view.starsPerLine &&
      (view.regionStars.get(region) ?? 0) + (regions.get(region) ?? 0) < view.starsPerRegion &&
      chosen.every((other) => !touches(other, cell));
    if (fits) {
      chosen.push(cell);
      rows.set(row, (rows.get(row) ?? 0) + 1);
      cols.set(col, (cols.get(col) ?? 0) + 1);
      regions.set(region, (regions.get(region) ?? 0) + 1);
      visit(index + 1);
      regions.set(region, (regions.get(region) ?? 0) - 1);
      cols.set(col, (cols.get(col) ?? 0) - 1);
      rows.set(row, (rows.get(row) ?? 0) - 1);
      chosen.pop();
    }
    visit(index + 1);
  };
  visit(0);
  return out;
}

/**
 * The band's remaining stars are more than the position can hold: a region that
 * still needs `rem` stars has fewer packable cells left than that. This is the
 * inconsistency the assumption run looks for, and on a position without
 * assumptions it should never hold — a schema that reports it would be reporting
 * a broken board.
 */
function overCapacity(
  state: BoardState,
  view: PackingView,
  capacity: (cells: CellId[], limit: number) => number,
): CapacityWitness | null {
  for (const region of state.regions) {
    const placed = region.cells.filter((cell) => state.cellStates[cell] === CellState.Star).length;
    const rem = state.starsPerRegion - placed;
    if (rem <= 0) continue;
    const viable = viableCellsOf(state, view, region.cells);
    if (viable.length < rem) {
      return { region: region.id, needed: rem, capacity: viable.length, cells: viable };
    }
    const packable = capacity(viable, rem);
    if (packable < rem) {
      return { region: region.id, needed: rem, capacity: packable, cells: viable };
    }
  }
  return null;
}

interface BandAnalysis {
  /** The band these bounds belong to. Carried here, not by array position: the
   * analysis skips bands it cannot say anything about, so an index into `bands`
   * would pair the wrong band with the wrong bounds — which reads as a false
   * premise ("86 is inside the band") and was caught by the soundness gate. */
  band: Band;
  marks: BandCapacityMark[];
  /** Regions in this band and their bounds, for the assumption step. */
  infos: BandInfo[];
  need: number;
  committed: Map<number, number>;
}

/**
 * The bound for one (band, region) pair, recomputed from the position.
 *
 * `recheck` calls this to verify the number a sentence states instead of trusting
 * it: the sentence says "can place at most N stars in rows i-j", and this is what
 * N has to be. Null when the region does not reach the band.
 */
export function bandCapacityCap(state: BoardState, band: Band, region: number): number | null {
  const view = buildPackingView(state);
  const capacity = makeCapacity(view);
  const analyses = analyseBands(state, view, capacity, [band], 0);
  for (const analysis of analyses) {
    for (const info of analysis.infos) {
      if (info.region === region) return info.cap;
    }
  }
  return null;
}

/** The packings of `cells` that use exactly `k` stars: `recheck`'s view of rule 3. */
export function maximumPackingsOf(state: BoardState, cells: CellId[], k: number): CellId[][] {
  const view = buildPackingView(state);
  return maximumPackings(view, cells, k, state.size);
}

/** Capacity of a cell set on this board: `recheck`'s view of the bound itself. */
export function capacityOf(state: BoardState, cells: CellId[], limit: number): number {
  const view = buildPackingView(state);
  return maxPackableStars(view, cells, limit);
}

/** Cached per position so one application with several claims pays once. */
const assumptionCache = new WeakMap<BoardState, Map<string, AssumptionVerdict>>();

export interface AssumptionVerdict {
  inconsistent: boolean;
  witness: CapacityWitness | null;
  /**
   * The marks the hypothesis forced before it contradicted, grouped into readable
   * links. This is what an explanation shows as its steps; `recheck` re-derives the
   * verdict, and the chain has to be consistent with it.
   */
  chain: AssumptionChain[];
}

function cachedAssumption(state: BoardState, cells: CellId[], budgetMs: number): AssumptionVerdict {
  let perState = assumptionCache.get(state);
  if (!perState) {
    perState = new Map();
    assumptionCache.set(state, perState);
  }
  const key = [...cells].sort((a, b) => a - b).join(',');
  const hit = perState.get(key);
  if (hit !== undefined) return hit;
  const value = runAssumptionOnce(state, cells, budgetMs);
  perState.set(key, value);
  return value;
}

/**
 * Whether assuming every cell of `cells` is a cross makes the position
 * inconsistent. This is the premise rule 4 rests on, and `recheck` recomputes it.
 */
export function assumptionIsInconsistent(state: BoardState, cells: CellId[], budgetMs = 15_000): boolean {
  return cachedAssumption(state, cells, budgetMs).inconsistent;
}

/** The reason the assumption fails, for the sentence and for `recheck`. */
export function assumptionWitness(state: BoardState, cells: CellId[]): CapacityWitness | null {
  return cachedAssumption(state, cells, 2000).witness;
}

const derivationCache = new WeakMap<BoardState, Map<string, AssumptionDerivation>>();

/**
 * The derivation for an assumption, cached per position: a group's claims all share
 * one assumption, and the derivation costs ~300 ms, so it must not run per claim.
 */
export function derivationFor(state: BoardState, cells: CellId[]): AssumptionDerivation {
  let perState = derivationCache.get(state);
  if (!perState) {
    perState = new Map();
    derivationCache.set(state, perState);
  }
  const key = [...cells].sort((a, b) => a - b).join(',');
  const hit = perState.get(key);
  if (hit) return hit;
  const value = deriveAssumption(state, cells);
  perState.set(key, value);
  return value;
}

/** The chain the assumption forced, for the explanation's steps. */
export function assumptionChain(state: BoardState, cells: CellId[]): AssumptionChain[] {
  return cachedAssumption(state, cells, 15_000).chain;
}

/**
 * One assumption run: set the cells to crosses, then let the capacity bounds talk
 * until they contradict or stop saying anything. Returns the culprit region, which
 * is what the sentence and `recheck` need.
 */
/** Fold one band's marks into a readable chain of links. */
function appendChain(chain: AssumptionChain[], marks: BandCapacityMark[]): void {
  for (const mark of marks) {
    if (mark.kind === 'inBandCapZero') {
      const existing = chain.find(
        (link) =>
          link.kind === 'capZero' &&
          link.region === mark.region &&
          link.band.kind === mark.band.kind &&
          link.band.indices.join(',') === mark.band.indices.join(','),
      );
      if (existing && existing.kind === 'capZero') {
        existing.cells.push(mark.cell);
      } else {
        chain.push({
          kind: 'capZero',
          band: mark.band,
          region: mark.region,
          cells: [mark.cell],
          rem: mark.rem,
          need: mark.need,
          committed: mark.committed,
          committedBy: mark.committedBy,
          others: mark.others,
          othersRem: mark.othersRem,
          othersOutsideCap: mark.othersOutsideCap,
        });
      }
      continue;
    }
    if (mark.kind === 'maxPacking') {
      // One link per outside set: the region has to fill exactly these, so the
      // marks are "these are stars" / "these are crosses" for the same argument.
      const existing = chain.find(
        (link) =>
          link.kind === 'forced' &&
          link.region === mark.region &&
          link.value === mark.value &&
          (link.outside ?? []).join(',') === mark.outside.join(','),
      );
      if (existing && existing.kind === 'forced') {
        existing.cells.push(mark.cell);
      } else {
        chain.push({
          kind: 'forced',
          band: mark.band,
          region: mark.region,
          value: mark.value,
          cells: [mark.cell],
          outside: mark.outside,
          needed: mark.outsideNeed,
          rem: mark.rem,
        });
      }
      continue;
    }
    if (mark.kind === 'blocksOutside') {
      // One argument covers every cell it marks: if `outside` is the region's whole
      // set of out-of-band cells, every cell touching all of them is a cross for the
      // same reason. Merge them, so the sentence says it once.
      const existing = chain.find(
        (link) =>
          link.kind === 'forced' &&
          link.value === 'cross' &&
          link.region === mark.region &&
          link.band.kind === mark.band.kind &&
          link.band.indices.join(',') === mark.band.indices.join(',') &&
          (link.touched ?? []).join(',') === mark.outside.join(','),
      );
      if (existing && existing.kind === 'forced') {
        existing.cells.push(mark.cell);
        continue;
      }
      chain.push({
        kind: 'forced',
        band: mark.band,
        region: mark.region,
        value: 'cross',
        cells: [mark.cell],
        touched: mark.outside,
        needed: mark.outsideNeed,
        rem: mark.rem,
        // Why it has to place them outside: its cap in the band, and who produced it.
        inBandCap: mark.inBandCap,
        need: mark.need,
        committedBy: mark.committedBy,
        others: mark.others,
        othersRem: mark.othersRem,
        othersOutsideCap: mark.othersOutsideCap,
        committed: mark.committed,
      });
    }
  }
}

/**
 * One assumption run: set the cells to crosses, then let the capacity bounds talk
 * until they contradict or stop saying anything. Returns the culprit region and the
 * chain that got there, which is what the sentence and `recheck` need.
 */
function runAssumptionOnce(base: BoardState, cells: CellId[], budgetMs: number): AssumptionVerdict {
  const deadline = performance.now() + budgetMs;
  const chain: AssumptionChain[] = [];
  const silent = (): AssumptionVerdict => ({ inconsistent: false, witness: null, chain });
  const next: BoardState = { ...base, cellStates: base.cellStates.map((value) => value) };
  for (const cell of cells) {
    if (next.cellStates[cell] !== CellState.Unknown) return silent();
    next.cellStates[cell] = CellState.Empty;
  }
  const view = buildPackingView(next);
  const capacity = makeCapacity(view);
  const immediate = overCapacity(next, view, capacity);
  if (immediate) return { inconsistent: true, witness: immediate, chain };
  const bands: Band[] = [
    ...enumerateRowBands(next).map((band) => ({ kind: 'rowBand' as const, indices: band.rows })),
    ...enumerateColumnBands(next).map((band) => ({ kind: 'colBand' as const, indices: band.cols })),
  ];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (performance.now() > deadline) return silent();
    const analyses = analyseBands(next, view, capacity, bands, round);
    // Marks are applied one at a time, and only to cells the run has not decided:
    // two bounds can disagree once the hypothesis is dead — a dead position makes
    // every statement vacuously true — and overwriting a decided cell both hid that
    // and produced a chain claiming a star at a cell it had crossed. Stopping at the
    // first contradiction, and refusing to restate a decided cell, keeps the trace a
    // proof; it is what the explanation's steps are rendered from.
    let appliedCount = 0;
    for (const analysis of analyses) {
      const marks = marksForBand(next, view, capacity, analysis, analysis.band, {
        allowAssumption: false,
        assumption: () => silent(),
      });
      for (const mark of marks) {
        const value = valueOf(mark);
        if (value === undefined) continue;
        if (next.cellStates[mark.cell] !== CellState.Unknown) continue;
        appendChain(chain, [mark]);
        next.cellStates[mark.cell] = value === 'star' ? CellState.Star : CellState.Empty;
        appliedCount += 1;
        const witness = overCapacity(next, view, capacity);
        if (witness) return { inconsistent: true, witness, chain };
      }
    }
    if (appliedCount === 0) break;
  }
  return silent();
}

/**
 * One band's budget, region by region, on whatever state the caller holds.
 *
 * The explanation re-derives every number it prints from the state its own steps
 * imply, rather than quoting the numbers a schema happened to compute from a
 * different snapshot. That is the difference between a derivation and a list of
 * assertions, and it is why this is exported: the renderer needs the same
 * arithmetic the rule used, on the position the preceding steps describe.
 */
export interface NarrationFact {
  region: number;
  /** Stars the region still needs. */
  rem: number;
  /** Its viable cells outside the band, and what they can hold. */
  outCells: CellId[];
  outCap: number;
  /** `rem - outCap`: stars it must place in the band. */
  lower: number;
  /** Upper bound on its stars in the band, after the other regions' claims. */
  cap: number;
  /** Stars it already has in the band. */
  starsInBand: number;
}

export interface BandNarration {
  /** Stars the band still needs. */
  need: number;
  facts: NarrationFact[];
}

export function narrateBand(state: BoardState, band: Band): BandNarration {
  const view = buildPackingView(state);
  const capacity = makeCapacity(view);
  const analyses = analyseBands(state, view, capacity, [band], 0);
  const analysis = analyses[0];
  if (!analysis) return { need: 0, facts: [] };
  const indices = band.indices;
  const inBand = (cell: CellId): boolean => {
    const row = Math.floor(cell / state.size);
    const col = cell % state.size;
    return band.kind === 'rowBand' ? indices.includes(row) : indices.includes(col);
  };
  const facts = analysis.infos.map((info) => ({
    region: info.region,
    rem: info.rem,
    outCells: info.out,
    outCap: info.rem - info.lower,
    lower: info.lower,
    cap: info.cap,
    starsInBand: state.regions
      .find((region) => region.id === info.region)!
      .cells.filter((cell) => inBand(cell) && state.cellStates[cell] === CellState.Star).length,
  }));
  return { need: analysis.need, facts };
}

/**
 * A derivation of why a hypothesis fails, one mark at a time.
 *
 * The chain the run builds is a union of per-round snapshots: within a round every
 * link is derived from the same position, so replaying them one after another is not
 * a proof — a step's numbers can describe a position an earlier step has changed.
 * This function derives the *next* mark from the position as it stands, applies it,
 * and repeats, so every mark is a consequence of the ones above it. It is what the
 * explanation renders, and it is deliberately separate from the run: the run's job
 * is to decide whether the hypothesis is inconsistent, and it may not spend this
 * much time.
 */
export interface AssumptionDerivation {
  inconsistent: boolean;
  witness: CapacityWitness | null;
  /** The marks, in the order the position produced them. */
  steps: AssumptionChain[];
  /** The band each step's bound was computed for. */
  ms: number;
}

export function deriveAssumption(
  state: BoardState,
  cells: CellId[],
  options: { maxSteps?: number; budgetMs?: number } = {},
): AssumptionDerivation {
  const started = performance.now();
  // `maxSteps` is the real bound: measured on Maho Yokota hint 2, 29 marks reach
  // the first contradiction in ~280 ms and a fixpoint is far inside 40 steps. The
  // clock is a safety valve for a pathological position, not the budget. It used to
  // default to 800 ms, which made the derivation's verdict a property of the
  // machine: on a loaded box it stopped at "no contradiction" and the A5 test failed
  // with the same seed that passes on an idle one.
  const deadline = started + (options.budgetMs ?? 15_000);
  const maxSteps = options.maxSteps ?? 40;
  const silent: AssumptionDerivation = { inconsistent: false, witness: null, steps: [], ms: 0 };
  let current: BoardState = { ...state, cellStates: state.cellStates.map((value) => value) };
  for (const cell of cells) {
    if (current.cellStates[cell] !== CellState.Unknown) return silent;
    current.cellStates[cell] = CellState.Empty;
  }
  const bands: Band[] = [
    ...enumerateRowBands(current).map((band) => ({ kind: 'rowBand' as const, indices: band.rows })),
    ...enumerateColumnBands(current).map((band) => ({ kind: 'colBand' as const, indices: band.cols })),
  ];
  const steps: AssumptionChain[] = [];

  /**
   * The first unit that cannot be filled, in a fixed order: regions, then rows and
   * columns, then bands. A hypothesis can die in any of them, and a check that only
   * looks at regions stops one mark short of the contradiction.
   */
  const dead = (board: BoardState): CapacityWitness | null => {
    const view = buildPackingView(board);
    const capacity = makeCapacity(view);
    const region = overCapacity(board, view, capacity);
    if (region) return region;

    const lineUnit = (kind: 'row' | 'column', index: number): CapacityWitness | null => {
      const cells: CellId[] = [];
      for (let other = 0; other < board.size; other += 1) {
        cells.push(kind === 'row' ? index * board.size + other : other * board.size + index);
      }
      const placed = cells.filter((cell) => board.cellStates[cell] === CellState.Star).length;
      const needed = board.starsPerLine - placed;
      if (needed <= 0) return null;
      const viable = cells.filter((cell) => isViableStarCandidate(board, view, cell));
      const packable = maxPackableStars(view, viable, needed);
      if (packable < needed) {
        return { kind, index, region: -1, needed, capacity: packable, cells: viable };
      }
      return null;
    };
    for (let index = 0; index < board.size; index += 1) {
      const row = lineUnit('row', index);
      if (row) return row;
    }
    for (let index = 0; index < board.size; index += 1) {
      const column = lineUnit('column', index);
      if (column) return column;
    }

    // A band whose own budget exceeds what the regions reaching it can place there.
    for (const band of [enumerateRowBands(board), enumerateColumnBands(board)].flat()) {
      const indices = band.type === 'rowBand' ? band.rows : band.cols;
      const bandCellList = band.cells ?? [];
      const inBand = new Set(bandCellList);
      const placed = bandCellList.filter((cell) => board.cellStates[cell] === CellState.Star).length;
      const need = board.starsPerLine * indices.length - placed;
      if (need <= 0) continue;
      const regions = board.regions.filter((entry) => entry.cells.some((cell) => inBand.has(cell)));
      let capacity2 = 0;
      for (const region of regions) {
        const inside = region.cells.filter((cell) => inBand.has(cell) && isViableStarCandidate(board, view, cell));
        capacity2 += maxPackableStars(view, inside, need);
      }
      if (capacity2 < need) {
        const cells = regions.flatMap((region) =>
          region.cells.filter((cell) => inBand.has(cell) && isViableStarCandidate(board, view, cell)),
        );
        return {
          kind: 'band',
          band: { kind: band.type === 'rowBand' ? 'rowBand' : 'colBand', indices },
          region: -1,
          needed: need,
          capacity: capacity2,
          cells,
        };
      }
    }
    return null;
  };

  let witness = dead(current);
  if (witness) return { inconsistent: true, witness, steps, ms: performance.now() - started };

  for (let step = 0; step < maxSteps; step += 1) {
    if (performance.now() > deadline) break;
    const view = buildPackingView(current);
    const capacity = makeCapacity(view);
    const analyses = analyseBands(current, view, capacity, bands, 0);
    let applied = false;
    for (const analysis of analyses) {
      const marks = marksForBand(current, view, capacity, analysis, analysis.band, {
        allowAssumption: false,
        assumption: () => ({ inconsistent: false, witness: null, chain: [] }),
      });
      const mark = marks.find((entry) => current.cellStates[entry.cell] === CellState.Unknown);
      if (!mark) continue;
      appendChain(steps, [mark]);
      const value = valueOf(mark)!;
      current = {
        ...current,
        cellStates: current.cellStates.map((entry, cell) =>
          cell === mark.cell ? (value === 'star' ? CellState.Star : CellState.Empty) : entry,
        ),
      };
      applied = true;
      break;
    }
    if (!applied) break;
    witness = dead(current);
    if (witness) return { inconsistent: true, witness, steps, ms: performance.now() - started };
  }
  return { inconsistent: false, witness: null, steps, ms: performance.now() - started };
}

/** One pass of the bounds over every band, with no marks applied. */
function analyseBands(
  state: BoardState,
  view: PackingView,
  capacity: (cells: CellId[], limit: number) => number,
  bands: Band[],
  round: number,
): BandAnalysis[] {
  const results: BandAnalysis[] = [];
  for (const band of bands) {
    const indices = band.kind === 'rowBand' ? band.indices : band.indices;
    const inBand = new Set(
      band.kind === 'rowBand'
        ? band.indices.flatMap((row) => Array.from({ length: state.size }, (_, col) => row * state.size + col))
        : band.indices.flatMap((col) => Array.from({ length: state.size }, (_, row) => row * state.size + col)),
    );
    let placed = 0;
    for (const cell of inBand) if (state.cellStates[cell] === CellState.Star) placed += 1;
    const need = state.starsPerLine * indices.length - placed;
    if (need <= 0) continue;

    const infos: BandInfo[] = [];
    for (const region of state.regions) {
      const cells = region.cells;
      if (!cells.some((cell) => inBand.has(cell))) continue;
      const stars = cells.filter((cell) => state.cellStates[cell] === CellState.Star).length;
      const rem = state.starsPerRegion - stars;
      if (rem <= 0) continue;
      const out = viableCellsOf(state, view, cells.filter((cell) => !inBand.has(cell)));
      const inside = viableCellsOf(state, view, cells.filter((cell) => inBand.has(cell)));
      infos.push({
        region: region.id,
        rem,
        out,
        in: inside,
        lower: Math.max(0, rem - capacity(out, rem)),
        cap: rem,
      });
    }
    if (infos.length < 2) continue;
    // Cheap rejection: without a region whose outside candidates are small enough
    // for the capacity helper to answer exactly, every lower bound is 0, every cap
    // is `need`, and no mark follows. That is the common case for a wide band, and
    // it is what keeps the pass over 110 bands affordable.
    if (!infos.some((info) => info.out.length <= MAX_SMALL_SET && info.rem > 0)) continue;

    const totalLower = infos.reduce((sum, info) => sum + info.lower, 0);
    // What the *other* regions are committed to in this band. Two regions' cells
    // can be cheaper to pack together than apart, so a merged pair may commit
    // strictly more than the sum of its halves; merging can only raise the total,
    // which is the safe direction for an upper bound on the target.
    const mergedGains: Array<{ a: number; b: number; gain: number }> = [];
    for (let a = 0; a < infos.length; a += 1) {
      for (let b = a + 1; b < infos.length; b += 1) {
        const A = infos[a];
        const B = infos[b];
        const merged = Math.max(0, A.rem + B.rem - capacity([...A.out, ...B.out], A.rem + B.rem));
        const gain = merged - A.lower - B.lower;
        if (gain > 0) mergedGains.push({ a, b, gain });
      }
    }
    const committed = new Map<number, number>();
    for (let target = 0; target < infos.length; target += 1) {
      let others = totalLower - infos[target].lower;
      for (const pair of mergedGains) {
        if (pair.a === target || pair.b === target) continue;
        others = Math.max(others, totalLower - infos[target].lower - infos[pair.a].lower - infos[pair.b].lower + (infos[pair.a].lower + infos[pair.b].lower + pair.gain));
      }
      committed.set(infos[target].region, others);
      infos[target].cap = Math.max(0, Math.min(infos[target].rem, need - others));
    }

    results.push({ band, marks: [], infos, need, committed });
  }
  return results;
}

/**
 * The marks one band yields from its bounds, including the bounded assumption
 * run for the group case.
 */
function marksForBand(
  state: BoardState,
  view: PackingView,
  capacity: (cells: CellId[], limit: number) => number,
  analysis: BandAnalysis,
  band: Band,
  options: { allowAssumption: boolean; assumption: (cells: CellId[]) => AssumptionVerdict },
): BandCapacityMark[] {
  const marks: BandCapacityMark[] = [];
  const { infos, need } = analysis;
  const committedFor = (region: number) => analysis.committed.get(region) ?? 0;

  for (const info of infos) {
    const committed = Math.max(0, need - info.cap);
    if (info.cap === 0) {
      for (const cell of info.in) {
        marks.push({
          kind: 'inBandCapZero',
          cell,
          band,
          region: info.region,
          need,
          committed: committedFor(info.region),
          // Only the regions that actually commit something: the sentence names them
          // as the source of the band's stars, and a region with a zero lower bound
          // contributes nothing to that claim.
          committedBy: infos
            .filter((other) => other.region !== info.region && other.lower > 0)
            .map((other) => other.region),
          others: infos.filter((other) => other.region !== info.region).map((other) => other.region),
          othersRem: infos
            .filter((other) => other.region !== info.region)
            .reduce((sum, other) => sum + other.rem, 0),
          othersOutsideCap: Math.max(
            0,
            infos
              .filter((other) => other.region !== info.region)
              .reduce((sum, other) => sum + other.rem, 0) - committedFor(info.region),
          ),
          rem: info.rem,
        });
      }
    }
    const outsideNeed = info.rem - info.cap;
    if (outsideNeed < 1 || info.out.length === 0) continue;

    // 2. a cell that touches every out-of-band candidate of the region
    if (info.out.length <= MAX_SMALL_SET) {
      const candidates = new Set<CellId>();
      for (const cell of info.out) {
        for (const neighbour of neighbours8(cell, state.size)) candidates.add(neighbour);
      }
      const outsideSet = new Set(info.out);
      for (const cell of candidates) {
        if (outsideSet.has(cell)) continue; // that star would *be* the region's star
        if (state.cellStates[cell] !== CellState.Unknown) continue;
        const touchesAll = info.out.every((outside) =>
          neighbours8(outside, state.size).includes(cell),
        );
        if (!touchesAll) continue;
        marks.push({
          kind: 'blocksOutside',
          cell,
          band,
          region: info.region,
          need,
          committed: committedFor(info.region),
          inBandCap: info.cap,
          outsideNeed,
          rem: info.rem,
          committedBy: infos
            .filter((other) => other.region !== info.region && other.lower > 0)
            .map((other) => other.region),
          others: infos.filter((other) => other.region !== info.region).map((other) => other.region),
          othersRem: infos
            .filter((other) => other.region !== info.region)
            .reduce((sum, other) => sum + other.rem, 0),
          othersOutsideCap: Math.max(
            0,
            infos
              .filter((other) => other.region !== info.region)
              .reduce((sum, other) => sum + other.rem, 0) - committedFor(info.region),
          ),
          outside: info.out,
        });
      }
    }

    // 3. the region must place exactly its out-of-band capacity there
    const outCap = capacity(info.out, info.rem);
    if (outsideNeed === outCap && info.out.length > 0 && info.out.length <= MAX_SMALL_SET) {
      const packings = maximumPackings(view, info.out, outCap, state.size);
      if (packings.length === 0) continue;
      for (const cell of info.out) {
        const inSome = packings.some((packing) => packing.includes(cell));
        const inAll = packings.every((packing) => packing.includes(cell));
        if (!inSome) {
          marks.push({ kind: 'maxPacking', cell, band, region: info.region, outsideNeed, rem: info.rem, outside: info.out, value: 'cross' });
        } else if (inAll) {
          marks.push({ kind: 'maxPacking', cell, band, region: info.region, outsideNeed, rem: info.rem, outside: info.out, value: 'star' });
        }
      }
    }
  }

  // 4. a group whose outside cells can hold at most one of the band's stars
  if (options.allowAssumption) {
    for (let a = 0; a < infos.length; a += 1) {
      const groups: number[][] = [[a]];
      for (let b = a + 1; b < infos.length; b += 1) groups.push([a, b]);
      for (const group of groups) {
        const selected = group.map((index) => infos[index]);
        const sumRem = selected.reduce((sum, info) => sum + info.rem, 0);
        const assumed = [...new Set(selected.flatMap((info) => info.out))];
        if (sumRem < 1 || assumed.length === 0 || assumed.length > MAX_ASSUMED_SET) continue;
        const groupLower = Math.max(0, sumRem - capacity(assumed, sumRem));
        // The band must be nearly saturated by this group: the rest may keep at
        // most one star there, which is what makes "none of them is a star" fail.
        if (groupLower < need - 1 || groupLower > need) continue;
        const verdict = options.assumption(assumed);
        if (!verdict.inconsistent) continue;
        const assumedSet = new Set(assumed);
        for (let row = 0; row < state.size; row += 1) {
          for (let col = 0; col < state.size; col += 1) {
            const cell = coordToCellId({ row, col }, state.size);
            if (state.cellStates[cell] !== CellState.Unknown || assumedSet.has(cell)) continue;
            const touchesAll = assumed.every((inside) =>
              neighbours8(inside, state.size).includes(cell),
            );
            if (!touchesAll) continue;
            marks.push({
              kind: 'setAssumption',
              cell,
              band,
              assumedCells: assumed,
              regions: selected.map((info) => info.region),
              need,
              groupRem: sumRem,
              groupLower,
              outsideCap: sumRem - groupLower,
              witness: verdict.witness,
              chain: verdict.chain,
            });
          }
        }
      }
    }
  }

  return marks;
}

/**
 * All band-capacity marks for one position.
 *
 * Runs the bounds to a small fixpoint: a mark is applied and the bounds recomputed,
 * because a forced out-of-band star blocks cells for the next region (the cascade
 * is what turns "region H must use R6C1 and R8C1" into "region G is left with a
 * 2x2 block"). The assumption run uses the same code with the hypothesis applied,
 * and only its *inconsistency* verdict is used.
 */
export function bandCapacityMarks(
  state: BoardState,
  options: BandCapacityOptions = {},
): BandCapacityMark[] {
  const now = options.now ?? (() => performance.now());
  const deadline = now() + (options.budgetMs ?? 2000);
  const bands: Band[] = [
    ...enumerateRowBands(state).map((band) => ({ kind: 'rowBand' as const, indices: band.rows })),
    ...enumerateColumnBands(state).map((band) => ({ kind: 'colBand' as const, indices: band.cols })),
  ];

  const allowAssumption = options.allowSetAssumption ?? true;
  const runAssumption = (cells: CellId[]): AssumptionVerdict => {
    if (!allowAssumption) return { inconsistent: false, witness: null, chain: [] };
    if (lastBandCapacityRun.assumptionRuns >= MAX_ASSUMPTION_RUNS) {
      return { inconsistent: false, witness: null, chain: [] };
    }
    lastBandCapacityRun.assumptionRuns += 1;
    const started = now();
    const verdict = runAssumptionOnce(state, cells, Math.max(1, deadline - now()));
    lastBandCapacityRun.assumptionMs += now() - started;
    return verdict;
  };

  const started = now();
  lastBandCapacityRun.ms = 0;
  lastBandCapacityRun.bands = bands.length;
  lastBandCapacityRun.bandsAnalysed = 0;
  lastBandCapacityRun.assumptionRuns = 0;
  lastBandCapacityRun.assumptionMs = 0;
  lastBandCapacityRun.rounds = 1;
  lastBandCapacityRun.stoppedByBudget = false;

  if (now() > deadline) {
    lastBandCapacityRun.stoppedByBudget = true;
    lastBandCapacityRun.ms = now() - started;
    return [];
  }

  // One pass over the position as it stands. An earlier version ran these marks
  // to a fixpoint and reported the later rounds too, and that was wrong: a mark
  // from round two is stated in terms of a position that has already absorbed
  // round one's marks, while the claim that carries it is checked (and rechecked)
  // against the position the schema was called with. The soundness gate caught it
  // as stale arithmetic rather than as a false mark, which is what the premise
  // check is for. The assumption run still iterates internally — its rounds never
  // leave the run, only the inconsistency verdict does.
  const view = buildPackingView(state);
  const capacity = makeCapacity(view);
  const analyses = analyseBands(state, view, capacity, bands, 0);
  lastBandCapacityRun.bandsAnalysed = analyses.length;
  const marks: BandCapacityMark[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < analyses.length; index += 1) {
    if (now() > deadline) {
      lastBandCapacityRun.stoppedByBudget = true;
      break;
    }
    const produced = marksForBand(state, view, capacity, analyses[index], analyses[index].band, {
      allowAssumption,
      assumption: (cells) => runAssumption(cells),
    });
    for (const mark of produced) {
      const value = valueOf(mark);
      if (value === undefined) continue;
      if (state.cellStates[mark.cell] !== CellState.Unknown) continue;
      const key = `${mark.cell}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      marks.push(mark);
    }
  }

  lastBandCapacityRun.ms = now() - started;
  return marks;
}

/** The value a mark states, or undefined when its kind needs no cell value. */
export function valueOf(mark: BandCapacityMark): 'star' | 'cross' | undefined {
  if (mark.kind === 'maxPacking') return mark.value;
  return 'cross';
}
