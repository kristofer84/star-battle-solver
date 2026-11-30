import { describe, expect, it } from 'vitest';
import { G19Schema } from '../src/logic/schemas/schemas/G19_regionCandidates';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import type { Reason } from '../src/logic/schemas/explanation/claims';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/** Row 0 splits into three three-cell regions; every other row is one region. */
function threeCellRegions(): number[][] {
  const regions: number[][] = [];
  regions.push([0, 0, 0, 1, 1, 1, 2, 2, 2, 9]);
  for (let row = 1; row < 10; row += 1) regions.push(new Array(10).fill(9));
  return regions;
}

/** Everything crossed, then the listed cells emptied. */
function boardWith(regions: number[][], empties: Array<[number, number]>): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) state.cells[row][col] = 'cross';
  }
  for (const [row, col] of empties) state.cells[row][col] = 'empty';
  return state;
}

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/** The reasons of an application's claims, in mark order. */
function reasonsOf(app: SchemaApplication): Reason[] {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return app.claims!.map((claim) => claim.reason);
}

describe('G19_regionCandidates', () => {
  it('stars the cells in every placement and crosses the cell in none', async () => {
    // Region A keeps three cells for two stars, and the two ends are the only
    // non-adjacent pair: one placement, which uses A1 and A3 and never A2.
    const state = boardWith(threeCellRegions(), [
      [0, 0],
      [0, 1],
      [0, 2],
    ]);

    const apps = await G19Schema.apply(ctxOf(state));
    const app = apps.find((entry) => entry.params.regionId === 0);
    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G19_regionCandidates');
    expect(app!.params).toMatchObject({
      need: 2,
      placementCount: 1,
      candidateCount: 3,
      forcedStars: [0, 2],
      forcedEmpty: [1],
    });
    expect(app!.deductions).toEqual([
      { cell: 0, type: 'forceStar' },
      { cell: 1, type: 'forceEmpty' },
      { cell: 2, type: 'forceStar' },
    ]);

    expect(claimsText(app!, state)).toBe(
      'region A still needs 2 stars among 3 cells, so R1C1 must be a star. ' +
      'region A still needs 2 stars among 3 cells, so R1C3 must be a star. ' +
      'region A still needs 2 stars, has 3 candidates, and every valid placement of them rules out R1C2, '
      + 'so R1C2 must be a cross.',
    );
    // A star keeps the region's quota numbers; a cross is the enumeration fact,
    // with the placement count it decided with.
    const reasons = reasonsOf(app!);
    expect(reasons[0]).toEqual({
      kind: 'unitQuota',
      unit: { kind: 'region', index: 0 },
      need: 2,
      cells: [0, 1, 2],
      placed: 0,
    });
    expect(reasons[2]).toEqual({
      kind: 'pattern',
      source: { kind: 'catalogue', label: 'region A still needs 2 stars, has 3 candidates, and every valid placement of them' },
      proved: [1],
    });

    const narrative = buildSchemaNarrative(app!, state);
    // Claim order: the two stars first, then the cross.
    expect(narrative.baseHighlights?.cells).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 2 },
      { row: 0, col: 1 },
    ]);
  });

  it('drops a candidate whose column is already full (the row/column quota test)', async () => {
    // Same region shape, but now two stars sit in column 0, so (0,0) cannot hold
    // one: the region's two remaining cells are its only placement.
    const regions = threeCellRegions();
    regions[0][3] = 0;
    regions[0][4] = 0;
    regions[0][5] = 0;
    const state = boardWith(regions, [
      [0, 0],
      [0, 2],
      [0, 3],
      [0, 5],
    ]);
    state.cells[1][0] = 'star';
    state.cells[4][0] = 'star';

    const apps = await G19Schema.apply(ctxOf(state));
    const app = apps.find((entry) => entry.params.regionId === 0);
    expect(app).toBeDefined();
    // (0,0) is out on the column quota, (0,2) and (0,3) are 8-adjacent, and
    // (0,2)/(0,5) or (0,3)/(0,5) are the placements: (0,5) is in both.
    expect(app!.params.candidateCount).toBe(3);
    expect(app!.params.forcedStars).toEqual([5]);
    expect(app!.params).toMatchObject({ placementCount: 2 });
  });

  it('does not fire while a region is wide open', async () => {
    // Each row its own region: ten candidates for two stars forces nothing.
    const regions = Array.from({ length: 10 }, () => new Array(10).fill(0));
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    expect(await G19Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('does not fire on an empty board', async () => {
    expect(await G19Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('skips a region with more candidates than it enumerates', async () => {
    // One whole-board region has a hundred candidates, above the rule's bound.
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    const apps = await G19Schema.apply(ctxOf(state));
    expect(apps).toEqual([]);
  });

  it('only marks cells that are still empty', async () => {
    const state = boardWith(threeCellRegions(), [
      [0, 0],
      [0, 1],
      [0, 2],
    ]);
    for (const app of await G19Schema.apply(ctxOf(state))) {
      for (const deduction of app.deductions) {
        if ('kind' in deduction) throw new Error('G19 emits cell deductions only');
        expect(state.cells[Math.floor(deduction.cell / 10)][deduction.cell % 10]).toBe('empty');
      }
    }
  });

  it('is registered at tier 2, after G18', () => {
    initSchemas();
    const schema = getSchema('G19_regionCandidates');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(19);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G19_regionCandidates')).toBeGreaterThan(ids.indexOf('G18_sharedRowColumn'));
    expect(ids.indexOf('G19_regionCandidates')).toBeLessThan(ids.indexOf('G14_compositeShapes'));
  });
});
