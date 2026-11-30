import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { G14Schema } from '../src/logic/schemas/schemas/G14_compositeShapes';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState, CellState, Coords } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { findCompositeShape, computeMinStars, computeMaxStars } from '../src/logic/helpers';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** One region per column: row 5 meets regions A, B and C in three cells. */
function columnRegions(size: number): number[][] {
  return Array.from({ length: size }, () =>
    Array.from({ length: size }, (_, col) => col),
  );
}

const COLUMN_DEF: PuzzleDef = { size: 10, starsPerUnit: 2, regions: columnRegions(10) };

function appFor(
  apps: SchemaApplication[],
  areaId: number,
  regionIds: number[],
): SchemaApplication | undefined {
  return apps.find(
    (app) =>
      app.params.areaId === areaId
      && app.params.regionIds?.length === regionIds.length
      && app.params.regionIds.every((id: number, i: number) => id === regionIds[i]),
  );
}

describe('G14_compositeShapes', () => {
  it('stars the shape when the row and the three regions leave no room elsewhere', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);

    // Each of A, B and C already holds its first star, and row 5 keeps only
    // columns 1 and 3 open: the row needs two stars and has nowhere else to put
    // them.
    state.cells[0][0] = 'star';
    state.cells[2][1] = 'star';
    state.cells[4][2] = 'star';
    for (let col = 3; col < 10; col += 1) state.cells[5][col] = 'cross';
    state.cells[5][1] = 'cross';

    const apps = await G14Schema.apply(ctxOf(state));
    const app = appFor(apps, 5, [0, 1, 2]);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('stars');
    expect(app!.params.rowRemaining).toBe(2);
    expect(app!.params.totalRemaining).toBe(3);
    expect(app!.params.futureLower).toBe(2);
    expect(app!.params.forced).toEqual([50, 52]);
    expect(app!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [50, 52], starsRequired: 2 },
      { cell: 50, type: 'forceStar' },
      { cell: 52, type: 'forceStar' },
    ]);

    expect(app!.claims?.map((claim) => claim.reason.kind)).toEqual(['unitQuota', 'unitQuota']);
    // One sentence for the set: the two claims render the same sentence, and
    // `renderClaims` states it once.
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(
      'row 6 still needs 2 stars and has only 2 cells left, so R6C1 and R6C3 must both be stars.',
    );
  });

  it('empties the shape when no cell of it can hold a star', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);

    // Stars at F1 and F3 sit directly above row 6, so every empty cell where row
    // 6 meets A, B and C is touching one: the upper bound on their stars is 0.
    state.cells[4][0] = 'star';
    state.cells[4][2] = 'star';
    for (let col = 3; col < 10; col += 1) state.cells[5][col] = 'cross';

    const apps = await G14Schema.apply(ctxOf(state));
    const app = appFor(apps, 5, [0, 1, 2]);
    expect(app).toBeDefined();
    expect(app!.params.case).toBe('crosses');
    expect(app!.params.futureUpper).toBe(0);
    expect(app!.deductions).toEqual([
      { kind: 'area', areaType: 'row', areaId: 5, candidates: [50, 51, 52], maxStars: 0 },
      { cell: 50, type: 'forceEmpty' },
      { cell: 51, type: 'forceEmpty' },
      { cell: 52, type: 'forceEmpty' },
    ]);

    expect(app!.claims?.map((claim) => claim.reason.kind)).toEqual(['composite', 'composite', 'composite']);
    // The composite states row 6's need, the union's need and the cells; it names
    // all three ruled-out cells in one sentence.
    const composite = app!.claims![0].reason;
    expect(composite).toMatchObject({
      kind: 'composite',
      unit: { kind: 'row', index: 5 },
      regions: [0, 1, 2],
      empties: [50, 51, 52],
      cells: [50, 51, 52],
    });
    expect(buildSchemaNarrative(app!, state).baseExplanation).toBe(
      'row 6 needs 2 stars more and regions A, B and C together need 4, but the cells where row 6 meets them hold none of them under the 2×2 rule: R6C1, R6C2 and R6C3 must all be crosses.',
    );
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(COLUMN_DEF);
    expect(await G14Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 3, last of the counting schemas', () => {
    initSchemas();
    const schema = getSchema('G14_compositeShapes');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(3);
    expect(schema!.priority).toBe(15);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G14_compositeShapes')).toBeGreaterThan(ids.indexOf('G12_squareCounting'));
  });
});

describe('composite shape bounds (helper properties carried over)', () => {
  const coordsArb = fc.record({
    row: fc.integer({ min: 0, max: 9 }),
    col: fc.integer({ min: 0, max: 9 }),
  });

  const uniqueCoordsArb = fc.array(coordsArb, { minLength: 1, maxLength: 30 }).map((coords) => {
    const seen = new Set<string>();
    const unique: Coords[] = [];
    for (const coord of coords) {
      const key = `${coord.row},${coord.col}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(coord);
      }
    }
    return unique;
  });

  function gridState(cells: CellState[][]): PuzzleState {
    const size = 10;
    const regions = Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, col) => Math.floor(row / 2) * 5 + Math.floor(col / 2) + 1),
    );
    return { def: { size, starsPerUnit: 2, regions }, cells };
  }

  it('minimum stars never exceeds maximum stars for a composite shape', () => {
    fc.assert(
      fc.property(uniqueCoordsArb, (cells) => {
        const cellStates: CellState[][] = Array.from({ length: 10 }, () =>
          new Array<CellState>(10).fill('empty'),
        );
        const shape = findCompositeShape(gridState(cellStates), cells);
        expect(shape.minStars).toBeLessThanOrEqual(shape.maxStars);
      }),
      { numRuns: 20, timeout: 30000 },
    );
  });

  it('bounds stay ordered with stars already in the shape', () => {
    fc.assert(
      fc.property(uniqueCoordsArb, fc.integer({ min: 0, max: 5 }), (cells, numStars) => {
        const cellStates: CellState[][] = Array.from({ length: 10 }, () =>
          new Array<CellState>(10).fill('empty'),
        );
        const starsToPlace = Math.min(numStars, cells.length);
        for (let i = 0; i < starsToPlace; i += 1) {
          const cell = cells[i];
          cellStates[cell.row][cell.col] = 'star';
        }

        const state = gridState(cellStates);
        const minStars = computeMinStars(state, cells);
        const maxStars = computeMaxStars(state, cells);

        expect(minStars).toBeLessThanOrEqual(maxStars);
        expect(minStars).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 20, timeout: 30000 },
    );
  });
});
