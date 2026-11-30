/**
 * E1 – Candidate Deficit Schema
 * 
 * Detects when a group has exactly as many candidates as needed stars.
 * All candidates must be stars.
 * 
 * Priority: 1 (highest - most basic deduction)
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance, DeductionType } from '../types';
import type { Group, BoardState, CellId } from '../model/types';
import { CellState } from '../model/types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import { getStarsRemainingInGroup, getCandidatesInGroup } from '../helpers/groupHelpers';

/** A group plus the unit it is, in the claim model's terms. */
interface GroupView {
  group: Group;
  unit: UnitRef;
}

/**
 * Get all groups from board state, each with the row/column/region it stands
 * for. The claim model names the unit, so the index has to survive the trip; the
 * group id alone (`row_3`) is the phrasing helper's spelling, not a number.
 */
function getAllGroups(state: BoardState): GroupView[] {
  const groups: GroupView[] = [];

  // Add rows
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

  // Add columns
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

  // Add regions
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

  return groups;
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
 * Build E1 explanation
 */
function buildE1Explanation(group: Group, candidates: CellId[], state: BoardState): ExplanationInstance {
  const remainingStars = getStarsRemainingInGroup(group, state);
  return {
    schemaId: 'E1_candidateDeficit',
    steps: [
      {
        kind: 'countStarsInBand', // Reusing step kind, but this is for group
        entities: {
          group: {
            kind: group.kind,
            id: group.id,
          },
          remainingStars,
          candidates: candidates.length,
        },
      },
    ],
  };
}

/**
 * E1 Schema implementation
 */
export const E1Schema: Schema = {
  id: 'E1_candidateDeficit',
  kind: 'core',
  priority: 1,
  tier: 1, // Highest priority
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    
    // Get all groups
    const groups = getAllGroups(state);
    
    for (const { group, unit } of groups) {
      const q = getStarsRemainingInGroup(group, state);
      const candidates = getCandidatesInGroup(group, state);
      
      
      // E1 rules:
      // 1) If candidates.length === remaining stars (q), all candidates must be stars.
      // 2) If q === 0, the group is already complete, so all remaining candidates must be empty.
      if ((q > 0 && candidates.length === q) || (q === 0 && candidates.length > 0)) {
        const forceType = q === 0 ? 'forceEmpty' : 'forceStar';
        const deductions = candidates.map(cell => ({ cell, type: forceType as DeductionType }));
        const explanation = buildE1Explanation(group, candidates, state);

        // One claim per mark, all reading off the same quota count: `q` stars
        // still needed, `candidates.length` cells left to place them in, and the
        // `placed` stars already in the unit. With q === 0 every remaining cell
        // is a cross, and the sentence says so with the same three numbers.
        const claimValue = q === 0 ? 'cross' as const : 'star' as const;
        const placed = starsIn(group, state);
        const claims: CellClaim[] = deductions.map((deduction) => ({
          cell: deduction.cell,
          value: claimValue,
          reason: { kind: 'unitQuota', unit, need: q, cells: candidates, placed },
        }));

        applications.push({
          schemaId: 'E1_candidateDeficit',
          claims,
          params: {
            groupId: group.id,
            groupKind: group.kind,
            remainingStars: q,
            candidateCount: candidates.length,
          },
          deductions,
          explanation,
        });
      }
    }
    
    return applications;
  },
};
