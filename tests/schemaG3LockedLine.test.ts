import { describe, expect, it } from 'vitest';
import { G3Schema } from '../src/logic/schemas/schemas/G3_lockedLine';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { TEST_REGIONS } from './testBoard';

const testDef: PuzzleDef = { size: 10, starsPerUnit: 2, regions: TEST_REGIONS };

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state) });

function appForRegion(apps: SchemaApplication[], regionId: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.regionId === regionId);
}

// The two firing states below are the cases of the deleted
// tests/lockedLine.test.ts, now read off the schema instead of the technique.
describe('G3_lockedLine', () => {
  it('crosses the rest of a row that has to hold a region\'s remaining stars', async () => {
    const state = createEmptyPuzzleState(testDef);

    // Region 6 is rows 8-9 of columns 0-2, with its row-9 cells crossed out, so
    // its two stars have to sit in row 8.
    state.cells[9][0] = 'cross';
    state.cells[9][1] = 'cross';
    state.cells[9][2] = 'cross';

    const apps = await G3Schema.apply(ctxOf(state));
    const app = appForRegion(apps, 6);

    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G3_lockedLine');
    expect(app!.params.case).toBe('regionInRow');
    expect(app!.params.lineKind).toBe('row');
    expect(app!.params.lineIndex).toBe(8);
    expect(app!.params.remainingStars).toBe(2);

    // The shared cells take the stars: region 6's candidates are its row-8 cells.
    expect(app!.deductions[0]).toEqual({
      kind: 'area',
      areaType: 'region',
      areaId: 6,
      candidates: [82, 83, 84],
      starsRequired: 2,
    });
    // The rest of the containing unit cannot.
    expect(app!.deductions.slice(1)).toEqual([80, 81, 85, 86, 87, 88, 89].map((cell) => ({
      cell,
      type: 'forceEmpty',
    })));

    // The claim states the region's need and every cell it crosses out, in the
    // board's own labels.
    expect(app!.claims).toHaveLength(7);
    for (const claim of app!.claims!) {
      expect(claim.value).toBe('cross');
      expect(claim.reason).toMatchObject({
        kind: 'lockedLine',
        region: 6,
        line: { kind: 'row', index: 8 },
        need: 2,
        outside: [80, 81, 85, 86, 87, 88, 89],
      });
    }
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toBe(
      'region G must place all 2 of its remaining stars inside row 9, so every other cell in row 9 cannot hold one: R9C1, R9C2, R9C6, R9C7, R9C8, R9C9 and R9C10 must all be crosses.',
    );

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.rows).toContain(8);
    expect(narrative.baseHighlights?.regions).toContain(6);
  });

  it('crosses the rest of a column that has to hold a region\'s remaining stars', async () => {
    // TEST_REGIONS puts region 8 entirely in column 7, so nothing has to be
    // marked first: the projection is visible on an empty board.
    const state = createEmptyPuzzleState(testDef);

    const apps = await G3Schema.apply(ctxOf(state));
    const app = appForRegion(apps, 8);

    expect(app).toBeDefined();
    expect(app!.params.case).toBe('regionInColumn');
    expect(app!.params.lineKind).toBe('column');
    expect(app!.params.lineIndex).toBe(7);
    expect(app!.params.remainingStars).toBe(2);
    expect(app!.deductions[0]).toEqual({
      kind: 'area',
      areaType: 'region',
      areaId: 8,
      candidates: [67, 77, 87, 97],
      starsRequired: 2,
    });
    expect(app!.deductions.slice(1)).toEqual([7, 17, 27, 37, 47, 57].map((cell) => ({
      cell,
      type: 'forceEmpty',
    })));

    expect(app!.claims).toHaveLength(6);
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toBe(
      'region I must place all 2 of its remaining stars inside column 8, so every other cell in column 8 cannot hold one: R1C8, R2C8, R3C8, R4C8, R5C8 and R6C8 must all be crosses.',
    );
  });

  it('does not fire when the region spreads over several rows and columns', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    const apps = await G3Schema.apply(ctxOf(state));
    expect(apps).toEqual([]);
  });

  it('does not reason about a region whose last star has nowhere to go', async () => {
    const state = createEmptyPuzzleState(testDef);
    state.cells[9][0] = 'cross';
    state.cells[9][1] = 'cross';
    state.cells[9][2] = 'cross';

    // Region 6 holds one star at (8,2) and needs one more, but row 8 is already
    // full, so the region has no candidate left. The old technique still marked
    // the rest of row 8 here, which is true for the row's own quota (G2 states
    // it) but is not a statement about the projection: the board is broken.
    state.cells[8][2] = 'star';
    state.cells[8][5] = 'star';

    const apps = await G3Schema.apply(ctxOf(state));
    expect(appForRegion(apps, 6)).toBeUndefined();
  });

  it('is registered at tier 2 and priority 5, after the counting schemas', () => {
    initSchemas();
    const schema = getSchema('G3_lockedLine');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(5);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G3_lockedLine')).toBeGreaterThan(ids.indexOf('G2_unitExactFill'));
    expect(ids.indexOf('G3_lockedLine')).toBeLessThan(ids.indexOf('G4_adjacentUnits'));
  });
});
