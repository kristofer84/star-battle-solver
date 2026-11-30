import { describe, expect, it } from 'vitest';
import { G23Schema } from '../src/logic/schemas/schemas/G23_theM';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { findMShapes } from '../src/logic/helpers';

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

/**
 * Region 2 is the M the old unit test used: peaks at (2,2) and (2,4), valley at
 * (3,3), with (3,2) and (3,4) closing the shape.
 */
function mMap(): number[][] {
  const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
  map[2][2] = 2;
  map[3][3] = 2;
  map[2][4] = 2;
  map[3][2] = 2;
  map[3][4] = 2;
  return map;
}

function marks(app: SchemaApplication): { stars: number[]; crosses: number[] } {
  const stars: number[] = [];
  const crosses: number[] = [];
  for (const deduction of app.deductions) {
    if ('kind' in deduction) continue;
    if (deduction.type === 'forceStar') stars.push(deduction.cell);
    else crosses.push(deduction.cell);
  }
  return { stars: stars.sort((a, b) => a - b), crosses: crosses.sort((a, b) => a - b) };
}

describe('G23_theM', () => {
  it('crosses the valley, which a star there would fill on its own', async () => {
    const state = makeState(mMap());
    state.cells[3][2] = 'cross';

    const apps = await G23Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.regionId).toBe(2);
    expect(app.params.need).toBe(2);
    expect(app.params.viable).toEqual([22, 24, 33, 34]);
    expect(marks(app)).toEqual({ stars: [], crosses: [33] });

    expect(app.claims?.map((claim) => claim.reason.kind)).toEqual(['wouldStarve']);
    expect(buildSchemaNarrative(app, state).baseExplanation).toBe(
      'A star at R4C4 would leave region C with 0 cells for the 1 star it still needs, so R4C4 must be a cross.',
    );
  });

  it('stars both peaks when they are all the region has left', async () => {
    const state = makeState(mMap());
    for (const [row, col] of [[3, 2], [3, 3], [3, 4]]) state.cells[row][col] = 'cross';

    const apps = await G23Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.need).toBe(2);
    expect(app.params.viable).toEqual([22, 24]);
    expect(marks(app)).toEqual({ stars: [22, 24], crosses: [] });

    expect(app.claims?.map((claim) => claim.reason.kind)).toEqual(['unitQuota', 'unitQuota']);
    expect(buildSchemaNarrative(app, state).baseExplanation).toBe(
      'region C still needs 2 stars and has only 2 cells left, so R3C3 and R3C5 must both be stars. '
      + 'region C still needs 2 stars and has only 2 cells left, so R3C3 and R3C5 must both be stars.',
    );
  });

  it('says nothing when the forced cell is already crossed', async () => {
    const state = makeState(mMap());
    state.cells[3][2] = 'cross';
    state.cells[3][3] = 'cross';

    expect(await G23Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing when the region is not M-shaped', async () => {
    const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
    for (const [row, col] of [[3, 3], [3, 4], [3, 5], [4, 3], [5, 3]]) map[row][col] = 2;

    const state = makeState(map);
    expect(findMShapes(state)).toEqual([]);
    expect(await G23Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire off the 10×10 two-star board', async () => {
    const regions = Array.from({ length: 6 }, (_, row) => new Array<number>(6).fill(row));
    const state = createEmptyPuzzleState({ size: 6, starsPerUnit: 2, regions });
    expect(await G23Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 3, right after G22', () => {
    initSchemas();
    const schema = getSchema('G23_theM');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(3);
    expect(schema!.priority).toBe(23);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G23_theM')).toBeGreaterThan(ids.indexOf('G22_kissingLs'));
  });
});
