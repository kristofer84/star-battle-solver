/**
 * C4 – Cage Exclusion
 * 
 * Identify when a 2×2 block's single star cannot lie in certain cells
 * due to adjacency or line/region saturation.
 * 
 * Priority: 4
 */

import type { Schema, SchemaContext, SchemaApplication } from '../types';
import type { CellClaim, UnitRef } from '../explanation/claims';
import type { Block2x2, Group } from '../model/types';
import { isStarCandidate } from '../helpers/cellHelpers';
import { getGroupsIntersectingCells, getQuotaInBlock } from '../helpers/blockHelpers';

/** The unit a `Group` names, in the claim vocabulary. */
function unitOf(group: Group): UnitRef {
  const index = Number(group.id.replace(/^[a-z]+_/, ''));
  if (group.kind === 'row') return { kind: 'row', index };
  if (group.kind === 'column') return { kind: 'column', index };
  return { kind: 'region', index };
}

/**
 * The typed reason for one block: the group's quota inside the 2x2 window.
 *
 * A 2x2 block holds at most one star, so a group that must place none of its
 * stars here cannot use any of its cells in it (crosses), and a group that must
 * place one has only the candidates the caller kept (a star when one is left).
 */
function buildC4Claims(
  block: Block2x2,
  group: Group,
  caseType: 'exclude' | 'forceIn',
  quota: number,
  cells: number[]
): CellClaim[] {
  return cells.map((cell) => ({
    cell,
    value: caseType === 'forceIn' ? 'star' : 'cross',
    reason: {
      kind: 'areaQuota',
      unit: unitOf(group),
      area: { kind: 'block', cells: block.cells },
      quota,
      cells,
    },
  }));
}

/**
 * C4 Schema implementation
 */
export const C4Schema: Schema = {
  id: 'C4_cageExclusion',
  kind: 'cage2x2',
  priority: 4,
  tier: 3,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;

    // For each 2×2 block
    for (const block of state.blocks2x2) {
      const validCells = block.cells.filter(c => isStarCandidate(state, c));

      if (validCells.length === 0) continue;

      // Check all groups intersecting this block
      const groups = getGroupsIntersectingCells(state, block.cells);

      for (const G of groups) {
        const quota = getQuotaInBlock(G, block, state);

        // Case 1: G must not place a star here (quota = 0)
        if (quota === 0) {
          const deductions = block.cells
            .filter(c => G.cells.includes(c))
            .map(c => ({ cell: c, type: 'forceEmpty' as const }));

          if (deductions.length > 0) {
            const excluded = deductions.map((deduction) => deduction.cell);
            const claims = buildC4Claims(block, G, 'exclude', quota, excluded);

            applications.push({
              schemaId: 'C4_cageExclusion',
              params: {
                blockId: block.id,
                groupId: G.id,
                case: 'exclude',
              },
              deductions,
              claims,
            });
          }
        }

        // Case 2: G must place a star here (quota = 1) and only one valid cell
        if (quota === 1) {
          const possible = validCells.filter(c => G.cells.includes(c));
          if (possible.length === 1) {
            const deductions = [{ cell: possible[0], type: 'forceStar' as const }];
            const claims = buildC4Claims(block, G, 'forceIn', quota, [possible[0]]);

            applications.push({
              schemaId: 'C4_cageExclusion',
              params: {
                blockId: block.id,
                groupId: G.id,
                case: 'forceIn',
              },
              deductions,
              claims,
            });
          }
        }
      }
    }

    return applications;
  },
};

