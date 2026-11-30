/**
 * D1 – Row × Column Intersection Squeeze
 * 
 * Determine forced star/empty by comparing needed stars
 * in intersecting row/column groups.
 * 
 * Priority: 5
 */

import type { Schema, SchemaContext, SchemaApplication } from '../types';
import { getStarsRemainingInGroup, getCandidatesInGroup } from '../helpers/groupHelpers';
import type { Group } from '../model/types';
import type { CellClaim } from '../explanation/claims';

/**
 * The typed reason for one intersection mark.
 *
 * Both cases are a unit quota: the intersection cell is a star when one of the
 * two units has exactly as many candidates as stars left (every candidate is a
 * star), and a cross when one of them is already full. The row is read first,
 * matching the order the two conditions were tested in before.
 */
function buildD1Claims(
  row: Group,
  col: Group,
  cell: number,
  caseType: 'forcedStar' | 'forcedEmpty',
  rowNeeds: number,
  rowCandidates: number[],
  colNeeds: number,
  colCandidates: number[]
): CellClaim[] {
  const useRow = caseType === 'forcedStar'
    ? rowCandidates.length === rowNeeds
    : rowNeeds === 0;
  const unit = useRow
    ? { kind: 'row' as const, index: Number(row.id.replace('row_', '')) }
    : { kind: 'column' as const, index: Number(col.id.replace('col_', '')) };
  const need = useRow ? rowNeeds : colNeeds;
  const cells = useRow ? rowCandidates : colCandidates;
  const placed = (useRow ? row.starsRequired ?? 0 : col.starsRequired ?? 0) - need;

  return [{
    cell,
    value: caseType === 'forcedStar' ? 'star' : 'cross',
    reason: { kind: 'unitQuota', unit, need, cells, placed },
  }];
}

/**
 * D1 Schema implementation
 */
export const D1Schema: Schema = {
  id: 'D1_rowColIntersection',
  kind: 'mixed',
  priority: 5,
  tier: 2,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const applications: SchemaApplication[] = [];
    const { state } = ctx;
    const size = state.size;

    // For each row and column intersection
    for (const row of state.rows) {
      const rowGroup: Group = {
        kind: 'row',
        id: `row_${row.rowIndex}`,
        cells: row.cells,
        starsRequired: row.starsRequired,
      };

      for (const col of state.cols) {
        const colGroup: Group = {
          kind: 'column',
          id: `col_${col.colIndex}`,
          cells: col.cells,
          starsRequired: col.starsRequired,
        };

        // Get intersection cell
        const p = row.rowIndex * size + col.colIndex;

        // Check if cell is a candidate
        if (state.cellStates[p] !== 0) continue; // Not Unknown

        const rowNeeds = getStarsRemainingInGroup(rowGroup, state);
        const colNeeds = getStarsRemainingInGroup(colGroup, state);

        const rowCandidates = getCandidatesInGroup(rowGroup, state);
        const colCandidates = getCandidatesInGroup(colGroup, state);

        const rowCandidatesWithoutP = rowCandidates.filter(x => x !== p);
        const colCandidatesWithoutP = colCandidates.filter(x => x !== p);

        // Case 1: Forced star - removing p would leave row/col without enough candidates
        if (rowCandidatesWithoutP.length < rowNeeds || colCandidatesWithoutP.length < colNeeds) {
          applications.push({
            schemaId: 'D1_rowColIntersection',
            params: {
              row: row.rowIndex,
              col: col.colIndex,
              case: 'forcedStar',
            },
            deductions: [{ cell: p, type: 'forceStar' }],
            claims: buildD1Claims(
              rowGroup, colGroup, p, 'forcedStar',
              rowNeeds, rowCandidates, colNeeds, colCandidates
            ),
          });
          continue;
        }

        // Case 2: Forced empty - row/column quota already satisfied
        if (rowNeeds === 0 || colNeeds === 0) {
          applications.push({
            schemaId: 'D1_rowColIntersection',
            params: {
              row: row.rowIndex,
              col: col.colIndex,
              case: 'forcedEmpty',
            },
            deductions: [{ cell: p, type: 'forceEmpty' }],
            claims: buildD1Claims(
              rowGroup, colGroup, p, 'forcedEmpty',
              rowNeeds, rowCandidates, colNeeds, colCandidates
            ),
          });
        }
      }
    }

    return applications;
  },
};

