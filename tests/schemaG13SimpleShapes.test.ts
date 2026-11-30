import { describe, expect, it } from 'vitest';
import { G13Schema } from '../src/logic/schemas/schemas/G13_simpleShapes';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { createEmptyPuzzleState, DEFAULT_SIZE, DEFAULT_STARS_PER_UNIT } from '../src/types/puzzle';
import type { PuzzleDef, PuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';
import type { CellClaim } from '../src/logic/schemas/explanation/claims';
import { getAllSchemas, getSchema, initSchemas } from '../src/logic/schemas/index';
import { getCatalogSize } from '../src/logic/techniques/shapePatternCatalog';

const ctxOf = (state: PuzzleState) => ({ state: puzzleStateToBoardState(state), puzzleState: state });

function defOf(regions: number[][]): PuzzleDef {
  return { size: DEFAULT_SIZE, starsPerUnit: DEFAULT_STARS_PER_UNIT, regions };
}

function appFor(apps: SchemaApplication[], regionId: number): SchemaApplication | undefined {
  return apps.find((app) => app.params.regionId === regionId);
}

function marks(app: SchemaApplication): { stars: number[]; crosses: number[] } {
  const stars: number[] = [];
  const crosses: number[] = [];
  for (const deduction of app.deductions) {
    if ('kind' in deduction) continue;
    if (deduction.type === 'forceStar') stars.push(deduction.cell);
    else crosses.push(deduction.cell);
  }
  return { stars: stars.sort((a, b) => a - b), crosses: crosses.sort((a, b) => a - b) };
}

/** The rendered claims of an application, asserted to exist. */
function claimsText(app: SchemaApplication, state: PuzzleState): string {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return renderClaims(app.claims!, puzzleStateToBoardState(state));
}

/** The claims of an application, asserted to exist. */
function claimsOf(app: SchemaApplication): CellClaim[] {
  expect(app.claims, 'the application carries claims').toBeDefined();
  return app.claims!;
}

/** Region 1 is the 1×4 strip at row 4, columns 3-6; everything else is region 2. */
function stripDef(): PuzzleDef {
  const regions = Array.from({ length: DEFAULT_SIZE }, () =>
    new Array<number>(DEFAULT_SIZE).fill(2),
  );
  for (let col = 3; col <= 6; col += 1) regions[4][col] = 1;
  return defOf(regions);
}

describe('G13_simpleShapes', () => {
  it('empties the rest of the row for a 1×4 strip region', async () => {
    const state = createEmptyPuzzleState(stripDef());
    const apps = await G13Schema.apply(ctxOf(state));

    const app = appFor(apps, 1);
    expect(app).toBeDefined();
    expect(app!.params.unit).toEqual({ kind: 'row', index: 4 });
    expect(app!.params.need).toBe(2);

    // Row 4 cells outside the strip, and the cells touching the strip.
    const { crosses } = marks(app!);
    for (const cell of [40, 41, 42, 47, 48, 49, 33, 34, 35, 36, 53, 54, 55, 56]) {
      expect(crosses).toContain(cell);
    }
    // The strip itself is never crossed by this rule.
    for (const cell of [43, 44, 45, 46]) {
      expect(crosses).not.toContain(cell);
    }

    // The rendered text is generated from the claims, so assert its shape rather
    // than one 2000-character transcript: every sentence names the cell it marks,
    // the strip crosses cite the line the strip's stars fall in, and the
    // arrangement crosses cite the region's remaining cells.
    const rendered = claimsText(app!, state);
    expect(rendered).toContain('four-cell strip');
    expect(rendered).toContain('still needs 2 stars in its 4 remaining cells');
    for (const claim of claimsOf(app!)) {
      const sentence = rendered.split('. ').find((part) =>
        part.includes(`R${Math.floor(claim.cell / DEFAULT_SIZE) + 1}C${(claim.cell % DEFAULT_SIZE) + 1}`),
      );
      expect(sentence, `a sentence names the mark at ${claim.cell}`).toBeDefined();
    }

    // Two rules, two reason shapes: the strip's crosses come from the shape
    // rule, the arrangement crosses from the enumeration, and no cell is a star.
    const claims = claimsOf(app!);
    expect(claims).toHaveLength(14);
    expect(claims.filter((claim) => claim.value === 'star')).toEqual([]);
    const stripClaims = claims.filter(
      (claim) => claim.reason.kind === 'pattern' && claim.reason.source.kind === 'stripInLine',
    );
    expect(stripClaims.map((claim) => claim.cell)).toEqual([40, 41, 42, 47, 48, 49]);
    for (const claim of stripClaims) {
      if (claim.reason.kind !== 'pattern') continue;
      // The strip's own cells are never among the cells it proves empty.
      expect(claim.reason.proved).toEqual([40, 41, 42, 47, 48, 49]);
    }
    const arrangementClaims = claims.filter(
      (claim) => claim.reason.kind === 'pattern' && claim.reason.source.kind === 'placements',
    );
    expect(arrangementClaims.map((claim) => claim.cell).sort((a, b) => a - b)).toEqual(
      [33, 34, 35, 36, 53, 54, 55, 56],
    );
  });

  it('reads the shape catalog: a T-tetromino stars both crossbar ends', async () => {
    expect(getCatalogSize(2)).toBeGreaterThan(20);

    const regions = Array.from({ length: 10 }, (_, row) =>
      Array.from({ length: 10 }, (_, col) => {
        if (row === 3 && col >= 3 && col <= 5) return 0;
        if (row === 4 && col === 4) return 0;
        return ((row * 10 + col + 1) % 9) + 1;
      }),
    );
    const state = createEmptyPuzzleState(defOf(regions));
    const apps = await G13Schema.apply(ctxOf(state));

    const app = appFor(apps, 0);
    expect(app).toBeDefined();
    const { stars } = marks(app!);
    // The crossbar ends are the only non-adjacent pair the T allows.
    expect(stars).toContain(33);
    expect(stars).toContain(35);
  });

  it('reads the shape catalog: the user L-pentomino still stars its corner cell', async () => {
    const regions = [
      [0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
      [2, 2, 2, 0, 1, 1, 1, 1, 1, 3],
      [2, 2, 0, 0, 1, 3, 3, 3, 3, 3],
      [4, 4, 0, 4, 3, 3, 3, 3, 3, 8],
      [4, 4, 0, 4, 3, 3, 3, 7, 7, 8],
      [5, 4, 4, 4, 6, 6, 7, 7, 8, 8],
      [5, 6, 4, 6, 6, 6, 6, 7, 7, 8],
      [5, 6, 6, 6, 7, 7, 7, 7, 8, 8],
      [5, 5, 5, 6, 6, 7, 9, 9, 9, 9],
      [5, 5, 6, 6, 9, 9, 9, 9, 9, 9],
    ];
    const state = createEmptyPuzzleState(defOf(regions));
    const apps = await G13Schema.apply(ctxOf(state));

    // (1,2) is region 2's only placement that leaves it two non-adjacent stars.
    const app = appFor(apps, 2);
    expect(app).toBeDefined();
    expect(marks(app!).stars).toContain(12);
  });

  it('does not cross (5,6) for the 5-cell P-pentomino', async () => {
    // Regression for the false deduction the deleted technique had here: the
    // 2×2 window at rows 4-5, cols 6-7 holds three region cells, but the fourth
    // cell (5,6) is not forced because stars at (3,6) and (5,8) avoid the window.
    const regions = Array.from({ length: 10 }, () => new Array<number>(10).fill(1));
    regions[3][6] = 7;
    regions[4][6] = 7;
    regions[4][7] = 7;
    regions[5][7] = 7;
    regions[5][8] = 7;

    const state = createEmptyPuzzleState(defOf(regions));
    state.cells[4][6] = 'cross';
    state.cells[4][7] = 'cross';

    const apps = await G13Schema.apply(ctxOf(state));
    const app = appFor(apps, 7);
    if (app) {
      expect(marks(app).crosses).not.toContain(56);
      expect(marks(app).stars).not.toContain(56);
    }

    // The counterexample placement stays consistent: nothing claims (5,6).
    state.cells[3][6] = 'star';
    state.cells[5][8] = 'star';
    const after = await G13Schema.apply(ctxOf(state));
    const afterApp = appFor(after, 7);
    if (afterApp) expect(marks(afterApp).crosses).not.toContain(56);
  });

  it('does not fire off the 10×10 two-star board', async () => {
    const regions = Array.from({ length: 6 }, (_, row) => new Array<number>(6).fill(row));
    const state = createEmptyPuzzleState({ size: 6, starsPerUnit: 2, regions });
    expect(await G13Schema.apply(ctxOf(state))).toEqual([]);
  });

  it('is registered at tier 1, right after G2', () => {
    initSchemas();
    const schema = getSchema('G13_simpleShapes');
    expect(schema).toBeDefined();
    expect(schema!.tier).toBe(1);
    expect(schema!.priority).toBe(5);

    const ids = getAllSchemas().map((registered) => registered.id);
    expect(ids.indexOf('G13_simpleShapes')).toBeGreaterThan(ids.indexOf('G2_unitExactFill'));
    expect(ids.indexOf('G13_simpleShapes')).toBeLessThan(ids.indexOf('G3_lockedLine'));
  });
});
