import { describe, expect, it } from 'vitest';
import { G5Schema } from '../src/logic/schemas/schemas/G5_undercount';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state) });

/** One region per column, so a row and a column always intersect in one cell. */
function columnRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, c) => c),
  );
}

const COLUMN_DEF: PuzzleDef = { size: 6, starsPerUnit: 1, regions: columnRegions(6) };

function appForUnit(
  apps: SchemaApplication[],
  unitKind: string,
  areaId: number,
): SchemaApplication | undefined {
  return apps.find((app) => app.params.unitKind === unitKind && app.params.areaId === areaId);
}

/**
 * The firing case of the deleted tests/undercounting.test.ts ("finds forced stars
 * when intersection is tight"), read off the schema: row 0 keeps one empty cell,
 * it is the only cell of region F too, so it is a star.
 */
describe('G5_undercount', () => {
  it('stars the only cell a row and a region can still share', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);

    // Row 0 keeps only (0,5) free; column 5 (= region F) keeps only (0,5) free.
    for (const col of [0, 1, 2, 3, 4]) state.cells[0][col] = 'cross';
    for (const row of [1, 2, 3, 4, 5]) state.cells[row][5] = 'cross';

    const apps = await G5Schema.apply(ctxOf(state));
    const app = appForUnit(apps, 'row', 0);

    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G5_undercount');
    expect(app!.params.regionIds).toEqual([5]);
    expect(app!.params.unitRemaining).toBe(1);
    expect(app!.params.regionsRemaining).toBe(1);
    expect(app!.params.unitOutsideCap).toBe(0);
    expect(app!.params.regionsOutsideCap).toBe(0);

    // The shared cell is a star, and the shared set is stated as all stars.
    expect(app!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [5], starsRequired: 1 },
      { cell: 5, type: 'forceStar' },
    ]);

    expect(app!.claims).toHaveLength(1);
    expect(app!.claims![0].reason).toMatchObject({
      kind: 'intersectionCap',
      unit: { kind: 'row', index: 0 },
      unitNeed: 1,
      regions: [5],
      regionsNeed: 1,
      unitOutsideCap: 0,
      regionsOutsideCap: 0,
      cells: [5],
    });
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toEqual(
      'row 1 still needs 1 star and region F needs 1 star more. At most 0 stars of the first fit outside the 1 cell they share, and at most 0 of the second, so every shared cell holds a star: R1C6 must be a star.',
    );

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.rows).toContain(0);
    expect(narrative.baseHighlights?.regions).toContain(5);

    // The same argument holds from the column side; it is a separate case (a
    // different unit), exactly as the old technique reported it.
    expect(apps).toHaveLength(2);
    expect(appForUnit(apps, 'column', 5)!.deductions).toEqual(app!.deductions);
  });

  it('stars the shared cells of a unit and a group of two regions', async () => {
    // Two stars per unit, one region per column. Columns 1 and 3 each keep a
    // single last star, both in row 0, and row 0 needs two: the pair is the only
    // way for the two regions to place their stars.
    const def: PuzzleDef = { size: 6, starsPerUnit: 2, regions: columnRegions(6) };
    const state = createEmptyPuzzleState(def);

    state.cells[3][0] = 'star';
    for (const row of [1, 2, 4, 5]) state.cells[row][0] = 'cross';
    state.cells[3][2] = 'star';
    for (const row of [1, 2, 4, 5]) state.cells[row][2] = 'cross';

    const apps = await G5Schema.apply(ctxOf(state));
    const unionApp = apps.find((candidate) => candidate.params.regionIds.length === 2 && candidate.params.unitKind === 'row');

    expect(unionApp).toBeDefined();
    expect(unionApp!.params.regionIds).toEqual([0, 2]);
    expect(unionApp!.params.areaId).toBe(0);
    expect(unionApp!.params.unitRemaining).toBe(2);
    expect(unionApp!.params.regionsRemaining).toBe(2);
    expect(unionApp!.params.unitOutsideCap).toBe(2);
    expect(unionApp!.params.regionsOutsideCap).toBe(0);
    expect(unionApp!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [0, 2], starsRequired: 2 },
      { cell: 0, type: 'forceStar' },
      { cell: 2, type: 'forceStar' },
    ]);

    expect(unionApp!.claims![0].reason).toMatchObject({
      kind: 'intersectionCap',
      unit: { kind: 'row', index: 0 },
      unitNeed: 2,
      regions: [0, 2],
      regionsNeed: 2,
      unitOutsideCap: 2,
      regionsOutsideCap: 0,
      cells: [0, 2],
    });
    expect(renderClaims(unionApp!.claims!, ctxOf(state).state)).toEqual(
      'row 1 still needs 2 stars and regions A and C together need 2 stars more. At most 2 stars of the first fit outside the 2 cells they share, and at most 0 of the second, so every shared cell holds a star: R1C1 and R1C3 must both be stars.',
    );
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);
    expect(await G5Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not star a shared set that is larger than the stars available', async () => {
    // Row 0 needs one star and region A needs one, but they share two cells and
    // both can still place their star elsewhere: nothing about those cells follows.
    const regions = [
      [0, 0, 1, 1, 1],
      [0, 0, 1, 1, 1],
      [2, 2, 2, 3, 3],
      [2, 2, 2, 3, 3],
      [4, 4, 4, 4, 4],
    ];
    const state = createEmptyPuzzleState({ size: 5, starsPerUnit: 1, regions });

    const apps = await G5Schema.apply(ctxOf(state));
    expect(appForUnit(apps, 'row', 0)).toBeUndefined();
  });

  it('only stars cells that are still empty, and never over quota', async () => {
    const size = 10;
    const starsPerUnit = 2;
    const regions = Array.from({ length: size }, (_, r) =>
      Array.from({ length: size }, (_, c) => Math.floor(r / 3) * 4 + Math.floor(c / 3)),
    );

    const states: PuzzleState[] = [];
    const marks: Array<[number, number]> = [
      [0, 0], [0, 1], [0, 2], [2, 3], [2, 4], [3, 3],
      [5, 5], [5, 6], [6, 6], [7, 1], [1, 8], [8, 8],
    ];
    for (const [row, col] of marks) {
      const state = createEmptyPuzzleState({ size, starsPerUnit, regions });
      for (const [r, c] of marks) state.cells[r][c] = 'cross';
      state.cells[row][col] = 'empty';
      states.push(state);
    }

    for (const state of states) {
      const apps = await G5Schema.apply(ctxOf(state));
      for (const app of apps) {
        const starCells = app.deductions.filter(
          (deduction): deduction is { cell: number; type: 'forceStar' } =>
            !('kind' in deduction) && deduction.type === 'forceStar',
        );
        const starCounts = new Map<string, number>();
        for (const deduction of starCells) {
          const row = Math.floor(deduction.cell / size);
          const col = deduction.cell % size;
          expect(state.cells[row][col]).toBe('empty');

          for (const key of [`row:${row}`, `col:${col}`, `region:${regions[row][col]}`]) {
            const used = (starCounts.get(key) ?? 0) + 1;
            expect(used).toBeLessThanOrEqual(starsPerUnit);
            starCounts.set(key, used);
          }
        }
        // Two stars never touch.
        for (let i = 0; i < starCells.length; i += 1) {
          for (let j = i + 1; j < starCells.length; j += 1) {
            const a = starCells[i].cell;
            const b = starCells[j].cell;
            const dr = Math.abs(Math.floor(a / size) - Math.floor(b / size));
            const dc = Math.abs((a % size) - (b % size));
            expect(dr > 1 || dc > 1).toBe(true);
          }
        }
      }
    }
  });

  it('is registered at tier 2 and priority 7, after G4', () => {
    initSchemas();
    const schema = getSchema('G5_undercount');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(7);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G5_undercount')).toBeGreaterThan(ids.indexOf('G4_adjacentUnits'));
  });
});
