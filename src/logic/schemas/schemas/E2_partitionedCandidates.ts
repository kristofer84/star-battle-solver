/**
 * E2 – Partitioned Candidates
 * 
 * Constrain star placement when a group's candidate cells
 * are partitioned into disjoint subareas.
 * 
 * Priority: 1 (after E1)
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { Group, BoardState } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import { getStarsRemainingInGroup, getCandidatesInGroup } from '../helpers/groupHelpers';
import { partitionCandidates, type Partition } from '../helpers/partitionHelpers';

/** A group plus the row/column/region it stands for, as the claim model names it. */
interface GroupView {
  group: Group;
  unit: UnitRef;
}

/** Stars the group already holds: the `placed` number of the quota claim. */
function starsIn(group: Group, state: BoardState): number {
  let stars = 0;
  for (const cellId of group.cells) {
    if (state.cellStates[cellId] === CellState.Star) stars += 1;
  }
  return stars;
}

/**
 * Build E2 explanation
 */
function buildE2Explanation(group: Group, partitions: Partition[], quota: number): ExplanationInstance {
  return {
    schemaId: 'E2_partitionedCandidates',
    steps: [
      {
        kind: 'countStarsInBand',
        entities: {
          group: {
            kind: group.kind,
            id: group.id,
          },
          remainingStars: quota,
          partitions: partitions.map((p, i) => ({
            partitionIndex: i,
            candidateCount: p.cells.length,
          })),
        },
      },
    ],
  };
}

/**
 * E2 Schema implementation
 */
export const E2Schema: Schema = {
  id: 'E2_partitionedCandidates',
  kind: 'core',
  priority: 1,
  tier: 1, // Same priority as E1
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;

    // Get all groups
    const groups: GroupView[] = [];
    for (const row of state.rows) {
      groups.push({
        group: {
          kind: 'row',
          id: `row_${row.rowIndex}`,
          cells: row.cells,
          starsRequired: row.starsRequired,
        },
        unit: { kind: 'row', index: row.rowIndex },
      });
    }
    for (const col of state.cols) {
      groups.push({
        group: {
          kind: 'column',
          id: `col_${col.colIndex}`,
          cells: col.cells,
          starsRequired: col.starsRequired,
        },
        unit: { kind: 'column', index: col.colIndex },
      });
    }
    for (const region of state.regions) {
      groups.push({
        group: {
          kind: 'region',
          id: `region_${region.id}`,
          cells: region.cells,
          starsRequired: region.starsRequired,
        },
        unit: { kind: 'region', index: region.id },
      });
    }

    for (const { group, unit } of groups) {
      const q = getStarsRemainingInGroup(group, state);
      const partitions = partitionCandidates(group, state);

      // Sum of candidate counts across partitions
      const total = partitions.reduce((sum, p) => sum + p.cells.length, 0);

      // If total equals remaining stars, all candidates must be stars
      if (total === q && q > 0) {
        const deductions = partitions.flatMap(p =>
          p.cells.map(c => ({ cell: c, type: 'forceStar' as const }))
        );

        // The unit's quota is what decides it: `q` stars still needed among the
        // `total` candidate cells the partitions hold. The same numbers the rule
        // counted, so the sentence cannot describe a different set.
        const cells = partitions.flatMap(p => p.cells);
        const placed = starsIn(group, state);
        const claims: CellClaim[] = deductions.map((deduction) => ({
          cell: deduction.cell,
          value: 'star',
          reason: { kind: 'unitQuota', unit, need: q, cells, placed },
        }));

        applications.push({
          schemaId: 'E2_partitionedCandidates',
          claims,
          params: {
            groupId: group.id,
            groupKind: group.kind,
            quota: q,
            partitionCount: partitions.length,
          },
          deductions,
          explanation: buildE2Explanation(group, partitions, q),
        });
      }
    }

    return applications;
  },
};

