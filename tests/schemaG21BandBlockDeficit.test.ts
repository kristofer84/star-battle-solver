import { describe, expect, it } from 'vitest';
import { G21Schema } from '../src/logic/schemas/schemas/G21_bandBlockDeficit';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { validateClaims } from '../src/logic/schemas/explanation/validate';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { createEmptyPuzzleDef, createEmptyPuzzleState } from '../src/types/puzzle';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import type { PuzzleState } from '../src/types/puzzle';

const ctxOf = (state: PuzzleState) => ({
  state: puzzleStateToBoardState(state),
  puzzleState: state,
});

/**
 * The board from `tests/bandBlockDeficit.test.ts`: columns 3 and 4 need four
 * stars and one is placed, two disjoint star-free 2×2 blocks cap what the far
 * cells can absorb, and (2,4) touches all of the rest.
 */
const USER_PUZZLE = `0x 0x 0x 0x 0x 1s 1x 2s 2x 2x
0x 0 0x 3 3x 3x 1x 1x 1x 2s
0x 0 0x 3 4 3 3 1 5x 5x
0x 0 0x 0 4 3x 6 1x 1 5
4x 4 4x 4 4 3x 6 6x 1x 5
7 8x 8 4 3x 3 8 6 6 5
7 8x 8 4x 4 3 8 5x 5x 5
7 8x 8 8 8 3 8 5x 5 5
7 7x 7x 9x 8x 8x 8 5 5 8x
7x 7x 9s 9x 9s 8x 8x 8x 8x 8x`;

describe('G21_bandBlockDeficit', () => {
  it('crosses (2,4) via columns 3 and 4 with two 2×2 blocks (the deleted technique’s case)', async () => {
    const state = parsePuzzleString(USER_PUZZLE);
    const apps = await G21Schema.apply(ctxOf(state));

    const app = apps.find((entry) => entry.params.target === 24);
    expect(app).toBeDefined();
    expect(app!.schemaId).toBe('G21_bandBlockDeficit');
    expect(app!.params).toMatchObject({
      bandKind: 'column',
      bandIndices: [2, 3],
      bandStars: 4,
      starsInBand: 1,
      neededStars: 3,
      blockCount: 2,
    });
    expect(app!.deductions).toEqual([{ cell: 24, type: 'forceEmpty' }]);

    // The reason is a case split: the star at R3C5 is assumed and it dies, because
    // the strip cannot place its remaining stars in the cells the star leaves.
    expect(app!.claims?.map((claim) => claim.reason.kind)).toEqual(['exhaustedCase']);
    expect(app!.claims?.[0].value).toBe('cross');
    const reason = app!.claims![0].reason;
    if (reason.kind !== 'exhaustedCase') throw new Error('expected an exhaustedCase claim');
    expect(reason.assumption).toEqual({ cell: 24, value: 'star' });
    // The numbers the rule decided with, on the case itself; the sentence is the
    // renderer's.
    expect(reason.contradiction).toMatchObject({
      kind: 'blockCapacity',
      band: { kind: 'colBand', indices: [2, 3] },
      need: 3,
      blocks: 2,
      pivot: 24,
    });
    if (reason.contradiction.kind === 'blockCapacity') {
      expect(reason.contradiction.freeCells).toHaveLength(6);
      expect(reason.contradiction.freeCells).not.toContain(24);
    }

    const narrative = buildSchemaNarrative(app!, state);
    expect(narrative.baseExplanation).toBe(
      'If R3C5 were a star, the position dies: columns 3–4 would then have to place the 3 stars it still needs '
      + 'in the 6 cells that do not touch R3C5, and the 2 disjoint 2×2 blocks that cover those cells and '
      + 'hold no star can take at most 2 of them. So R3C5 must be a cross.',
    );
    // Claims carry the cells, so the narrative highlights the cross and not the
    // strip. The strip is named in the sentence instead.
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 2, col: 4 }]);
    expect(validateClaims(app!.claims!, app!.deductions, ctxOf(state).state)).toEqual([]);
  });

  it('always crosses a cell outside the strip it reasons about', async () => {
    const state = parsePuzzleString(USER_PUZZLE);
    const apps = await G21Schema.apply(ctxOf(state));
    expect(apps.length).toBeGreaterThan(0);
    for (const app of apps) {
      const band = app.params.bandIndices as number[];
      const target = app.params.target as number;
      const position = app.params.bandKind === 'column' ? target % 10 : Math.floor(target / 10);
      expect(band).not.toContain(position);
    }
  });

  it('does not fire on an empty board', async () => {
    const regions = Array.from({ length: 10 }, () => new Array(10).fill(0));
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions });
    expect(await G21Schema.apply(ctxOf(state))).toEqual([]);
    expect(await G21Schema.apply(ctxOf(createEmptyPuzzleState(createEmptyPuzzleDef())))).toEqual([]);
  });

  it('does not fire when a strip already has its stars', async () => {
    // Columns 3 and 4 hold their four stars, so nothing is owed there.
    const state = createEmptyPuzzleState(createEmptyPuzzleDef());
    for (const [row, col] of [[0, 3], [0, 4], [5, 3], [5, 4]] as const) state.cells[row][col] = 'star';
    const apps = await G21Schema.apply(ctxOf(state));
    expect(apps.filter((entry) => entry.params.bandKind === 'column' && entry.params.bandIndices.includes(3))).toEqual([]);
  });

  it('stops at the first strip that yields a cross', async () => {
    const state = parsePuzzleString(USER_PUZZLE);
    const apps = await G21Schema.apply(ctxOf(state));
    expect(apps.length).toBeGreaterThan(0);
    const strips = new Set(apps.map((app) => `${app.params.bandKind}:${app.params.bandIndices.join(',')}`));
    expect(strips.size).toBe(1);
  });

  it('is registered at tier 2, after G20', () => {
    initSchemas();
    const schema = getSchema('G21_bandBlockDeficit');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(21);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G21_bandBlockDeficit')).toBeGreaterThan(ids.indexOf('G20_partialUndercount'));
    expect(ids.indexOf('G21_bandBlockDeficit')).toBeLessThan(ids.indexOf('G14_compositeShapes'));
  });
});
