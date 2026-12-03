/**
 * A5 – Band capacity bounds.
 *
 * The A-family rules subtract *exact* in-band quotas, so a position whose
 * argument only needs a bound is invisible to them: `A1`/`A2` and `B1`/`B2` call
 * `exactRegionBandQuota` and refuse the band when a region's share cannot be
 * pinned down. This rule is the bound-carrying sibling. For a band it asks what
 * each region's cells *outside* the band can pack, which is an upper bound on how
 * many of that region's stars the band does not have to hold, and turns that into
 * four conclusions:
 *
 *   1. a region that can place nothing in the band — its in-band candidates are
 *      crosses;
 *   2. a region that must place stars outside the band, where one cell touches
 *      every one of those cells — that cell is a cross;
 *   3. a region that must place exactly what its out-of-band cells can pack —
 *      cells in no maximum packing are crosses, cells in every one are stars;
 *   4. a group of regions that can keep at most one of the band's stars, where
 *      assuming all their out-of-band cells are crosses makes the position
 *      inconsistent — at least one of them is a star, so a cell touching all of
 *      them is a cross.
 *
 * The board that forced the rule is Maho Yokota at hint 2: regions I and J place
 * at most one of their four stars outside rows 9-10 (three pairwise-adjacent
 * cells), so regions G and H keep at most one star there, which crosses R7C2 and
 * R7C9 — two steps a person makes in a minute and the rule set could not make at
 * all. `specs/soundness-gate.md` section 16 records the position and the three arguments.
 *
 * ## Why this is not a search
 *
 * Every conclusion comes from packing capacity over the cells the position has
 * not decided: `maxPackableStars` enumerates subsets, never completions. The one
 * hypothesis (rule 4) is a set of at most four cells assumed to be crosses, and
 * its conclusion is used only when the assumed position has *no* completion at
 * all — the same reading the branch pass takes of a dead hypothesis. A schema may
 * not call `countSolutions`; this one does not need it, because an inconsistent
 * set of packing facts is a contradiction on its own.
 *
 * The bound direction is the whole soundness argument, and it lives in
 * `helpers/bandCapacity.ts`: a capacity answer may over-estimate, so the lower
 * bound built from it stays sound. Spending a lower bound as an exact figure is
 * what the deleted `cageQuota` rule did, and it produced 654 false marks.
 */

import type { Schema, SchemaContext, SchemaApplication, SchemaDeduction } from '../types';
import type { BoardState } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import type { BandCapacityMark } from '../helpers/bandCapacity';
import { bandCapacityMarks } from '../helpers/bandCapacity';

export const A5_SCHEMA_ID = 'A5_bandCapacityBounds';

interface Group {
  key: string;
  band: BandCapacityMark['band'];
  region: number | null;
  marks: BandCapacityMark[];
}

/** One group of marks per application: same band, same region, same argument. */
function groupMarks(marks: BandCapacityMark[]): Group[] {
  const groups = new Map<string, Group>();
  for (const mark of marks) {
    const region = 'region' in mark ? mark.region : null;
    const key = [
      mark.kind,
      mark.band.kind,
      mark.band.indices.join('_'),
      region ?? 'none',
    ].join(':');
    const group = groups.get(key) ?? { key, band: mark.band, region, marks: [] };
    group.marks.push(mark);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function deductionOf(mark: BandCapacityMark): SchemaDeduction {
  const value = mark.kind === 'maxPacking' ? mark.value : 'cross';
  return { cell: mark.cell, type: value === 'star' ? 'forceStar' : 'forceEmpty' };
}

function claimsFor(group: Group): CellClaim[] {
  const cells = group.marks.map((mark) => mark.cell);
  const first = group.marks[0];
  if (first.kind === 'inBandCapZero') {
    const unit: UnitRef = { kind: 'region', index: first.region };
    // Rule 1's conclusion is a quota of zero, which is what `areaQuota` states.
    const zeros = group.marks as Array<Extract<BandCapacityMark, { kind: 'inBandCapZero' }>>;
    return zeros.map((mark) => ({
      cell: mark.cell,
      value: 'cross' as const,
      reason: {
        kind: 'areaQuota' as const,
        unit,
        area: { kind: 'band' as const, band: mark.band },
        quota: 0,
        cells,
      },
    }));
  }
  if (first.kind === 'blocksOutside') {
    const blocked = group.marks as Array<Extract<BandCapacityMark, { kind: 'blocksOutside' }>>;
    return blocked.map((mark) => ({
      cell: mark.cell,
      value: 'cross' as const,
      reason: {
        kind: 'bandOutside' as const,
        unit: { kind: 'region' as const, index: mark.region },
        band: mark.band,
        inBandCap: mark.inBandCap,
        needed: mark.outsideNeed,
        outside: mark.outside,
      },
    }));
  }
  if (first.kind === 'maxPacking') {
    const packings = group.marks as Array<Extract<BandCapacityMark, { kind: 'maxPacking' }>>;
    return packings.map((mark) => ({
      cell: mark.cell,
      value: mark.value,
      reason: {
        kind: 'maxPacking' as const,
        unit: { kind: 'region' as const, index: mark.region },
        band: mark.band,
        needed: mark.outsideNeed,
        cells: mark.outside,
        value: mark.value,
      },
    }));
  }
  const assumed = group.marks as Array<Extract<BandCapacityMark, { kind: 'setAssumption' }>>;
  return assumed.map((mark) => ({
    cell: mark.cell,
    value: 'cross' as const,
    reason: {
      kind: 'setAssumption' as const,
      band: mark.band,
      assumed: mark.assumedCells,
      regions: mark.regions,
      need: mark.need,
      groupRem: mark.groupRem,
      groupLower: mark.groupLower,
      outsideCap: mark.outsideCap,
      chain: mark.chain,
      witness: mark.witness
        ? {
            region: mark.witness.region,
            needed: mark.witness.needed,
            capacity: mark.witness.capacity,
            cells: mark.witness.cells,
          }
        : undefined,
    },
  }));
}

function applicationsFor(state: BoardState): SchemaApplication[] {
  const marks = bandCapacityMarks(state);
  const visible = marks.filter((mark) => state.cellStates[mark.cell] === CellState.Unknown);
  return groupMarks(visible).map((group) => ({
    schemaId: A5_SCHEMA_ID,
    params: {
      band: group.band.kind,
      indices: group.band.indices,
      region: group.region,
      marks: group.marks.length,
      kind: group.marks[0].kind,
    },
    deductions: group.marks.map(deductionOf),
    claims: claimsFor(group),
  }));
}

export const A5Schema: Schema = {
  id: A5_SCHEMA_ID,
  kind: 'bandBudget',
  // Tier 2 with the other band-budget rules, but after the exact ones: when A1 or
  // B1 can state a quota exactly, its sentence is the better explanation.
  tier: 2,
  priority: 6,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    return applicationsFor(ctx.state);
  },
};
