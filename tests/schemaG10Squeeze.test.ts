import { describe, expect, it } from 'vitest';
import { G10Schema } from '../src/logic/schemas/schemas/G10_squeeze';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** One region per column, so a row meets every region in exactly one cell. */
function columnRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => col),
  );
}

/** Columns 0-4 are region 0, columns 5-9 region 1: a row meets both. */
function halfRowRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => (col < size / 2 ? 0 : 1)),
  );
}

const COLUMN_DEF: PuzzleDef = { size: 6, starsPerUnit: 2, regions: columnRegions(6) };
const HALF_ROW_DEF: PuzzleDef = { size: 10, starsPerUnit: 2, regions: halfRowRegions(10) };

function appFor(apps: SchemaApplication[], unitKind: string, areaId: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.unitKind === unitKind && app.params.areaId === areaId);
}

function deductionCells(app: SchemaApplication): Array<{ cell: number; type: string }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({ cell: deduction.cell, type: deduction.type }));
}

describe('G10_squeeze', () => {
  it('stars the one cell a row and a region can still share', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);

    // Row 0 needs one more star and keeps only (0,5) free; region F (column 5)
    // keeps two free cells outside row 0, so the row is what forces the cell.
    state.cells[0][0] = 'star';
    for (const col of [1, 2, 3, 4]) state.cells[0][col] = 'cross';
    for (const row of [1, 3, 5]) state.cells[row][5] = 'cross';

    const app = appFor(await G10Schema.apply(ctxOf(state)), 'row', 0);
    expect(app).toBeDefined();
    expect(app!.params.regionId).toBe(5);
    expect(app!.params.unitRemaining).toBe(1);
    expect(app!.params.regionRemaining).toBe(2);
    expect(app!.params.unitOutside).toBe(0);
    expect(app!.params.regionOutside).toBe(2);
    expect(app!.params.neededStars).toBe(1);

    expect(app!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [5], starsRequired: 1 },
      { cell: 5, type: 'forceStar' },
    ]);

    // The claim the hint renders from: the row's remaining star exactly fills its
    // viable cells, so the row is saturated and every mark names that quota.
    expect(app!.claims?.map((claim) => claim.reason.kind)).toEqual(['unitQuota']);
    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseExplanation).toBe(
      'row 1 still needs 1 star and has only R1C6 left, so R1C6 must be a star.',
    );
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 0, col: 5 }]);
  });

  it('works the same way from a column into a region', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);

    // Column 7 needs one more star and keeps only (0,7) free; region 1 keeps
    // cells outside column 7, so the column forces the cell.
    state.cells[9][7] = 'star';
    for (const row of [1, 2, 3, 4, 5, 6, 7, 8]) state.cells[row][7] = 'cross';

    const app = appFor(await G10Schema.apply(ctxOf(state)), 'column', 7);
    expect(app).toBeDefined();
    expect(app!.params.regionId).toBe(1);
    expect(app!.params.forced).toEqual([7]);
  });

  it('stars every shared cell at once when the region cannot help', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);

    // Row 3 keeps (3,3) and (3,4) only, both in region A, and region A has no
    // cells left outside row 3: the row needs 2 stars there, so both are stars.
    for (const col of [0, 1, 2, 5, 6, 7, 8, 9]) state.cells[3][col] = 'cross';
    for (let row = 0; row < 10; row += 1) {
      if (row === 3) continue;
      for (let col = 0; col < 5; col += 1) state.cells[row][col] = 'cross';
    }

    const apps = await G10Schema.apply(ctxOf(state));
    const app = appFor(apps, 'row', 3);
    expect(app).toBeDefined();
    expect(app!.params.regionId).toBe(0);
    expect(app!.params.neededStars).toBe(2);
    expect(app!.params.forced).toEqual([33, 34]);
    expect(app!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [33, 34], starsRequired: 2 },
      { cell: 33, type: 'forceStar' },
      { cell: 34, type: 'forceStar' },
    ]);
    // One sentence per claim: the renderer dedupes by (cell, value, kind), and a
    // filled set renders the same sentence for every cell of the set. The model
    // has no set-level claim, so a k-cell sweep repeats it k times.
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(
      'row 4 still needs 2 stars and has only 2 cells left, so R4C4 and R4C5 must both be stars. '
      + 'row 4 still needs 2 stars and has only 2 cells left, so R4C4 and R4C5 must both be stars.',
    );
  });

  it('does not fire when the intersection offers more cells than the quotas need', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);

    // Row 0 has no star and region 1 keeps three of its row-0 cells free, but
    // the row needs two stars, so nothing in the intersection is forced.
    for (const col of [0, 1, 2, 3, 4, 6, 8]) state.cells[0][col] = 'cross';

    const apps = await G10Schema.apply(ctxOf(state));
    const app = appFor(apps, 'row', 0);
    expect(app).toBeUndefined();
  });

  it('does not fire when a star blocks the last cell of the intersection', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);

    // Same shape as the firing case, but (0,5) touches a star, so it is not a
    // cell that can hold one and the row is left with no forced placement.
    state.cells[0][0] = 'star';
    for (const col of [1, 2, 3, 4]) state.cells[0][col] = 'cross';
    state.cells[1][4] = 'star';
    for (const row of [1, 3, 5]) state.cells[row][5] = 'cross';

    const apps = await G10Schema.apply(ctxOf(state));
    const app = appFor(apps, 'row', 0);
    expect(app).toBeUndefined();
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(HALF_ROW_DEF);
    expect(await G10Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 2, after G9', () => {
    initSchemas();
    const schema = getSchema('G10_squeeze');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(12);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G10_squeeze')).toBeGreaterThan(ids.indexOf('G9_crossPressure'));
  });

  it('states its forced cells as cell deductions, not as a prose-only fact', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);
    state.cells[0][0] = 'star';
    for (const col of [1, 2, 3, 4]) state.cells[0][col] = 'cross';
    for (const row of [1, 3, 5]) state.cells[row][5] = 'cross';

    const app = appFor(await G10Schema.apply(ctxOf(state)), 'row', 0);
    expect(app!.deductions[0]).toEqual({ kind: 'exclusive-set', cells: [5], starsRequired: 1 });
    expect(deductionCells(app!)).toEqual([{ cell: 5, type: 'forceStar' }]);
  });
});
