/**
 * F1 – Region-Pair Exclusion
 * 
 * When two regions compete for the same constrained area,
 * one region saturating it forces the other away.
 * 
 * Priority: 6
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { CellId, Region, RowBand, ColumnBand } from '../model/types';
import { CellState } from '../model/types';
import { computeRemainingStarsInBand, enumerateBands, getRegionBandQuota, exactRegionBandQuota } from '../helpers/bandHelpers';
import { isStarCandidate } from '../helpers/cellHelpers';

/**
 * Build F1 explanation
 */
function buildF1Explanation(
  regionA: Region,
  regionB: Region,
  zone: RowBand | ColumnBand,
  quotaA: number,
  cellsToCross: number[] = []
): ExplanationInstance {
  return {
    schemaId: 'F1_regionPairExclusion',
    steps: [
      {
        kind: 'countRegionQuota',
        entities: {
          regionA: { kind: 'region', regionId: regionA.id },
          regionB: { kind: 'region', regionId: regionB.id },
          zone: zone.type === 'rowBand'
            ? { kind: 'rowBand', rows: zone.rows }
            : { kind: 'colBand', cols: zone.cols },
          quotaA,
        },
      },
      {
        kind: 'eliminateOtherRegionCells',
        entities: {
          // Structured, so the sentence can name the regions, the band and the
          // cells instead of saying "zone".
          regionA: { kind: 'region', regionId: regionA.id },
          regionB: { kind: 'region', regionId: regionB.id },
          zone: zone.type === 'rowBand'
            ? { kind: 'rowBand', rows: zone.rows }
            : { kind: 'colBand', cols: zone.cols },
          cells: cellsToCross,
        },
      },
    ],
  };
}

/**
 * F1 Schema implementation
 */
export const F1Schema: Schema = {
  id: 'F1_regionPairExclusion',
  kind: 'multiRegion',
  priority: 6,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;

    const regions = state.regions;
    const zones = enumerateBands(state);

    // Per (zone, region) bookkeeping, computed once instead of once per
    // (pair, zone). The pair loop is 45 pairs x 110 zones, so the old shape
    // rebuilt the same candidate lists 9900 times (each with a fresh
    // `new Set(rows)`) and walked every region's cells for the bounds below.
    // The lists, the zone order and the pair order are unchanged, so the
    // applications come out in the same order.
    interface ZoneRegionInfo {
      /** Unknown cells of the region inside the zone. */
      cells: CellId[];
      /** Stars of the region already placed inside the zone. */
      starsIn: number;
      /** Unknown cells of the region outside the zone. */
      unknownOutside: number;
      /** Stars the region still has to place. */
      remaining: number;
    }

    const infoByZone: Array<Map<number, ZoneRegionInfo>> = zones.map((zone) => {
      const rowSet = zone.type === 'rowBand' ? new Set(zone.rows) : null;
      const colSet = zone.type === 'colBand' ? new Set(zone.cols) : null;
      const inside = (cellId: CellId): boolean =>
        rowSet ? rowSet.has(Math.floor(cellId / state.size)) : colSet!.has(cellId % state.size);

      const byRegion = new Map<number, ZoneRegionInfo>();
      for (const region of regions) {
        const info: ZoneRegionInfo = { cells: [], starsIn: 0, unknownOutside: 0, remaining: 0 };
        for (const cellId of region.cells) {
          const cellState = state.cellStates[cellId];
          const inZone = inside(cellId);
          if (cellState === CellState.Star) {
            if (inZone) info.starsIn += 1;
            info.remaining -= 1;
          } else if (cellState === CellState.Unknown) {
            if (inZone) info.cells.push(cellId);
            else info.unknownOutside += 1;
          }
        }
        info.remaining += region.starsRequired;
        byRegion.set(region.id, info);
      }
      return byRegion;
    });

    // Stars the zone can still take, needed by the upper bound below.
    const remainingByZone = zones.map(zone => computeRemainingStarsInBand(zone, state));

    // For each pair of regions
    for (let i = 0; i < regions.length; i++) {
      for (let j = i + 1; j < regions.length; j++) {
        const A = regions[i];
        const B = regions[j];

        for (let z = 0; z < zones.length; z++) {
          const zone = zones[z];
          const infoA = infoByZone[z].get(A.id)!;
          const infoB = infoByZone[z].get(B.id)!;
          const XA = infoA.cells;
          const XB = infoB.cells;

          // Cheap rejections before the quota search. The rule needs a candidate
          // of A in the zone (otherwise `candA.length === qA` with `qA > 0` is
          // false) and a candidate of B to cross out (otherwise it would emit an
          // application with no deductions).
          if (XA.length === 0 || XB.length === 0) continue;
          if (infoA.remaining <= 0) continue;

          // `qA` lies in [lower, upper], where
          //   lower = starsIn + max(0, remaining - unknownOutside)
          //   upper = starsIn + min(remaining, stars the zone can still take)
          // and the rule wants `qA === candA.length`, with `candA` a subset of
          // XA. A candidate count outside that window can never match, so the
          // quota search is skipped. The bounds are exact and O(region), so no
          // application is dropped. Same reasoning as D2's pre-check.
          const lowerA = infoA.starsIn + Math.max(0, infoA.remaining - infoA.unknownOutside);
          const upperA = infoA.starsIn + Math.min(infoA.remaining, remainingByZone[z]);
          if (XA.length < lowerA || XA.length > upperA) continue;

          // Exact, not searched: a lower bound cannot tell us that every one of
          // A's candidates here is a star.
          const exactA = exactRegionBandQuota(state, A, zone);
          if (!exactA) continue;
          const remainingAInZone = exactA.quota - infoA.starsIn;
          if (remainingAInZone <= 0) continue;

          const candB = XB.filter(c => isStarCandidate(state, c));
          if (candB.length === 0) continue;

          const candA = XA.filter(c => isStarCandidate(state, c));

          // A's candidates here are exactly what A still needs, so all of them are
          // stars. What that rules out is B using those same cells. It does not
          // rule out B using other cells in the zone: on a board where D's only
          // free cells sit in rows 1-3, "D cannot place a star in rows 1-3" is
          // false, and the old body said exactly that.
          if (candA.length === remainingAInZone) {
            const shared = candB.filter(c => candA.includes(c));
            if (shared.length === 0) continue;
            const deductions = shared.map(c => ({ cell: c, type: 'forceEmpty' as const }));

            if (deductions.length > 0) {
              // Typed reasons: the sentence is rendered from these, so it cannot
              // describe cells the scheme does not mark, nor claim a bound as
              // exact. See explanation/claims.ts.
              const claims = shared.map((cellId) => ({
                cell: cellId,
                value: 'cross' as const,
                reason: {
                  kind: 'unitQuota' as const,
                  unit: { kind: 'region' as const, index: A.id },
                  need: remainingAInZone,
                  cells: shared,
                  placed: infoA.starsIn,
                },
              }));
              applications.push({
                claims,
                schemaId: 'F1_regionPairExclusion',
                params: {
                  regionA: A.id,
                  regionB: B.id,
                  zone: zone.type === 'rowBand' ? zone.rows : zone.cols,
                  zoneType: zone.type,
                  quotaA: exactA.quota,
                },
                deductions,
                explanation: buildF1Explanation(A, B, zone, exactA.quota, shared),
              });
            }
          }
        }
      }
    }

    return applications;
  },
};

