import { describe, expect, it } from 'vitest';
import { G12Schema } from '../src/logic/schemas/schemas/G12_squareCounting';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

/** One region per row, so a band's argument is about rows, not regions. */
function rowRegions(size: number): number[][] {
  return Array.from({ length: size }, (_, row) => new Array<number>(size).fill(row));
}

const ROW_DEF: PuzzleDef = { size: 10, starsPerUnit: 2, regions: rowRegions(10) };

/**
 * Rows 0 and 1 hold one star each and nothing else outside columns 0-2, so the
 * band needs two more stars. Rows 3-9 of those two rows are crosses, which
 * leaves the 2×2 windows at positions 0, 1 and 2 as the only places a star can
 * stand: 0 and 1 overlap, 1 and 2 overlap, so the only packing of two windows is
 * {0, 2}.
 */
function tightBand(extraCross: boolean): PuzzleState {
  const state = createEmptyPuzzleState(ROW_DEF);
  state.cells[0][4] = 'star';
  state.cells[1][7] = 'star';

  for (let col = 3; col < 10; col += 1) {
    if (col !== 4) state.cells[0][col] = 'cross';
    if (col !== 7) state.cells[1][col] = 'cross';
  }
  // Window 2 keeps two placeable cells (A3, B3) or one (B3 only).
  if (extraCross) state.cells[0][2] = 'cross';

  return state;
}

function bandApp(
  apps: SchemaApplication[],
  bandCase: 'stars' | 'blocks',
): SchemaApplication | undefined {
  return apps.find(
    (app) =>
      app.params.case === bandCase
      && app.params.unitKind === 'row'
      && app.params.units?.[0] === 0
      && app.params.units?.[1] === 1,
  );
}

describe('G12_squareCounting', () => {
  it('states the repeated window set as an exclusive set over each window', async () => {
    const state = tightBand(false);
    const apps = await G12Schema.apply(ctxOf(state));

    // Two packings survive, and both use windows 0 and 2.
    const blocks = bandApp(apps, 'blocks');
    expect(blocks).toBeDefined();
    expect(blocks!.params.arrangements).toBe(2);
    expect(blocks!.params.blocks).toEqual([0, 2]);
    expect(blocks!.deductions).toEqual([
      { kind: 'exclusive-set', cells: [0, 1, 10, 11], starsRequired: 1 },
      { kind: 'exclusive-set', cells: [2, 3, 12, 13], starsRequired: 1 },
    ]);

    // No single cell is in both packings, so nothing is a star.
    expect(bandApp(apps, 'stars')).toBeUndefined();

    // A window set is a set fact over cells, not a mark, so the application
    // states it as a context claim: the band, its need and the two windows.
    expect(blocks!.claims).toHaveLength(1);
    expect(blocks!.claims![0].context).toBe(true);
    expect(blocks!.claims![0].reason).toMatchObject({
      kind: 'windows',
      units: [{ kind: 'row', index: 0 }, { kind: 'row', index: 1 }],
      remaining: 2,
      blocks: [[0, 1, 10, 11], [2, 3, 12, 13]],
    });
    expect(renderClaims(blocks!.claims!, ctxOf(state).state)).toEqual([
      'Rows 1–2 need 2 more stars, and every packing of them uses the same 2 non-overlapping 2×2 windows, at R1C1 to R2C2; R1C3 to R2C4, so each of those windows holds exactly one star.',
    ].join(' '));

    const narrative = buildSchemaNarrative(blocks!, state);
    expect(narrative.baseHighlights?.rows).toEqual([0, 1]);
    expect(narrative.baseHighlights?.cells).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
      { row: 1, col: 0 },
      { row: 1, col: 1 },
      { row: 0, col: 2 },
      { row: 0, col: 3 },
      { row: 1, col: 2 },
      { row: 1, col: 3 },
    ]);
  });

  it('stars the cells every packing uses', async () => {
    const state = tightBand(true);
    const apps = await G12Schema.apply(ctxOf(state));

    // With A3 crossed, window 2 keeps one cell (B3), so exactly one packing
    // survives: A1 and B3.
    const stars = bandApp(apps, 'stars');
    expect(stars).toBeDefined();
    expect(stars!.params.arrangements).toBe(1);
    expect(stars!.params.forced).toEqual([0, 12]);
    expect(stars!.deductions).toEqual([
      { cell: 0, type: 'forceStar' },
      { cell: 12, type: 'forceStar' },
    ]);

    expect(stars!.claims).toBeDefined();
    expect(renderClaims(stars!.claims!, puzzleStateToBoardState(state))).toBe(
      'If R1C1 were a cross, the position dies: rows 1–2 place their remaining stars in non-overlapping 2×2 windows, ' +
      'and every such packing uses R1C1. So R1C1 must be a star. ' +
      'If R2C3 were a cross, the position dies: rows 1–2 place their remaining stars in non-overlapping 2×2 windows, ' +
      'and every such packing uses R2C3. So R2C3 must be a star.',
    );
    // The claim is the case split: the assumption (a cross) is what dies, and
    // the cell it is about is the one the packing forces.
    for (const claim of stars!.claims!) {
      expect(claim.reason.kind).toBe('exhaustedCase');
      if (claim.reason.kind === 'exhaustedCase') {
        expect(claim.reason.assumption).toEqual({ cell: claim.cell, value: 'cross' });
        // The band every packing starts from, and the cell every packing uses.
        expect(claim.reason.contradiction).toEqual({
          kind: 'packingUsesCell',
          band: { kind: 'rowBand', indices: [0, 1] },
          cell: claim.cell,
        });
      }
    }
  });

  it('does not fire on an empty board', async () => {
    const state = createEmptyPuzzleState(ROW_DEF);
    expect(await G12Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 2, after G11', () => {
    initSchemas();
    const schema = getSchema('G12_squareCounting');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(2);
    expect(schema!.priority).toBe(14);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G12_squareCounting')).toBeGreaterThan(ids.indexOf('G11_setDifferentials'));
  });
});
