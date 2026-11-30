import { describe, expect, it } from 'vitest';
import { G6Schema } from '../src/logic/schemas/schemas/G6_overcount';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state) });

function appForBand(
  apps: SchemaApplication[],
  bandKind: string,
  bandIndices: number[],
): SchemaApplication | undefined {
  return apps.find(
    (app) =>
      app.params.bandKind === bandKind &&
      app.params.bandIndices.join(',') === bandIndices.join(','),
  );
}

/**
 * The state both deleted bodies were written against: `tests/overcounting.test.ts`
 * ("marks cells outside fully covered rows when the number of regions matches")
 * and `tests/partialOvercounting.test.ts` ("handles the classic full-confinement
 * case"). They are the same board and the same rule, which is why the two bodies
 * become one schema.
 */
const CLASSIC_REGIONS = [
  [1, 1, 2, 2, 3, 3],
  [1, 1, 2, 2, 3, 3],
  [1, 1, 2, 2, 3, 3],
  [1, 4, 5, 5, 6, 6],
  [1, 4, 5, 5, 6, 6],
  [1, 4, 5, 5, 6, 6],
];

const CLASSIC_DEF: PuzzleDef = { size: 6, starsPerUnit: 1, regions: CLASSIC_REGIONS };

describe('G6_overcount', () => {
  it('crosses the band cells of a region that can place all its stars outside', async () => {
    const state = createEmptyPuzzleState(CLASSIC_DEF);

    const apps = await G6Schema.apply(ctxOf(state));
    const app = appForBand(apps, 'row', [3, 4, 5]);

    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G6_overcount');
    expect(app!.params.bandStars).toBe(3);

    // Regions 4, 5 and 6 are fully inside rows 4–6 and fill that band's budget,
    // so region 1 has to keep its star outside: its band cells are crosses.
    expect(app!.params.contributions).toEqual([
      { regionId: 4, remaining: 1, minIn: 1, maxOut: 0 },
      { regionId: 5, remaining: 1, minIn: 1, maxOut: 0 },
      { regionId: 6, remaining: 1, minIn: 1, maxOut: 0 },
    ]);
    expect(app!.params.zeroRegions).toEqual([1, 2, 3]);
    expect(app!.deductions).toEqual([18, 24, 30].map((cell) => ({ cell, type: 'forceEmpty' })));

    // The band figure, every mandatory contribution and the regions that must
    // spend their stars outside are all still stated; they are now read off the
    // claim instead of a step list.
    expect(app!.claims).toHaveLength(3);
    for (const claim of app!.claims!) {
      expect(claim.value).toBe('cross');
      expect(claim.reason).toMatchObject({
        kind: 'bandFill',
        band: { kind: 'rowBand', indices: [3, 4, 5] },
        needInBand: 3,
        contributions: [
          { region: 4, need: 1, minIn: 1, maxOut: 0 },
          { region: 5, need: 1, minIn: 1, maxOut: 0 },
          { region: 6, need: 1, minIn: 1, maxOut: 0 },
        ],
        zeroRegions: [1, 2, 3],
        cells: [18, 24, 30],
      });
    }
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toBe(
      'rows 4–6 must contain 3 stars. region E has no candidate outside rows 4–6, so its star falls there; region F has no candidate outside rows 4–6, so its star falls there; region G has no candidate outside rows 4–6, so its star falls there, which fills it exactly, so regions B, C and D must place every star outside it: R4C1, R5C1 and R6C1 must all be crosses.',
    );

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseHighlights?.rows).toEqual([3, 4, 5]);
    expect(narrative.baseHighlights?.regions).toEqual([4, 5, 6]);
  });

  it('counts a partially confined region, which the strict body could not', async () => {
    // Columns as regions, two stars per unit. Columns 1-4 have only two cells
    // left outside rows 1-2 and those two touch, so each can pack one star
    // outside at most: it must place one inside, and the four of them fill the
    // band. Columns 5-10 have no such minimum, so their band cells are crosses.
    //
    // No region is fully confined here, which is exactly the case the strict
    // overcounting body could not see and the partial body was written for.
    const size = 10;
    const regions = Array.from({ length: size }, () =>
      Array.from({ length: size }, (_, col) => col),
    );
    const state = createEmptyPuzzleState({ size, starsPerUnit: 2, regions });
    for (let col = 0; col <= 3; col += 1) {
      for (let row = 4; row <= 9; row += 1) state.cells[row][col] = 'cross';
    }

    const apps = await G6Schema.apply(ctxOf(state));
    const app = appForBand(apps, 'row', [0, 1]);

    expect(app).toBeDefined();
    expect(app!.params.bandStars).toBe(4);
    expect(app!.params.contributions).toEqual([
      { regionId: 0, remaining: 2, minIn: 1, maxOut: 1 },
      { regionId: 1, remaining: 2, minIn: 1, maxOut: 1 },
      { regionId: 2, remaining: 2, minIn: 1, maxOut: 1 },
      { regionId: 3, remaining: 2, minIn: 1, maxOut: 1 },
    ]);
    expect(app!.params.zeroRegions).toEqual([4, 5, 6, 7, 8, 9]);

    // Rows 1-2 are filled by columns 1-4, so nothing of columns 5-10 can be a star there.
    const cells = app!.deductions.map((deduction) => ('kind' in deduction ? -1 : deduction.cell));
    expect(cells).toEqual([4, 5, 6, 7, 8, 9, 14, 15, 16, 17, 18, 19]);
    for (const deduction of app!.deductions) {
      if ('kind' in deduction) continue;
      expect(deduction.type).toBe('forceEmpty');
      expect(state.cells[Math.floor(deduction.cell / size)][deduction.cell % size]).toBe('empty');
    }

    // Partial: every contribution is smaller than what the region still needs.
    for (const entry of app!.params.contributions as Array<{ remaining: number; minIn: number }>) {
      expect(entry.minIn).toBeLessThan(entry.remaining);
    }

    for (const claim of app!.claims!) {
      expect(claim.reason).toMatchObject({
        kind: 'bandFill',
        needInBand: 4,
        zeroRegions: [4, 5, 6, 7, 8, 9],
      });
      const reason = claim.reason;
      if (reason.kind !== 'bandFill') throw new Error('expected a band fill');
      expect(reason.contributions.map((entry) => entry.minIn)).toEqual([1, 1, 1, 1]);
      expect(reason.contributions.map((entry) => entry.maxOut)).toEqual([1, 1, 1, 1]);
    }
    expect(renderClaims(app!.claims!, ctxOf(state).state)).toBe(
      'rows 1–2 must contain 4 stars. region A needs 2 stars but can place at most 1 outside, so at least 1 must fall there; region B needs 2 stars but can place at most 1 outside, so at least 1 must fall there; region C needs 2 stars but can place at most 1 outside, so at least 1 must fall there; region D needs 2 stars but can place at most 1 outside, so at least 1 must fall there, which fills it exactly, so regions E, F, G, H, I and J must place every star outside it: R1C5, R1C6, R1C7, R1C8, R1C9, R1C10, R2C5, R2C6, R2C7, R2C8, R2C9 and R2C10 must all be crosses.',
    );
  });

  it('does not fire when the band is not saturated', async () => {
    // Every region spans all six rows, so each can place both stars outside any
    // band: no mandatory contribution, no conclusion.
    const regions = [
      [1, 1, 1, 2, 2, 2],
      [1, 1, 1, 2, 2, 2],
      [1, 1, 1, 2, 2, 2],
      [1, 1, 1, 2, 2, 2],
      [1, 1, 1, 2, 2, 2],
      [1, 1, 1, 2, 2, 2],
    ];
    const state = createEmptyPuzzleState({ size: 6, starsPerUnit: 1, regions });
    expect(await G6Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire on an empty board', async () => {
    const regions = Array.from({ length: 10 }, () =>
      Array.from({ length: 10 }, (_, col) => col),
    );
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    expect(await G6Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('only crosses cells that are still empty', async () => {
    const state = createEmptyPuzzleState(CLASSIC_DEF);
    state.cells[3][0] = 'cross';
    state.cells[0][0] = 'star';

    const apps = await G6Schema.apply(ctxOf(state));
    for (const app of apps) {
      for (const deduction of app.deductions) {
        if ('kind' in deduction) continue;
        const row = Math.floor(deduction.cell / 6);
        const col = deduction.cell % 6;
        expect(state.cells[row][col]).toBe('empty');
      }
    }
  });

  it('is registered at tier 2 and priority 8, after G5', () => {
    initSchemas();
    const schema = getSchema('G6_overcount');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(8);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G6_overcount')).toBeGreaterThan(ids.indexOf('G5_undercount'));
  });
});
