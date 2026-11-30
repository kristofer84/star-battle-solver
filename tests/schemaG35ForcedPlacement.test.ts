import { describe, expect, it } from 'vitest';
import {
  G35Schema,
  findForcedPlacementAreaFacts,
} from '../src/logic/schemas/schemas/G35_forcedPlacement';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleState } from '../src/types/puzzle';

/** The region map the deleted tests/forcedPlacement.test.ts used. */
const REGIONS = [
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [0, 0, 0, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 0, 0, 1, 2, 2, 2, 2, 3],
  [4, 0, 0, 0, 1, 2, 2, 2, 2, 3],
  [4, 0, 5, 0, 1, 7, 7, 3, 3, 3],
  [4, 0, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/**
 * Region 2 keeps four cells for its two stars. Two stars in row 0 break that
 * row's quota, so the quota filter drops the two placements that use it: the
 * surviving candidates are C6 and D8, and both placements put one star in row 3
 * and one in column 8. The cells left out of the candidate set (row 0's) are
 * what makes this a restriction rather than a restatement.
 */
function projectionBoard(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 10; col += 1) state.cells[row][col] = 'cross';
  }
  state.cells[0][0] = 'star';
  state.cells[0][1] = 'star';
  for (const [row, col] of [[0, 6], [0, 7], [2, 5], [3, 7], [2, 0]] as const) {
    state.cells[row][col] = 'empty';
  }
  return state;
}

describe('G35_forcedPlacement', () => {
  it('restricts the region, then projects its stars onto the lines they must use', async () => {
    const state = projectionBoard();

    const facts = findForcedPlacementAreaFacts(state);
    expect(facts.map((fact) => `${fact.areaType}:${fact.areaId}:${fact.minStars}`)).toEqual([
      'region:2:2',
      'row:2:1',
      'column:7:1',
    ]);
    // C6 = 25, D8 = 37.
    expect(facts[0].candidates).toEqual([25, 37]);
    expect(facts[1].candidates).toEqual([25]);
    expect(facts[2].candidates).toEqual([37]);

    const apps = await G35Schema.apply(ctxOf(state));
    expect(apps.map((app) => app.deductions)).toEqual([
      [{ kind: 'area', areaType: 'region', areaId: 2, candidates: [25, 37], minStars: 2 }],
      [{ kind: 'area', areaType: 'row', areaId: 2, candidates: [25], minStars: 1 }],
      [{ kind: 'area', areaType: 'column', areaId: 7, candidates: [37], minStars: 1 }],
    ]);

    // The area facts are not marks, so each application states one context
    // claim: the region, the quota and the cells that satisfy it.
    expect(apps[0].claims).toHaveLength(1);
    expect(apps[0].claims![0].context).toBe(true);
    expect(apps[0].claims![0].reason).toMatchObject({
      kind: 'projection',
      region: 2,
      area: { kind: 'region', region: 2 },
      minStars: 2,
      candidates: [25, 37],
    });
    expect(renderClaims(apps[0].claims!, ctxOf(state).state)).toEqual(
      'region C needs 2 stars but has only 2 candidate cells left after filtering out placements that break a quota: R3C6 and R4C8.',
    );
    expect(apps[1].claims![0].reason).toMatchObject({
      kind: 'projection',
      region: 2,
      area: { kind: 'band', band: { kind: 'rowBand', indices: [2] } },
      minStars: 1,
      candidates: [25],
    });
    expect(renderClaims(apps[1].claims!, ctxOf(state).state)).toEqual(
      "Every quota-respecting placement of region C's stars puts at least 1 of them in row 3, among R3C6.",
    );
    expect(apps[2].claims![0].reason).toMatchObject({
      kind: 'projection',
      region: 2,
      area: { kind: 'band', band: { kind: 'colBand', indices: [7] } },
      minStars: 1,
      candidates: [37],
    });
    expect(renderClaims(apps[2].claims!, ctxOf(state).state)).toEqual(
      "Every quota-respecting placement of region C's stars puts at least 1 of them in column 8, among R4C8.",
    );

    const narrative = buildSchemaNarrative(apps[1], state);
    expect(narrative.baseHighlights?.rows).toEqual([2]);
    expect(narrative.baseHighlights?.regions).toEqual([2]);
    expect(narrative.baseHighlights?.cells).toContainEqual({ row: 2, col: 5 });
  });

  it('emits area deductions only, never a cell mark', async () => {
    // The deleted technique produced a star hint from the same enumeration;
    // that rule is G19_regionCandidates now. This schema must not mark a cell,
    // or it would be the seventh schema counting a region.
    const apps = await G35Schema.apply(ctxOf(projectionBoard()));
    expect(apps.length).toBeGreaterThan(0);
    for (const app of apps) {
      expect(app.deductions.every((deduction) => 'kind' in deduction && deduction.kind === 'area')).toBe(true);
    }
  });

  it('says nothing on an empty board', async () => {
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    expect(findForcedPlacementAreaFacts(state)).toEqual([]);
    expect(await G35Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('says nothing for a region that already has its stars', async () => {
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 10; col += 1) state.cells[row][col] = 'cross';
    }
    state.cells[2][5] = 'star';
    state.cells[0][6] = 'star';
    // Region 2 is full, so it has no placements left to project.
    expect(findForcedPlacementAreaFacts(state).filter((fact) => fact.regionId === 2)).toEqual([]);
  });

  it('does not fire without a PuzzleState to read', async () => {
    const state = projectionBoard();
    expect(await G35Schema.apply({ state: puzzleStateToBoardState(state) })).toEqual([]);
  });
});
