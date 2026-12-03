/**
 * Independent re-derivation of the numbers a claim's sentence states.
 *
 * `validate.ts` checks the *shape* of a (claim, deduction) pair: the mark is in
 * the reason's cell list, the reason is about that cell, a band budget closes.
 * It never asks whether the numbers in the reason are true of *this* board, and
 * that gap has produced user-visible nonsense more than once: a band figure that
 * ignored stars already placed, a region lettered by its list position, "needs 2
 * more" left over after the count was already exact.
 *
 * This module asks the second question. For each reason kind it recomputes, from
 * `BoardState` alone and without search, every field the sentence puts in a
 * clause, and reports the ones that do not match. It is deliberately a second
 * implementation of the same arithmetic: two derivations that disagree are a bug
 * in one of them, and the emitters have historically been the wrong one.
 *
 * What it cannot check, by construction, is anything that needs search: whether
 * an enumeration was exhaustive, whether a quota is exact rather than a bound,
 * whether a packing list is complete. Those are the entailment oracle's job
 * (`tests/helpers/soundnessOracle.ts`), which proves the *conclusion* instead.
 * This is the cheap half that can run on every hint, and the two halves cover
 * different lies: a true conclusion from a false premise passes the oracle and
 * fails here.
 */
import type { BoardState, CellId, Region } from '../model/types';
import { CellState } from '../model/types';
import type { Area, Band, CellClaim, UnitRef } from './claims';
import { toModelBand } from './claims';
import {
  buildPackingView,
  isViableStarCandidate,
  maxPackableStars,
} from '../helpers/packingCapacity';
import {
  assumptionIsInconsistent,
  assumptionWitness,
  bandCapacityCap,
  capacityOf,
  maximumPackingsOf,
} from '../helpers/bandCapacity';

export interface RecheckProblem {
  field: string;
  problem: string;
}

const STAR = CellState.Star;
const UNKNOWN = CellState.Unknown;

/**
 * A region by its *id*, not by its position in `state.regions`.
 *
 * `puzzleStateToBoardState` builds that array in first-seen cell order, so index
 * and id coincide only by accident (on the bundled boards they do not: index 5
 * holds region 8). Reading `state.regions[index]` here reported a wrong unit for
 * three schemas before this helper existed.
 */
export function regionById(state: BoardState, id: number): Region | undefined {
  return state.regions.find((region) => region.id === id);
}

/**
 * Whether two cells touch, which is what makes a mark a cross in rules 2 and 4:
 * a star at the marked cell would block every cell of the set the sentence names.
 * Diagonal counts, as everywhere else in this puzzle.
 */
function touches(state: BoardState, a: CellId, b: CellId): boolean {
  if (a === b) return false;
  const size = state.size;
  const rowA = Math.floor(a / size);
  const colA = a % size;
  const rowB = Math.floor(b / size);
  const colB = b % size;
  return Math.abs(rowA - rowB) <= 1 && Math.abs(colA - colB) <= 1;
}

function unitCells(state: BoardState, unit: UnitRef): CellId[] {
  switch (unit.kind) {
    case 'row':
      return state.rows[unit.index]?.cells ?? [];
    case 'column':
      return state.cols[unit.index]?.cells ?? [];
    case 'region':
      return regionById(state, unit.index)?.cells ?? [];
  }
}

function starsIn(state: BoardState, cells: readonly CellId[]): number {
  let stars = 0;
  for (const cell of cells) if (state.cellStates[cell] === STAR) stars += 1;
  return stars;
}

/** Stars a unit still has to place, the number every quota sentence states. */
export function remainingStars(state: BoardState, unit: UnitRef): number {
  const required = unit.kind === 'region' ? state.starsPerRegion : state.starsPerLine;
  return required - starsIn(state, unitCells(state, unit));
}

function bandCells(state: BoardState, band: Band): CellId[] {
  return toModelBand(band, state.size).cells ?? [];
}

function areaCells(state: BoardState, area: Area): CellId[] {
  switch (area.kind) {
    case 'band':
      return bandCells(state, area.band);
    case 'outsideBand': {
      const inside = new Set(bandCells(state, area.band));
      const outside: CellId[] = [];
      for (let cell = 0; cell < state.size * state.size; cell += 1) {
        if (!inside.has(cell)) outside.push(cell);
      }
      return outside;
    }
    case 'block':
      return area.cells;
    case 'region':
      return regionById(state, area.region)?.cells ?? [];
  }
}

/**
 * Recompute the numbers in `reason` and return the fields that disagree with the
 * board. An empty list means every claim the sentence makes about a count, a
 * quota or a set membership holds here.
 */
export function recheckClaim(
  state: BoardState,
  claim: CellClaim,
  /** Cells the same application marks, so a reason may name them as stars. */
  marks: ReadonlySet<CellId> = new Set(),
): RecheckProblem[] {
  const problems: RecheckProblem[] = [];
  const fail = (field: string, problem: string) => problems.push({ field, problem });
  const reason = claim.reason;

  const inUnit = (unit: UnitRef): Set<CellId> => new Set(unitCells(state, unit));
  const expectUnknown = (field: string, cells: readonly CellId[]) => {
    for (const cell of cells) {
      if (state.cellStates[cell] === undefined) {
        fail(field, `cell ${cell} is outside the board`);
        return;
      }
      if (state.cellStates[cell] !== UNKNOWN) {
        fail(field, `cell ${cell} is already decided, so it cannot be a candidate`);
        return;
      }
    }
  };
  const expectSubset = (field: string, cells: readonly CellId[], allowed: Set<CellId>) => {
    for (const cell of cells) {
      if (!allowed.has(cell)) {
        fail(field, `cell ${cell} is not inside the unit the reason names`);
        return;
      }
    }
  };

  switch (reason.kind) {
    case 'unitQuota': {
      const placed = starsIn(state, unitCells(state, reason.unit));
      const need = remainingStars(state, reason.unit);
      if (reason.placed !== placed) fail('placed', `sentence says ${reason.placed} placed, board has ${placed}`);
      if (reason.need !== need) fail('need', `sentence says it needs ${reason.need}, board says ${need}`);
      expectSubset('cells', reason.cells, inUnit(reason.unit));
      expectUnknown('cells', reason.cells);
      if (reason.need > reason.cells.length) {
        fail('cells', `${reason.cells.length} cells cannot hold the ${reason.need} stars it needs`);
      }
      break;
    }
    case 'wouldStarve': {
      const need = remainingStars(state, reason.unit);
      if (reason.area) {
        // `needed` is the share of the unit's stars the area must hold, and the
        // area is what makes the number meaningful (G15: "the 1 star it still
        // needs outside rows 1-3" for a region that needs 2 in total).
        //
        // Recompute it the way the schema does: the area absorbs as many stars
        // as it can pack, up to the unit's remaining count, and the rest must go
        // elsewhere. A number that does not match this arithmetic is a stale or
        // mis-scoped count, which is exactly what the old sentence was.
        const areaSet = new Set(areaCells(state, reason.area));
        const view = buildPackingView(state);
        const inArea = unitCells(state, reason.unit).filter(
          (cell) => areaSet.has(cell) && isViableStarCandidate(state, view, cell),
        );
        const capacity = maxPackableStars(view, inArea, need);
        const expected = Math.min(need, capacity);
        if (reason.needed !== expected) {
          fail(
            'needed',
            `sentence says it needs ${reason.needed} in the area, the board's arithmetic says ${expected}`,
          );
        }
        expectSubset('viable', reason.viable, areaSet);
      } else if (reason.needed < 1 || reason.needed > need) {
        fail('needed', `sentence says it needs ${reason.needed}, board says ${need}`);
      }
      // `viable` is what the unit would have left *under the hypothesis that the
      // marked cell is a star*, so it legitimately contains the marked cell (G8's
      // "would leave region H with 1 cell (R6C6)"). Only membership and state are
      // checkable here.
      expectSubset('viable', reason.viable, inUnit(reason.unit));
      expectUnknown('viable', reason.viable);
      break;
    }
    case 'bandOutside': {
      // The bound is the whole argument, so it is recomputed rather than trusted:
      // the sentence says the unit "can place at most N stars" in the band, and
      // `bandCapacityCap` is what N has to be on this position.
      const need = remainingStars(state, reason.unit);
      const cap = bandCapacityCap(state, reason.band, reason.unit.index);
      if (cap === null) {
        fail('unit', `${reason.unit.index} does not reach the band`);
        break;
      }
      if (reason.inBandCap !== cap) {
        fail('inBandCap', `sentence says at most ${reason.inBandCap} in the band, capacity says ${cap}`);
      }
      if (reason.needed !== need - cap) {
        fail('needed', `sentence says ${reason.needed} outside, ${need} - ${cap} says ${need - cap}`);
      }
      if (reason.needed < 1) fail('needed', 'the sentence needs at least one star outside to block the mark');
      const bandCells = new Set(areaCells(state, { kind: 'band', band: reason.band }));
      const unitCellsSet = new Set(unitCells(state, reason.unit));
      for (const cell of reason.outside) {
        if (!unitCellsSet.has(cell)) fail('outside', `${cell} is not in the unit`);
        if (bandCells.has(cell)) fail('outside', `${cell} is inside the band`);
        if (!touches(state, cell, claim.cell)) fail('outside', `${cell} does not touch the marked cell`);
      }
      expectUnknown('outside', reason.outside);
      break;
    }
    case 'maxPacking': {
      const need = remainingStars(state, reason.unit);
      const cap = bandCapacityCap(state, reason.band, reason.unit.index);
      if (cap === null) {
        fail('unit', `${reason.unit.index} does not reach the band`);
        break;
      }
      if (reason.needed !== need - cap) {
        fail('needed', `sentence says ${reason.needed} outside, ${need} - ${cap} says ${need - cap}`);
      }
      const outNeed = reason.needed;
      if (outNeed < 1) fail('needed', 'the rule needs at least one star outside the band');
      if (capacityOf(state, reason.cells, outNeed) !== outNeed) {
        fail('cells', `the cells cannot hold the ${outNeed} stars the sentence assumes`);
      }
      const packings = maximumPackingsOf(state, reason.cells, outNeed);
      if (packings.length === 0) {
        fail('cells', 'no packing of the stated size uses these cells');
        break;
      }
      const appears = packings.some((packing) => packing.includes(claim.cell));
      if (reason.value === 'cross' && appears) {
        fail('value', 'a maximum packing uses the marked cell, so it is not a cross');
      }
      if (reason.value === 'star') {
        const inAll = packings.every((packing) => packing.includes(claim.cell));
        if (!inAll) fail('value', 'a maximum packing avoids the marked cell, so it is not a star');
      }
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'setAssumption': {
      // The premise is the bound plus the inconsistency, and both are re-derived
      // here: a set whose "none of these is a star" case is fine must not carry a
      // cross, and neither must one whose stated numbers do not add up.
      const view = buildPackingView(state);
      for (const cell of reason.assumed) {
        if (!touches(state, cell, claim.cell)) fail('assumed', `${cell} does not touch the marked cell`);
        if (state.cellStates[cell] === 1) fail('assumed', `${cell} already holds a star`);
      }
      // The bound the sentence states, recomputed: the band's remaining stars, the
      // group's remaining stars, the capacity of the cells the group has outside the
      // band, and the share that must therefore be inside. These are the numbers the
      // argument turns on, and a sentence that states them wrongly is as bad as a
      // false mark.
      const bandSet = new Set(bandCells(state, reason.band));
      const bandNeed =
        state.starsPerLine * reason.band.indices.length -
        [...bandSet].filter((cell) => state.cellStates[cell] === CellState.Star).length;
      if (reason.need !== bandNeed) {
        fail('need', `sentence says the band needs ${reason.need}, board says ${bandNeed}`);
      }
      let groupRem = 0;
      for (const index of reason.regions) {
        const unit: UnitRef = { kind: 'region', index };
        groupRem += remainingStars(state, unit);
        // The sentence says these are the group's *only* cells outside the band; a
        // viable one left out would make that false.
        const outsideViable = unitCells(state, unit).filter(
          (cell) => !bandSet.has(cell) && isViableStarCandidate(state, view, cell),
        );
        for (const cell of outsideViable) {
          if (!reason.assumed.includes(cell)) {
            fail('assumed', `${cell} is an out-of-band cell of region ${index} that the sentence omits`);
          }
        }
      }
      if (reason.groupRem !== groupRem) {
        fail('groupRem', `sentence says ${reason.groupRem} stars remain, board says ${groupRem}`);
      }
      const outsideCap = Math.min(groupRem, capacityOf(state, reason.assumed, groupRem));
      if (reason.outsideCap !== outsideCap) {
        fail('outsideCap', `sentence says those cells take ${reason.outsideCap}, capacity says ${outsideCap}`);
      }
      if (reason.groupLower !== groupRem - outsideCap) {
        fail('groupLower', `sentence says at least ${reason.groupLower} inside, ${groupRem} - ${outsideCap} says ${groupRem - outsideCap}`);
      }
      if (reason.groupLower > reason.need) {
        fail('groupLower', `${reason.groupLower} exceeds the band's ${reason.need} stars`);
      }
      if (!assumptionIsInconsistent(state, reason.assumed)) {
        fail('assumed', 'assuming none of the cells is a star is not inconsistent on this position');
        break;
      }
      if (reason.witness) {
        // The witness describes the *assumed* position, not this one: it is the
        // region left short after the hypothesis has been propagated. So it is
        // checked by re-deriving it, not by arithmetic on this board's counts.
        const fresh = assumptionWitness(state, reason.assumed);
        if (!fresh) {
          fail('witness', 'the assumption run names no stranded region on this position');
          break;
        }
        if (reason.witness.region !== fresh.region) {
          fail('witness', `sentence names region ${reason.witness.region}, the run strands ${fresh.region}`);
        }
        if (reason.witness.needed !== fresh.needed) {
          fail('witness', `sentence says ${fresh.region} needs ${reason.witness.needed}, the run says ${fresh.needed}`);
        }
        if (reason.witness.capacity !== fresh.capacity) {
          fail('witness', `sentence says ${fresh.region} can hold ${reason.witness.capacity}, the run says ${fresh.capacity}`);
        }
      }
      break;
    }
    case 'intersectionCap': {
      const unitNeed = remainingStars(state, reason.unit);
      if (reason.unitNeed !== unitNeed) {
        fail('unitNeed', `sentence says the unit needs ${reason.unitNeed}, board says ${unitNeed}`);
      }
      let regionsNeed = 0;
      for (const index of reason.regions) {
        const region = regionById(state, index);
        if (!region) {
          fail('regions', `no region ${index}`);
          continue;
        }
        regionsNeed += state.starsPerRegion - starsIn(state, region.cells);
      }
      if (reason.regionsNeed !== regionsNeed) {
        fail('regionsNeed', `sentence says the regions need ${reason.regionsNeed}, board says ${regionsNeed}`);
      }
      if (reason.unitOutsideCap > unitNeed) {
        fail('unitOutsideCap', `cap ${reason.unitOutsideCap} exceeds the ${unitNeed} stars it needs`);
      }
      if (reason.regionsOutsideCap > regionsNeed) {
        fail('regionsOutsideCap', `cap ${reason.regionsOutsideCap} exceeds the ${regionsNeed} stars they need`);
      }
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'areaQuota': {
      const unitStars = remainingStars(state, reason.unit);
      const areaSet = new Set(areaCells(state, reason.area));
      expectSubset('cells', reason.cells, new Set([...inUnit(reason.unit)].filter((c) => areaSet.has(c))));
      expectUnknown('cells', reason.cells);
      if (reason.quota < 0 || reason.quota > unitStars) {
        fail('quota', `quota ${reason.quota} is outside 0..${unitStars}`);
      }
      break;
    }
    case 'cageQuota': {
      const need = remainingStars(state, reason.unit);
      if (reason.quota !== need) {
        fail('quota', `sentence says the unit needs ${reason.quota}, board says ${need}`);
      }
      const band = new Set(bandCells(state, reason.band));
      for (const block of reason.bandBlocks) {
        for (const cell of block) {
          if (!band.has(cell)) {
            fail('bandBlocks', `block cell ${cell} is outside the band`);
            break;
          }
        }
      }
      expectUnknown('candidates', reason.candidates);
      break;
    }
    case 'lockedLine': {
      const region = regionById(state, reason.region);
      if (!region) {
        fail('region', `no region ${reason.region}`);
        break;
      }
      const need = state.starsPerRegion - starsIn(state, region.cells);
      if (reason.need !== need) fail('need', `sentence says it needs ${reason.need}, board says ${need}`);
      // The sentence is "every other cell in <line> cannot hold one": `outside`
      // is the line's cells that the region does not own, not the region's.
      const line = new Set(unitCells(state, reason.line));
      const owned = new Set(region.cells);
      for (const cell of reason.outside) {
        if (!line.has(cell)) {
          fail('outside', `cell ${cell} is not in the line the reason names`);
          break;
        }
        if (owned.has(cell)) {
          fail('outside', `cell ${cell} belongs to the region, so it is not "every other cell"`);
          break;
        }
      }
      expectUnknown('outside', reason.outside);
      break;
    }
    case 'allCompletions': {
      // The count itself needs the search this module deliberately does not run
      // (see the header: whether an enumeration was exhaustive is the oracle's
      // question). What is checkable here is the shape of the statement on this
      // board: at least one completion, and cells that are still undecided.
      if (reason.completions < 1) {
        fail('completions', `sentence says ${reason.completions} completions, so there is nothing to agree`);
      }
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'blockStar': {
      const placed = starsIn(state, reason.window);
      if (reason.placedStars !== placed) {
        fail('placedStars', `sentence says ${reason.placedStars} stars in the window, board has ${placed}`);
      }
      if (reason.window.length !== 4) fail('window', 'a 2x2 window has four cells');
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'adjacency': {
      if (reason.stars.length === 0) fail('stars', 'an adjacency argument needs a star');
      for (const star of reason.stars) {
        if (state.cellStates[star] !== STAR && !marks.has(star)) {
          fail('stars', `cell ${star} is not a star`);
        }
      }
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'projection': {
      if (reason.minStars < 0) fail('minStars', `a lower bound cannot be ${reason.minStars}`);
      if (reason.minStars > reason.candidates.length) {
        fail('minStars', `at least ${reason.minStars} stars in ${reason.candidates.length} candidates`);
      }
      expectUnknown('candidates', reason.candidates);
      break;
    }
    case 'runCells':
    case 'twoOfThreeInUnit':
    case 'oneOfTwoInUnit': {
      const need = remainingStars(state, reason.unit);
      if (reason.need !== need) fail('need', `sentence says it needs ${reason.need}, board says ${need}`);
      const run = reason.kind === 'oneOfTwoInUnit' ? reason.pair : reason.run;
      expectSubset('run', run, inUnit(reason.unit));
      expectUnknown('run', run);
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'otherUnitStars': {
      const need = remainingStars(state, reason.other);
      if (reason.otherNeed !== need) {
        fail('otherNeed', `sentence says it needs ${reason.otherNeed}, board says ${need}`);
      }
      expectSubset('otherCells', reason.otherCells, inUnit(reason.other));
      expectUnknown('otherCells', reason.otherCells);
      break;
    }
    case 'sharedQuota': {
      const need = remainingStars(state, reason.unit);
      if (reason.need !== need) fail('need', `sentence says it needs ${reason.need}, board says ${need}`);
      expectSubset('cells', reason.cells, inUnit(reason.unit));
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'saturation': {
      const budget = reason.budget;
      const band = bandCells(state, budget.band);
      const placed = starsIn(state, band);
      if (budget.placedInBand !== placed) {
        fail('placedInBand', `sentence says ${budget.placedInBand} stars in the band, board has ${placed}`);
      }
      const required = state.starsPerLine * budget.band.indices.length;
      if (budget.needInBand !== required - placed) {
        fail('needInBand', `sentence says the band needs ${budget.needInBand}, board says ${required - placed}`);
      }
      let contributed = 0;
      const bandCellSet = new Set(band);
      for (const contribution of budget.contributions) {
        contributed += contribution.stars;
        const region = regionById(state, contribution.region);
        if (!region) {
          fail('contributions', `no region ${contribution.region}`);
          continue;
        }
        const actualPlaced = starsIn(
          state,
          region.cells.filter((cell) => bandCellSet.has(cell)),
        );
        if (contribution.placed !== actualPlaced) {
          fail(
            'contributions',
            `region ${contribution.region} has ${actualPlaced} stars in the band, sentence says ${contribution.placed}`,
          );
        }
      }
      if (contributed + budget.remainingForTarget !== budget.needInBand) {
        fail('contributions', 'the contributions do not add up to the band need');
      }
      expectUnknown('cells', reason.cells);
      break;
    }
    case 'confinement': {
      // The sentence states one region's contribution to the band ("region F
      // still needs 2 stars in rows 1-2, 1 already placed") and that everything
      // it can still place sits there. The band's own need is not in the text.
      const contribution = reason.budget.contributions.find(
        (entry) => entry.region === reason.region,
      );
      if (!contribution) {
        fail('contributions', `the budget has no contribution for region ${reason.region}`);
        break;
      }
      const region = regionById(state, reason.region);
      if (!region) {
        fail('contributions', `no region ${reason.region}`);
        break;
      }
      const band = new Set(bandCells(state, reason.budget.band));
      const regionInBand = region.cells.filter((cell) => band.has(cell));
      const placed = starsIn(state, regionInBand);
      if (contribution.placed !== placed) {
        fail(
          'contributions',
          `region ${reason.region} has ${placed} stars in the band, sentence says ${contribution.placed}`,
        );
      }
      const need = state.starsPerRegion - starsIn(state, region.cells);
      if (contribution.stars !== need) {
        fail(
          'contributions',
          `region ${reason.region} needs ${need} stars, sentence says ${contribution.stars}`,
        );
      }
      // "everything it can place sits in the band": no candidate outside.
      for (const cell of region.cells) {
        if (band.has(cell)) continue;
        if (state.cellStates[cell] !== UNKNOWN) continue;
        fail('cells', `region ${reason.region} still has the undecided cell ${cell} outside the band`);
        break;
      }
      expectUnknown('cells', reason.cells);
      break;
    }
    default:
      // Reasons whose sentence states no recomputable count (patterns, case
      // splits, chains) are covered by the entailment oracle, not here.
      break;
  }

  return problems;
}

/**
 * Recheck every mark claim of an application.
 *
 * Context claims (cells the hint mentions without marking) are skipped: they name
 * other cells for the reader, and a wrong context claim is a highlighting bug
 * rather than a stated premise.
 */
export function recheckClaims(
  state: BoardState,
  claims: readonly CellClaim[],
  marks: ReadonlySet<CellId> = new Set(),
): RecheckProblem[] {
  const problems: RecheckProblem[] = [];
  for (const claim of claims) {
    if (claim.context === true) continue;
    for (const problem of recheckClaim(state, claim, marks)) {
      problems.push({ field: `${claim.reason.kind}.${problem.field}`, problem: problem.problem });
    }
  }
  return problems;
}
