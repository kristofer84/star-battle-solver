import { describe, expect, it } from 'vitest';
import { G17Schema } from '../src/logic/schemas/schemas/G17_adjacentExclusion';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/**
 * The board from `tests/adjacentExclusion.test.ts`, the user scenario the old
 * technique was written for: region H (= 7) can only place its two stars in
 * {7,0}, {8,0}, {8,2}, {9,0}, {9,1}, {9,2}, and every one of those six cells
 * touches (8,1).
 */
const USER_REGIONS = [
  [0, 0, 0, 0, 0, 0, 0, 0, 1, 1],
  [0, 2, 2, 2, 2, 2, 1, 1, 1, 1],
  [2, 2, 3, 4, 4, 4, 1, 1, 5, 5],
  [2, 2, 3, 4, 4, 4, 5, 5, 5, 5],
  [2, 6, 3, 3, 3, 4, 4, 4, 5, 5],
  [7, 6, 3, 3, 3, 3, 3, 4, 5, 9],
  [7, 6, 6, 6, 3, 4, 4, 4, 5, 9],
  [7, 6, 6, 6, 3, 3, 3, 4, 8, 9],
  [7, 6, 7, 6, 8, 8, 8, 8, 8, 9],
  [7, 7, 7, 8, 8, 9, 9, 9, 9, 9],
];

/** Every cell crossed except the six region-H cells and (8,1). */
function userScenarioState(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: USER_REGIONS });
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) state.cells[row][col] = 'cross';
  }
  for (const [row, col] of [[7, 0], [8, 0], [8, 2], [9, 0], [9, 1], [9, 2], [8, 1]] as const) {
    state.cells[row][col] = 'empty';
  }
  return state;
}

/** One region for the whole board, every cell crossed apart from the named ones. */
function sparseState(empties: Array<[number, number]>): PuzzleState {
  const state = createEmptyPuzzleState(createEmptyPuzzleDef());
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) state.cells[row][col] = 'cross';
  }
  for (const [row, col] of empties) state.cells[row][col] = 'empty';
  return state;
}

describe('G17_adjacentExclusion', () => {
  it('crosses the cell whose region cannot place a star away from it (the deleted technique’s user scenario)', async () => {
    const state = userScenarioState();
    const apps = await G17Schema.apply(ctxOf(state));

    const app = apps.find((entry) => entry.params.cell === 81);
    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G17_adjacentExclusion');
    expect(app!.params).toMatchObject({
      row: 8,
      col: 1,
      unitKind: 'region',
      areaId: 7,
      remainingStars: 2,
      blockedCount: 6,
      outsideCount: 0,
    });
    expect(app!.deductions).toEqual([{ cell: 81, type: 'forceEmpty' }]);

    expect(renderExplanation(app!.explanation, ctxOf(state))).toEqual([
      'A star at R9C2 would rule out the 6 cells of Region H that touch it.',
      'Region H would then have no cell left for the 2 stars it still needs, so R9C2 must be a cross.',
    ]);

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.cells).toContainEqual({ row: 8, col: 1 });
    expect(narrative.baseHighlights?.regions).toEqual([7]);
  });

  it('crosses a cell whose row cannot place its stars away from it', async () => {
    // Row 4 (= index 3) keeps three empty cells for two stars, so the row itself
    // is fine: (3,3) and (3,5) pack. But all three touch (2,4), which row 4 does
    // not contain, so a star at (2,4) would leave the row a star short.
    const state = sparseState([
      [2, 4],
      [3, 3],
      [3, 4],
      [3, 5],
    ]);

    const apps = await G17Schema.apply(ctxOf(state));
    const app = apps.find((entry) => entry.params.cell === 24);
    expect(app).toBeDefined();
    expect(app!.params).toMatchObject({ unitKind: 'row', areaId: 3, blockedCount: 3, outsideCount: 0 });
    expect(renderExplanation(app!.explanation, ctxOf(state))).toEqual([
      'A star at R3C5 would rule out the 3 cells of Row 4 that touch it.',
      'Row 4 would then have no cell left for the 2 stars it still needs, so R3C5 must be a cross.',
    ]);
  });

  it('does not test the units the cell belongs to', async () => {
    // Row 6 (= index 5) keeps three cells for two stars and (5,4) is one of them,
    // so the hypothesis hands the row a star of its own: the arithmetic differs by
    // one and G8_pressuredExclusion owns that reading.
    const state = sparseState([
      [5, 3],
      [5, 4],
      [5, 5],
    ]);
    expect(await G17Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire on an empty board', async () => {
    expect(await G17Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('does not fire while every unit can place its stars away from the cell', async () => {
    // Row 4 keeps all ten cells for two stars and (2,4) sits above it: seven of
    // the row's cells are outside its shadow, which is more than it needs.
    const state = sparseState([
      [2, 4],
      ...([0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map((col): [number, number] => [3, col]),
    ]);
    const apps = await G17Schema.apply(ctxOf(state));
    expect(apps.find((entry) => entry.params.cell === 24)).toBeUndefined();
  });

  it('only crosses cells that are still empty', async () => {
    const state = userScenarioState();
    const apps = await G17Schema.apply(ctxOf(state));

    // (8,1) is the mark the old technique reported; on this board, where every
    // other region was crossed away, the rule also reaches the cells of region H
    // itself through rows 8 and 9. Both readings are marks on empty cells.
    expect(apps.map((entry) => entry.params.cell)).toContain(81);
    for (const app of apps) {
      const [deduction] = app.deductions;
      if ('kind' in deduction) throw new Error('G17 emits cell deductions only');
      expect(deduction.type).toBe('forceEmpty');
      expect(state.cells[Math.floor(deduction.cell / 10)][deduction.cell % 10]).toBe('empty');
    }
  });

  it('is registered at tier 2, after G12', () => {
    initSchemas();
    const schema = getSchema('G17_adjacentExclusion');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(17);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G17_adjacentExclusion')).toBeGreaterThan(ids.indexOf('G12_squareCounting'));
    expect(ids.indexOf('G17_adjacentExclusion')).toBeLessThan(ids.indexOf('G14_compositeShapes'));
  });
});
