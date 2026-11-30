import { describe, expect, it } from 'vitest';
import { G4Schema } from '../src/logic/schemas/schemas/G4_adjacentUnits';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state) });

function appForUnit(
  apps: SchemaApplication[],
  unitKind: string,
  areaId: number,
): SchemaApplication | undefined {
  return apps.find((app) => app.params.unitKind === unitKind && app.params.areaId === areaId);
}

describe('G4_adjacentUnits', () => {
  it('crosses the cells above and below a contiguous run of 2x empties', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    // Row 4 has one star and exactly two contiguous empties left, so it needs
    // one more: which of the two takes it, the cells above and below are dead.
    state.cells[4][0] = 'star';
    for (const col of [1, 2, 3, 4, 7, 8, 9]) state.cells[4][col] = 'cross';

    const apps = await G4Schema.apply(ctxOf(state));

    expect(apps).toHaveLength(1);
    const app = apps[0];
    expect(app.schemaId).toBe('G4_adjacentUnits');
    expect(app.params.case).toBe('neighbourCrosses');
    expect(app.params.unitKind).toBe('row');
    expect(app.params.areaId).toBe(4);
    expect(app.params.remainingStars).toBe(1);
    expect(app.params.runCells).toEqual([45, 46]);

    // The run holds exactly the unit's remaining stars, and its neighbours are out.
    expect(app.deductions[0]).toEqual({
      kind: 'exclusive-set',
      cells: [45, 46],
      starsRequired: 1,
    });
    expect(app.deductions.slice(1)).toEqual([35, 55, 36, 56].map((cell) => ({
      cell,
      type: 'forceEmpty',
    })));

    // The unit, its need, the run and the four cells it rules out: the same
    // facts as the step sentence, read off the claim.
    expect(app.claims).toHaveLength(4);
    for (const claim of app.claims!) {
      expect(claim.value).toBe('cross');
      expect(claim.reason).toMatchObject({
        kind: 'runCells',
        unit: { kind: 'row', index: 4 },
        need: 1,
        run: [45, 46],
        cells: [35, 55, 36, 56],
      });
    }
    expect(renderClaims(app.claims!, ctxOf(state).state)).toEqual(
      'row 5 still needs 1 star and its 2 empty cells form one contiguous run, R5C6 to R5C7. Whichever 1 of them holds the star, every cell above and below the run touches one of them, so R4C6, R6C6, R4C7 and R6C7 must all be crosses.',
    );

    const narrative = buildSchemaNarrative(app, state);
    expect(narrative.baseHighlights?.rows).toContain(4);
    // The run is highlighted as a whole, and so are the cells the claim crosses
    // out: the sentence names both, so the panel shows both.
    const highlighted = (narrative.baseHighlights?.cells ?? [])
      .map((cell) => `${cell.row},${cell.col}`)
      .sort();
    expect(highlighted).toEqual(['3,5', '3,6', '4,5', '4,6', '5,5', '5,6']);
  });

  it('crosses the cells left and right of a contiguous run in a column', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    // Column 6 has one star and two contiguous empties left, so it needs one more.
    state.cells[0][6] = 'star';
    for (const row of [1, 2, 3, 4, 7, 8, 9]) state.cells[row][6] = 'cross';

    const apps = await G4Schema.apply(ctxOf(state));
    const app = appForUnit(apps, 'column', 6);

    expect(app).toBeDefined();
    expect(app!.params.case).toBe('neighbourCrosses');
    expect(app!.params.runCells).toEqual([56, 66]);
    expect(app!.deductions.slice(1)).toEqual([55, 57, 65, 67].map((cell) => ({
      cell,
      type: 'forceEmpty',
    })));

    expect(renderClaims(app!.claims!, ctxOf(state).state)).toEqual(
      'column 7 still needs 1 star and its 2 empty cells form one contiguous run, R6C7 to R7C7. Whichever 1 of them holds the star, every cell to the left and right of the run touches one of them, so R6C6, R6C8, R7C6 and R7C8 must all be crosses.',
    );
  });

  it('stars the only empty cell of a unit that needs exactly one more star', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    state.cells[4][0] = 'star';
    for (const col of [1, 2, 3, 4, 5, 6, 8, 9]) state.cells[4][col] = 'cross';

    const apps = await G4Schema.apply(ctxOf(state));
    const app = appForUnit(apps, 'row', 4);

    expect(app).toBeDefined();
    expect(app!.params.case).toBe('allStars');
    expect(app!.params.runCells).toEqual([47]);
    expect(app!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [47], starsRequired: 1 },
      { cell: 47, type: 'forceStar' },
    ]);
    expect(app!.claims).toHaveLength(1);
    expect(app!.claims![0].reason).toMatchObject({
      kind: 'unitQuota',
      unit: { kind: 'row', index: 4 },
      need: 1,
      cells: [47],
    });
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toEqual(
      'row 5 still needs 1 star and has only R5C8 left, so R5C8 must be a star.',
    );
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    const apps = await G4Schema.apply(ctxOf(state));
    expect(apps).toEqual([]);
  });

  it('does not cross around a run of 2x - 1 empties, which the ported rule does not cover', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    // Row 4 needs two stars and has three contiguous empties: the one placement
    // is the two ends, so the middle is a cross, not a star. The old technique
    // never claimed this either (its feasibility guard rejects touching
    // candidates); the alternating 2x - 1 rule is reported as not ported.
    for (let col = 0; col < def.size; col += 1) {
      if (col !== 4 && col !== 5 && col !== 6) state.cells[4][col] = 'cross';
    }

    const apps = await G4Schema.apply(ctxOf(state));
    expect(appForUnit(apps, 'row', 4)).toBeUndefined();
  });

  it('does not fire when the empties of a unit are not contiguous', async () => {
    const def = createEmptyPuzzleDef();
    const state = createEmptyPuzzleState(def);

    // Row 4 needs one star and has two empties, but they are two cells apart, so
    // nothing about the cells around them follows.
    state.cells[4][0] = 'star';
    for (const col of [1, 2, 3, 4, 6, 7, 9]) state.cells[4][col] = 'cross';

    const apps = await G4Schema.apply(ctxOf(state));
    expect(appForUnit(apps, 'row', 4)).toBeUndefined();
  });

  it('is registered at tier 2 and priority 6, after G3', () => {
    initSchemas();
    const schema = getSchema('G4_adjacentUnits');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(6);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G4_adjacentUnits')).toBeGreaterThan(ids.indexOf('G3_lockedLine'));
  });
});
