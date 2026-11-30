import { describe, expect, it } from 'vitest';
import { G24Schema } from '../src/logic/schemas/schemas/G24_pressuredTs';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { findTShapes } from '../src/logic/helpers';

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

/** Region 2 is the T the old unit test used: crossbar row 2 cols 3-5, stem col 4. */
function tMap(stemRows: number[] = [3, 4]): number[][] {
  const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
  for (const col of [3, 4, 5]) map[2][col] = 2;
  for (const row of stemRows) map[row][4] = 2;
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

describe('G24_pressuredTs', () => {
  it('crosses the stem cell that would block the rest of the T', async () => {
    const state = makeState(tMap());
    state.cells[2][3] = 'cross';

    const apps = await G24Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.regionId).toBe(2);
    expect(app.params.need).toBe(2);
    expect(app.params.viable).toEqual([24, 25, 34, 44]);
    expect(app.params.crossbar).toEqual([23, 24, 25]);
    expect(app.params.stem).toEqual([34, 44]);
    expect(marks(app)).toEqual({ stars: [], crosses: [34] });

    expect(app.claims?.map((claim) => claim.reason.kind)).toEqual(['wouldStarve']);
    expect(buildSchemaNarrative(app, state).baseExplanation).toBe(
      'A star at R4C5 would leave region C with 0 cells for the 1 star it still needs, so R4C5 must be a cross.',
    );
  });

  it('stars the two non-adjacent cells when they are all the region has left', async () => {
    // The old body's "empties equal stars needed" case: (2,5) and (4,4) are two
    // rows apart, so they can hold the region's two stars.
    const state = makeState(tMap());
    for (const [row, col] of [[2, 3], [2, 4], [3, 4]]) state.cells[row][col] = 'cross';

    const apps = await G24Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.viable).toEqual([25, 44]);
    expect(marks(app)).toEqual({ stars: [25, 44], crosses: [] });

    expect(app.claims?.map((claim) => claim.reason.kind)).toEqual(['unitQuota', 'unitQuota']);
    expect(buildSchemaNarrative(app, state).baseExplanation).toBe(
      'region C still needs 2 stars and has only 2 cells left, so R3C6 and R5C5 must both be stars. '
      + 'region C still needs 2 stars and has only 2 cells left, so R3C6 and R5C5 must both be stars.',
    );
  });

  it('uses a full row of the crossbar as pressure', async () => {
    // The old "row quota" case: row 2 is full, so the crossbar drops out and the
    // stem's two surviving cells are the region's only placements.
    const state = makeState(tMap([3, 4, 5]));
    state.cells[2][0] = 'star';
    state.cells[2][9] = 'star';
    state.cells[4][4] = 'cross';
    // The two stars make rows 2 full and put the T's crossbar out of reach; the
    // remaining viable cells are (3,4) and (5,4).
    state.cells[0][0] = 'cross';
    state.cells[0][1] = 'cross';

    const apps = await G24Schema.apply(ctxOf(state));
    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.params.viable).toEqual([34, 54]);
    expect(marks(app)).toEqual({ stars: [34, 54], crosses: [] });
  });

  it('says nothing when the forced cell is already crossed', async () => {
    const state = makeState(tMap());
    state.cells[2][3] = 'cross';
    state.cells[3][4] = 'cross';

    expect(await G24Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing when the region is not T-shaped', async () => {
    const map = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
    for (const [row, col] of [[2, 2], [2, 3], [3, 2], [3, 3]]) map[row][col] = 2;

    const state = makeState(map);
    expect(findTShapes(state)).toEqual([]);
    expect(await G24Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing when the region already has both stars', async () => {
    const state = makeState(tMap());
    state.cells[2][3] = 'star';
    state.cells[4][4] = 'star';

    expect(await G24Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire off the 10×10 two-star board', async () => {
    const regions = Array.from({ length: 6 }, (_, row) => new Array<number>(6).fill(row));
    const state = createEmptyPuzzleState({ size: 6, starsPerUnit: 2, regions });
    expect(await G24Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 3, right after G23', () => {
    initSchemas();
    const schema = getSchema('G24_pressuredTs');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(3);
    expect(schema!.priority).toBe(24);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G24_pressuredTs')).toBeGreaterThan(ids.indexOf('G23_theM'));
  });
});
