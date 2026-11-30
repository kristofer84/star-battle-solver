import { describe, expect, it } from 'vitest';
import { G20Schema } from '../src/logic/schemas/schemas/G20_partialUndercount';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** One region per column, so a band's region contributions are easy to see. */
function columnRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => col),
  );
}

const DEF: PuzzleDef = { size: 6, starsPerUnit: 1, regions: columnRegions(6) };

describe('G20_partialUndercount', () => {
  it('stars the only candidate of a region that has to fill a saturated band (the deleted technique’s case)', async () => {
    const state = createEmptyPuzzleState(DEF);

    // Row 1 keeps only (0,5) free, and column 5 (= region F) keeps only (0,5)
    // free, so the row is filled by a contribution region F cannot avoid.
    for (const col of [0, 1, 2, 3, 4]) state.cells[0][col] = 'cross';
    for (const row of [1, 2, 3, 4, 5]) state.cells[row][5] = 'cross';

    const apps = await G20Schema.apply(ctxOf(state));
    expect(apps.length).toBeGreaterThan(0);

    const app = apps[0];
    expect(app.schemaId).toBe('G20_partialUndercount');
    expect(app.params).toMatchObject({ bandKind: 'row', bandIndices: [0], bandStars: 1 });
    expect(app.params.tightRegions).toEqual([5]);
    expect(app.params.forcedStars).toEqual([5]);
    // The set fact comes beside the mark: exactly that candidate is a star.
    expect(app.deductions).toEqual([
      { kind: 'exclusive-set', cells: [5], starsRequired: 1 },
      { cell: 5, type: 'forceStar' },
    ]);

    expect(renderExplanation(app.explanation, ctxOf(state))).toEqual([
      'row 1 together must contain 1 star.',
      'region F has no candidate outside the band, so all 1 of its stars fall there.',
      'Those contributions already fill the band, and region F has exactly as many candidates inside it as stars to place there, so R1C6 must be a star.',
    ]);

    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.rows).toEqual([0]);
    expect(narrative.baseHighlights?.regions).toContain(5);
  });

  it('does not fire on an empty board', async () => {
    expect(await G20Schema.apply(ctxOf(createEmptyPuzzleState(DEF)))).toEqual([]);
    expect(await G20Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('does not fire while a region can place its stars outside the band', async () => {
    // Row 1 has one star to place and region F has five candidates, four of them
    // outside the row, so the row is not saturated by anything mandatory.
    const state = createEmptyPuzzleState(DEF);
    const apps = await G20Schema.apply(ctxOf(state));
    expect(apps.filter((entry) => entry.params.bandKind === 'row' && entry.params.bandIndices.length === 1)).toEqual([]);
  });

  it('declines a band whose sum is only saturated by a region with no candidate', async () => {
    // Region D (= column 3) has no empty cell left, so its "minimum" would be an
    // artefact of the emptiness rather than a contribution.
    const state = createEmptyPuzzleState(DEF);
    for (const col of [0, 1, 2, 4]) state.cells[0][col] = 'cross';
    for (let row = 0; row < 6; row += 1) state.cells[row][3] = 'cross';

    const apps = await G20Schema.apply(ctxOf(state));
    expect(apps.filter((entry) => entry.params.bandIndices.includes(0) && entry.params.bandKind === 'row')).toEqual([]);
  });

  it('only stars cells that are still empty', async () => {
    const state = createEmptyPuzzleState(DEF);
    for (const col of [0, 1, 2, 3, 4]) state.cells[0][col] = 'cross';
    for (const row of [1, 2, 3, 4, 5]) state.cells[row][5] = 'cross';

    for (const app of await G20Schema.apply(ctxOf(state))) {
      expect(app.params.forcedStars.length).toBeGreaterThan(0);
      for (const cellId of app.params.forcedStars as number[]) {
        expect(state.cells[Math.floor(cellId / 6)][cellId % 6]).toBe('empty');
      }
    }
  });

  it('is registered at tier 2, after G19', () => {
    initSchemas();
    const schema = getSchema('G20_partialUndercount');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(20);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G20_partialUndercount')).toBeGreaterThan(ids.indexOf('G19_regionCandidates'));
    expect(ids.indexOf('G20_partialUndercount')).toBeLessThan(ids.indexOf('G14_compositeShapes'));
  });
});
