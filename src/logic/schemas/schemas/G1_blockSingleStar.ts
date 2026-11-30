/**
 * G1 – Block Single Star
 *
 * A 2×2 window can never hold more than one star (stars are never adjacent,
 * diagonals included). Two ways that fact forces marks:
 *
 *   a) the window already holds one star  → every other empty cell in it is a
 *      cross (block `maxStars: 1` applied to a known star);
 *   b) the window must hold at least one star (it lies inside a single region
 *      whose every valid placement uses a cell of the window) and three of its
 *      four cells are already crosses → the last empty cell is a star.
 *
 * Case (b) reads its "must hold a star" evidence from the shared region
 * placement cache (`subsetContainsStar`), the same helper the old
 * `techniques/twoByTwo.ts` used. The cache works on `PuzzleState`, so this
 * schema reconstructs one from the board state it is handed; there is no second
 * enumeration here.
 *
 * Tier 1, priority 3: the cheapest counting rule after E1/E2.
 */

import type { Schema, SchemaContext, SchemaApplication, ExplanationInstance } from '../types';
import type { BoardState, CellId } from '../model/types';
import { CellState, cellIdToCoord, fromSchemaCellState } from '../model/types';
import type { CellClaim } from '../explanation/claims';
import { cellLabel, regionListLabel } from '../explanation/labels';
import type { PuzzleState, CellState as SolverCellState } from '../../../types/puzzle';
import { subsetContainsStar } from '../../regionCandidatesCache';

/**
 * Rebuild the technique-facing `PuzzleState` for helpers that predate the schema
 * board model (currently `regionCandidatesCache`). Regions and cells are copied
 * verbatim, so a placement enumeration sees exactly the board the schema sees.
 */
function toPuzzleState(state: BoardState): PuzzleState {
  const { size } = state;
  const regions: number[][] = [];
  for (let row = 0; row < size; row += 1) {
    regions.push(new Array<number>(size).fill(0));
  }
  for (const region of state.regions) {
    for (const cellId of region.cells) {
      regions[Math.floor(cellId / size)][cellId % size] = region.id;
    }
  }

  const cells: SolverCellState[][] = [];
  for (let row = 0; row < size; row += 1) {
    const rowCells: SolverCellState[] = [];
    for (let col = 0; col < size; col += 1) {
      rowCells.push(fromSchemaCellState(state.cellStates[row * size + col]));
    }
    cells.push(rowCells);
  }

  return {
    def: { size, starsPerUnit: state.starsPerLine, regions },
    cells,
  };
}

/** `R1C1 to R2C2`: the window's corners, in board coordinates. */
function windowLabel(blockCells: CellId[], size: number): string {
  return `${cellLabel(blockCells[0], size)} to ${cellLabel(blockCells[blockCells.length - 1], size)}`;
}

function buildForcedEmptyExplanation(blockCells: CellId[], forcedEmpty: CellId[]): ExplanationInstance {
  return {
    schemaId: 'G1_blockSingleStar',
    steps: [
      {
        kind: 'identifyCandidateBlocks',
        entities: {
          block: { kind: 'block2x2', cells: blockCells, topLeft: blockCells[0] },
          forcedEmpty,
        },
      },
    ],
  };
}

function buildForcedStarExplanation(
  blockCells: CellId[],
  regionId: number,
  starCell: CellId,
): ExplanationInstance {
  return {
    schemaId: 'G1_blockSingleStar',
    steps: [
      {
        kind: 'applyPigeonhole',
        entities: {
          block: { kind: 'block2x2', cells: blockCells, topLeft: blockCells[0] },
          region: { kind: 'region', regionId },
          cell: starCell,
        },
      },
    ],
  };
}

export const G1Schema: Schema = {
  id: 'G1_blockSingleStar',
  kind: 'core',
  priority: 3,
  tier: 1,
  async apply(ctx: SchemaContext): Promise<SchemaApplication[]> {
    const { state } = ctx;
    const applications: SchemaApplication[] = [];
    const { size } = state;

    // Cell → region, so "is this window inside one region" is O(4) per block.
    const regionOfCell = new Map<CellId, number>();
    for (const region of state.regions) {
      for (const cellId of region.cells) {
        regionOfCell.set(cellId, region.id);
      }
    }

    // Reconstructed lazily: only case (b) needs the region placement cache.
    let fallbackState: PuzzleState | null = null;

    for (const block of state.blocks2x2) {
      const blockCells = block.cells;
      let starCell: CellId | null = null;
      let starCount = 0;
      const empties: CellId[] = [];

      for (const cellId of blockCells) {
        const cellState = state.cellStates[cellId];
        if (cellState === CellState.Star) {
          starCount += 1;
          starCell = cellId;
        } else if (cellState === CellState.Unknown) {
          empties.push(cellId);
        }
      }

      // Case (a): at most one star per 2×2, and this one already has its star.
      if (starCount === 1) {
        if (empties.length === 0) continue;
        // The window's one-star capacity is a pattern fact, not a unit quota, so
        // it is stated as one: the window already holds a star, and that rules
        // out every other cell of it. One claim per cross, all pointing at the
        // same proved set.
        const claims: CellClaim[] = empties.map((cellId) => ({
          cell: cellId,
          value: 'cross',
          reason: {
            kind: 'pattern',
            source: { kind: 'catalogue', label: `The 2×2 window ${windowLabel(blockCells, size)}, which already holds its one star,` },
            proved: empties,
          },
        }));
        applications.push({
          schemaId: 'G1_blockSingleStar',
          claims,
          params: {
            case: 'forcedEmpty',
            topLeft: blockCells[0],
            starCell,
            forcedEmpty: empties,
          },
          deductions: empties.map((cellId) => ({ cell: cellId, type: 'forceEmpty' as const })),
          explanation: buildForcedEmptyExplanation(blockCells, empties),
        });
        continue;
      }

      if (starCount !== 0) continue;

      // Case (b): must-have-star plus at-most-one gives exactly-one; three
      // crossed cells then force the fourth.
      if (empties.length !== 1) continue;

      const regionId = regionOfCell.get(blockCells[0]);
      if (regionId === undefined) continue;
      const insideOneRegion = blockCells.every((cellId) => regionOfCell.get(cellId) === regionId);
      if (!insideOneRegion) continue;

      // The caller's puzzle state when it has one: the region cache is keyed by
      // `def`, so reusing the real def keeps its entries warm across hints.
      fallbackState = fallbackState ?? ctx.puzzleState ?? toPuzzleState(state);
      const source: PuzzleState = fallbackState;
      const blockCoords = blockCells.map((cellId) => cellIdToCoord(cellId, source.def.size));
      if (subsetContainsStar(source, regionId, blockCoords) !== true) continue;

      applications.push({
        schemaId: 'G1_blockSingleStar',
        // Pigeonhole: the window holds at most one star, it must hold one of
        // this region's stars, and three of its cells are already crosses. Read
        // as the case split it is - assuming the last cell is a cross leaves the
        // window unable to hold the star it must - there is one claim, and it is
        // the cell under test.
        claims: [
          {
            cell: empties[0],
            value: 'star',
            reason: {
              kind: 'exhaustedCase',
              assumption: { cell: empties[0], value: 'cross' },
              contradiction:
                `the 2×2 window ${windowLabel(blockCells, size)} has to hold one of ` +
                `${regionListLabel([regionId])}'s stars and its other three cells are already crosses.`,
            },
          },
        ],
        params: {
          case: 'forcedStar',
          topLeft: blockCells[0],
          regionId,
          forcedStar: empties[0],
        },
        deductions: [{ cell: empties[0], type: 'forceStar' as const }],
        explanation: buildForcedStarExplanation(blockCells, regionId, empties[0]),
      });
    }

    return applications;
  },
};
