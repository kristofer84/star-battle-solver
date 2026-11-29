import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../../src/types/puzzle';
import { findLShapes } from '../../src/logic/helpers';
import { findSimpleShapesHint } from '../../src/logic/techniques/simpleShapes';
import { expectQuotaRespected } from '../helpers/techniqueAssertions';

/**
 * Guard: region 7 of the example board is the four-cell L
 *   {(4,5) corner, (4,6) horizontal arm, (5,5) and (6,5) vertical arm}
 * and the solver must star (6,5), never the cells that sit next to the corner.
 * The corner (4,5) is adjacent to (5,5), so those two cannot both hold stars;
 * with one star per arm, (4,6) and (6,5) are forced.
 * Bug history: three throwaway scripts (debugLShapeLogic, debugRegion7LShape
 * and findLShapeStars, all removed in the test-cleanup pass) explored why the
 * L-shape stars in region 7 were "missed" by simple-shapes.
 */

const EXAMPLE_REGIONS = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

describe('region 7 L-shape of the example board', () => {
  it('is detected as an L with corner (4,5) and one horizontal arm cell', () => {
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
    const lShapes = findLShapes(state);
    const region7 = lShapes.find((shape) => shape.regionId === 7);

    expect(region7).toBeDefined();
    if (!region7) return;
    expect(region7.corner).toEqual({ row: 4, col: 5 });
    expect(region7.arms.horizontal).toEqual([{ row: 4, col: 6 }]);
    expect(region7.arms.vertical).toEqual([{ row: 5, col: 5 }, { row: 6, col: 5 }]);
  });

  it('stars the far vertical cell (6,5) and not the corner pair', () => {
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
    const hint = findSimpleShapesHint(state);

    expect(hint).not.toBeNull();
    if (!hint) return;
    expect(hint.kind).toBe('place-star');
    expectQuotaRespected(state, hint);

    const cells = hint.resultCells.map((cell) => `${cell.row},${cell.col}`);
    // (6,5) is forced once (4,5) and (5,5) are seen as an adjacent pair.
    expect(cells).toContain('6,5');
    expect(cells).not.toContain('5,5');
    expect(cells).not.toContain('4,5');
  });
});
