import { describe, expect, it } from 'vitest';
import { G22Schema } from '../src/logic/schemas/schemas/G22_kissingLs';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { findLShapes } from '../src/logic/helpers';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

function makeState(regionMap: number[][]): PuzzleState {
  const def = createEmptyPuzzleDef();
  for (let row = 0; row < def.size; row += 1) {
    for (let col = 0; col < def.size; col += 1) {
      def.regions[row][col] = regionMap[row][col];
    }
  }
  return createEmptyPuzzleState(def);
}

/** Every cell region 1, then the two Ls the old unit test used. */
function kissingLsMap(): number[][] {
  const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
  // Region 2: corner (3,3), arm right to (3,5), arm down to (5,3).
  map[3][3] = 2;
  map[3][4] = 2;
  map[3][5] = 2;
  map[4][3] = 2;
  map[5][3] = 2;
  // Region 3: corner (4,4), arm right to (4,6), arm down to (6,4).
  map[4][4] = 3;
  map[4][5] = 3;
  map[4][6] = 3;
  map[5][4] = 3;
  map[6][4] = 3;
  return map;
}

function crossesOf(app: SchemaApplication): number[] {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .filter((deduction) => deduction.type === 'forceEmpty')
    .map((deduction) => deduction.cell)
    .sort((left, right) => left - right);
}

describe('G22_kissingLs', () => {
  it('crosses the shared corner of the second L, and nothing else', async () => {
    const state = makeState(kissingLsMap());
    const apps = await G22Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.regions).toEqual([2, 3]);
    expect(app.params.remainingA).toBe(2);
    expect(app.params.remainingB).toBe(2);

    // (4,4) is the only cell whose star leaves the other L no cell at all for
    // two stars: the five cells of region 2 all sit in its 3×3 neighbourhood. No cell of region 2 is
    // that expensive for region 3, so the conclusion is one-sided.
    expect(crossesOf(app)).toEqual([44]);
    expect(app.params.forcedCrosses).toEqual([44]);

    // The premise is stated as an area fact: region 2's two stars live in its
    // five viable cells.
    expect(app.deductions[0]).toEqual({
      kind: 'area',
      areaType: 'region',
      areaId: 2,
      candidates: [33, 34, 35, 43, 53],
      starsRequired: 2,
    });

    // Both L regions and the forced cell are highlighted: the old unit test
    // asserted exactly this pair of regions.
    const narrative = buildSchemaNarrative(app, state);
    expect([...new Set(narrative.baseHighlights?.regions ?? [])].sort()).toEqual([2, 3]);
    expect(narrative.baseHighlights?.cells).toContainEqual({ row: 4, col: 4 });

    expect(renderExplanation(app.explanation, ctxOf(state))).toEqual([
      'Region C is an L-shape that touches region D and still needs 2 stars, but a star at R5C5 would leave it no cell to place them in, so R5C5 must be a cross.',
    ]);
  });

  it('reads the L shapes from the shared finder, not a second detector', () => {
    const state = makeState(kissingLsMap());
    const shapes = findLShapes(state);
    expect(shapes.map((shape) => shape.regionId).sort()).toEqual([2, 3]);
  });

  it('says nothing when only one L exists', async () => {
    const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
    map[3][3] = 2;
    map[3][4] = 2;
    map[3][5] = 2;
    map[4][3] = 2;
    map[5][3] = 2;

    expect(await G22Schema.apply(ctxOf(makeState(map)))).toEqual([]);
  });

  it('says nothing when the two Ls do not touch', async () => {
    const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
    for (const [row, col] of [[1, 1], [1, 2], [1, 3], [2, 1], [3, 1]]) map[row][col] = 2;
    for (const [row, col] of [[7, 7], [7, 8], [7, 9], [8, 7], [9, 7]]) map[row][col] = 3;

    expect(await G22Schema.apply(ctxOf(makeState(map)))).toEqual([]);
  });

  it('stops once both Ls have their stars', async () => {
    const state = makeState(kissingLsMap());
    // Region 2 is full; region 3 still needs two but has nothing to measure
    // against, so the pair is out of scope rather than a source of crosses.
    state.cells[3][3] = 'star';
    state.cells[5][3] = 'star';
    const apps = await G22Schema.apply(ctxOf(state));
    for (const app of apps) expect(crossesOf(app)).not.toContain(33);
  });

  it('does not fire off the 10×10 two-star board', async () => {
    const regions = Array.from({ length: 6 }, (_, row) => new Array<number>(6).fill(row));
    const state = createEmptyPuzzleState({ size: 6, starsPerUnit: 2, regions });
    expect(await G22Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 3, after the projection schemas', () => {
    initSchemas();
    const schema = getSchema('G22_kissingLs');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(3);
    expect(schema!.priority).toBe(22);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G22_kissingLs')).toBeGreaterThan(ids.indexOf('G16_byAThread'));
  });
});
