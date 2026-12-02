import { describe, it, expect } from 'vitest';
import { A1Schema } from '../src/logic/schemas/schemas/A1_rowBandRegionBudget';
import { A2Schema } from '../src/logic/schemas/schemas/A2_colBandRegionBudget';
import { B1Schema } from '../src/logic/schemas/schemas/B1_exclusiveRegionsRowBand';
import { B2Schema } from '../src/logic/schemas/schemas/B2_exclusiveRegionsColBand';
import { D2Schema } from '../src/logic/schemas/schemas/D2_regionBandIntersection';
import { D3RegionBandSqueezeSchema } from '../src/logic/schemas/schemas/D3_regionBandSqueeze';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims, renderReason } from '../src/logic/schemas/explanation/render';
import { validateClaims } from '../src/logic/schemas/explanation/validate';
import { buildSchemaNarrative } from '../src/logic/schemas/runtime';
import { exactRegionBandQuota, getAllCellsOfRegionInBand } from '../src/logic/schemas/helpers/bandHelpers';
import { countStarsInUnit } from '../src/logic/schemas/helpers/units';
import { idToLetter } from '../src/logic/helpers';
import { createEmptyPuzzleState, type PuzzleState } from '../src/types/puzzle';
import { parsePuzzleString } from './helpers/parsePuzzleString';
import type { BoardState } from '../src/logic/schemas/model/types';
import type { SchemaApplication } from '../src/logic/schemas/types';

/**
 * The band-budget schemas state a band's remaining stars, each region's exact
 * contribution to it, and which cells follow. Those numbers have to add up to
 * the target's figure, or the reader cannot follow the argument.
 *
 * Two bugs these tests guard, both from when the sentence was written by hand:
 * a lower-bound quota printed as if it were a total (the reader's objection:
 * "what if that region contributed one more?"), and a region lettered by its
 * position in a list instead of by its id, so the sentence named a region the
 * deduction did not mark.
 *
 * The sentences now come from `renderClaims` on the claims' own budget, so what
 * is checked here is the claim set: the budget closes, every contribution is
 * exact, the cells named are the cells marked, and the region named is the
 * region the marked cell is in.
 */

const REGIONS = [
  [0, 0, 0, 0, 0, 1, 1, 2, 2, 2],
  [0, 3, 0, 4, 1, 1, 1, 1, 1, 1],
  [0, 3, 0, 4, 1, 5, 5, 5, 5, 1],
  [6, 6, 0, 4, 5, 5, 5, 5, 5, 1],
  [6, 6, 0, 4, 5, 5, 5, 7, 7, 1],
  [8, 6, 6, 4, 9, 9, 7, 7, 7, 7],
  [8, 6, 6, 4, 9, 9, 9, 7, 7, 7],
  [8, 8, 8, 8, 8, 9, 9, 9, 7, 7],
  [8, 8, 8, 9, 9, 9, 9, 9, 7, 7],
  [8, 8, 9, 9, 9, 9, 9, 9, 9, 9],
];

function stateWithMarks(mode = 0): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
  const starSets: Array<Array<[number, number]>> = [
    [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]],
    [[0, 4], [1, 2], [2, 6], [3, 0], [4, 8], [5, 3]],
    [[0, 1], [0, 7], [1, 5], [2, 0], [3, 9], [4, 2], [5, 6]],
    [[1, 0], [2, 4], [3, 6], [4, 1], [5, 8], [6, 3], [7, 5]],
  ];
  for (const [r, c] of starSets[mode % starSets.length]) state.cells[r][c] = 'star';
  const densities = [3, 4, 2, 5];
  const d = densities[mode % densities.length];
  for (let r = 0; r < 10; r += 1) {
    for (let c = 0; c < 10; c += 1) {
      if (state.cells[r][c] === 'empty' && (r + c) % d === 0) state.cells[r][c] = 'cross';
    }
  }
  return state;
}

/**
 * A recorded mid-solve position from the example board. Every band schema in
 * this file fires on it: rows 8–10 and columns 3 both hand R8C3 to region F, and
 * columns 1–3 show a region that has no star left to place in that band, so its
 * cell there is a cross.
 */
const RECORDED = `10x 10x 10x 1s 1x 1x 2s 2x 3x 3x
10x 10s 10x 1x 1x 1x 2x 2x 3s 3x
4x 4x 10x 10s 1x 2s 2x 2x 2x 3x
4s 10x 10x 10x 1x 2x 2x 3x 2x 3s
4x 10x 5x 10x 1s 7x 7s 3x 3x 3x
4x 10x 5s 1x 1x 7x 3x 3x 9s 3x
4s 5x 5x 5x 1x 7s 3x 8x 9x 3x
4x 4x 5 5x 5x 5x 5x 8s 9x 9
4x 4x 6 6x 6s 5x 5x 8x 9x 9
6x 6s 6x 5x 5x 5x 5x 8s 9x 9`;

const bandSchemas = [A1Schema, A2Schema, B1Schema, B2Schema, D2Schema, D3RegionBandSqueezeSchema];

interface Sample {
  schemaId: string;
  app: SchemaApplication;
  board: BoardState;
}

async function positions(): Promise<Sample[]> {
  const boards: BoardState[] = [0, 1, 2, 3].map((mode) => puzzleStateToBoardState(stateWithMarks(mode)));
  boards.push(puzzleStateToBoardState(parsePuzzleString(RECORDED)));

  const samples: Sample[] = [];
  for (const board of boards) {
    for (const schema of bandSchemas) {
      for (const app of await schema.apply({ state: board })) {
        samples.push({ schemaId: schema.id, app, board });
      }
    }
  }
  return samples;
}

/** The cells an application marks, by deduction type. */
function marksOf(app: SchemaApplication): Array<{ cell: number; value: 'star' | 'cross' }> {
  return app.deductions
    .filter((deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } => !('kind' in deduction))
    .map((deduction) => ({ cell: deduction.cell, value: deduction.type === 'forceStar' ? 'star' : 'cross' }));
}

function cellLabelsOf(text: string): string[] {
  return [...text.matchAll(/R(\d+)C(\d+)/g)].map((match) => `${Number(match[1]) - 1},${Number(match[2]) - 1}`);
}

const SAMPLES = await positions();

describe('the band budget is what the sentence is made of', () => {
  it('fires on the fixtures, so the checks below are not vacuous', () => {
    const fired = new Set(SAMPLES.map((sample) => sample.schemaId));
    expect([...fired].sort()).toEqual([
      'A1_rowBand_regionBudget',
      'A2_colBand_regionBudget',
      'B1_exclusiveRegions_rowBand',
      'B2_exclusiveRegions_colBand',
      'D2_regionBandIntersection',
      'D3_regionBandSqueeze',
    ]);
  });

  it('carries claims that agree with the marks, cell for cell', () => {
    for (const { schemaId, app, board } of SAMPLES) {
      expect(app.claims, `${schemaId} carries claims`).toBeDefined();
      expect(validateClaims(app.claims!, app.deductions, board), schemaId).toEqual([]);
      expect(app.claims!.map((claim) => claim.cell).sort()).toEqual(
        marksOf(app).map((mark) => mark.cell).sort(),
      );
      for (const claim of app.claims!) {
        const mark = marksOf(app).find((entry) => entry.cell === claim.cell);
        expect(claim.value, `${schemaId} claim value`).toBe(mark?.value);
      }
    }
  });

  it('never subtracts a lower bound: every contribution is exact and the sums close', () => {
    // `getRegionBandQuota` answers with a lower bound from a placement search.
    // Subtracting one leaves an upper bound, so "the target places exactly N"
    // would over-claim. The budget is the fix: it refuses inexact contributions.
    let budgets = 0;
    for (const { schemaId, app } of SAMPLES) {
      for (const claim of app.claims!) {
        const reason = claim.reason;
        if (reason.kind !== 'saturation' && reason.kind !== 'confinement') continue;
        budgets += 1;
        const budget = reason.budget;
        expect(budget.contributions.every((contribution) => contribution.exact), schemaId).toBe(true);
        const committed = budget.contributions.reduce((sum, contribution) => sum + contribution.stars, 0);
        expect(committed + budget.remainingForTarget, `${schemaId} closes`).toBe(budget.needInBand);
        // Every region's figure is accounted for, so nothing is left over.
        expect(budget.remainingForTarget, schemaId).toBe(0);
        expect(budget.needInBand, schemaId).toBeGreaterThanOrEqual(0);
      }
    }
    // The fixture set exercises real budgets, not just zero-cell corner cases.
    expect(budgets).toBeGreaterThan(0);
  });

  it('states the figure counting settles, not a search lower bound', () => {
    // The one region a band application reasons about is the region it marks, and
    // that region's in-band figure is a number `exactRegionBandQuota` returns.
    for (const { schemaId, app, board } of SAMPLES) {
      if (schemaId !== 'A1_rowBand_regionBudget' && schemaId !== 'A2_colBand_regionBudget') continue;
      const bandType = schemaId.startsWith('A1') ? 'rowBand' : 'colBand';
      const indices = (app.params.rows ?? app.params.cols) as number[];
      const band = bandType === 'rowBand'
        ? { type: 'rowBand' as const, rows: indices, cells: [] as number[] }
        : { type: 'colBand' as const, cols: indices, cells: [] as number[] };
      const targetId = app.params.targetRegionId as number;
      const region = board.regions.find((entry) => entry.id === targetId)!;
      const exact = exactRegionBandQuota(board, region, band);
      expect(exact, `${schemaId} target quota is exact by counting`).not.toBeNull();
      const starsInBand = countStarsInUnit(board, getAllCellsOfRegionInBand(region, band, board));
      expect(exact!.quota - starsInBand).toBe(app.params.starsInBand);
    }
  });

  it('names only the cells it marks, in board coordinates', () => {
    for (const { schemaId, app, board } of SAMPLES) {
      const marked = new Set(marksOf(app).map((mark) => `${Math.floor(mark.cell / board.size)},${mark.cell % board.size}`));
      for (const claim of app.claims!) {
        const text = renderReason(claim.reason, claim, board);
        for (const label of cellLabelsOf(text)) {
          expect(marked.has(label), `${schemaId} names ${label} but marks ${[...marked].join(' ')}`).toBe(true);
        }
        // No schema-model label (`A7` for row 1, column 7) in user text.
        expect(text).not.toMatch(/\b[A-J](?:10|[1-9])\b/);
      }
    }
  });

  it('never names a region that does not contain the cell it marks', () => {
    // The screenshot's bug: the sentence said "region A must place exactly 2"
    // while the marked cell sat in region B, because the explanation lettered
    // regions by their position in a list instead of by their id. A sentence that
    // names its subject region has to name the region the marked cell is in.
    // (`saturation` names the band's other contributors instead; for those the
    // check is that the cell is in the band it names.)
    let namedSubjects = 0;
    for (const { schemaId, app, board } of SAMPLES) {
      const byLetter = new Map(board.regions.map((region) => [idToLetter(region.id), region.id]));
      for (const claim of app.claims!) {
        const reason = claim.reason;
        const owner = board.regions.find((region) => region.cells.includes(claim.cell))?.id;

        if (reason.kind === 'saturation') {
          const { band } = reason.budget;
          const row = Math.floor(claim.cell / board.size);
          const col = claim.cell % board.size;
          const inside = band.kind === 'rowBand' ? band.indices.includes(row) : band.indices.includes(col);
          expect(inside, `${schemaId} marks a cell outside the band it states`).toBe(true);
          expect(reason.budget.contributions.every((c) => c.region !== owner || c.stars >= 0)).toBe(true);
          continue;
        }

        if (reason.kind !== 'unitQuota' && reason.kind !== 'confinement') continue;
        const subject = reason.kind === 'unitQuota'
          ? (reason.unit.kind === 'region' ? reason.unit.index : undefined)
          : reason.region;
        if (subject === undefined) continue;
        namedSubjects += 1;
        expect(subject, `${schemaId} named region ${subject} for a cell in region ${owner}`).toBe(owner);
        const text = renderReason(reason, claim, board);
        const named = [...text.matchAll(/regions? ([A-J](?:, [A-J])*(?: and [A-J])?)/g)]
          .flatMap((match) => match[1].split(/, | and /))
          .map((letter) => byLetter.get(letter));
        expect(named, `${schemaId} text: ${text}`).toContain(owner);
      }
    }
    expect(namedSubjects).toBeGreaterThan(0);
  });

  it('never describes a cross as a star', () => {
    // `render.ts` prints "must all be stars" for a filled band whenever the claim
    // count equals the need, whatever the claim's value is. A schema that would
    // trip that states the target's own figure instead.
    for (const { schemaId, app, board } of SAMPLES) {
      for (const claim of app.claims!) {
        if (claim.value !== 'cross') continue;
        const text = renderReason(claim.reason, claim, board);
        expect(text, `${schemaId}: ${text}`).not.toMatch(/must all be stars|must be a star/);
      }
    }
  });

  it('no sentence states a zero contribution', () => {
    // Every rendered sentence that names a contribution must state at least one star.
    for (const { schemaId, app, board } of SAMPLES) {
      const text = renderClaims(app.claims!, board);
      expect(text, schemaId).not.toMatch(/\b0 remaining stars?\b/);
      expect(text, schemaId).not.toMatch(/all 0 of its stars/);
      expect(text, schemaId).not.toMatch(/\bcontributes 0 stars?\b/);
      expect(text, schemaId).not.toMatch(/\bcontains 0 stars?\b/);
    }
  });

  it('lists several regions with commas and "and", never "region A and region B"', () => {
    for (const { app, board } of SAMPLES) {
      const text = renderClaims(app.claims!, board);
      expect(text).not.toMatch(/region [A-J] and region [A-J]/);
    }
  });
});

describe('the sentence the recorded position produces', () => {
  const board = puzzleStateToBoardState(parsePuzzleString(RECORDED));

  async function sentenceFor(
    schema: { apply: (ctx: { state: BoardState }) => Promise<SchemaApplication[]> },
    params: Record<string, unknown>,
  ): Promise<string> {
    const apps = await schema.apply({ state: board });
    const app = apps.find((entry) =>
      Object.entries(params).every(([key, value]) => JSON.stringify(entry.params[key]) === JSON.stringify(value)));
    expect(app, `an application with ${JSON.stringify(params)}`).toBeDefined();
    return renderClaims(app!.claims!, board);
  }

  it('A1 hands row 8 to region F, with the band figure and the contribution', async () => {
    // Row 8 needs one more star, region F needs one more star there, and R8C3 is
    // its only candidate: the two figures are the whole argument.
    expect(await sentenceFor(A1Schema, { rows: [7, 8, 9], targetRegionId: 5 })).toBe(
      'rows 8–10 still need 2 stars (4 already placed there); '
      + 'region F still needs 1 star in rows 8–10; '
      + 'region J still needs 1 star in rows 8–10; '
      + 'so R8C3 must be a star.',
    );
  });

  it('A2 says the same thing from the column side', async () => {
    expect(await sentenceFor(A2Schema, { cols: [2], targetRegionId: 5 })).toBe(
      'column 3 still needs 1 star (1 already placed there); '
      + 'region F still needs 1 star in column 3, 1 already placed; '
      + 'so R8C3 must be a star.',
    );
  });

  it('B1 names the region that must place the star', async () => {
    expect(await sentenceFor(B1Schema, { rows: [6, 7, 8, 9], targetRegionId: 5 })).toBe(
      'rows 7–10 still need 2 stars (6 already placed there); '
      + 'region F still needs 1 star in rows 7–10; '
      + 'region J still needs 1 star in rows 7–10; '
      + 'so R8C3 must be a star.',
    );
  });

  it('says a cell is a cross when its region has no star left to spend in the band', async () => {
    // Region G must place nothing in columns 1–3, so its one empty cell there is a
    // cross. `saturation` would print "must all be stars" here (the cell count
    // equals the band's one remaining star), so the claim states the region's
    // in-band figure: it cannot place a star in this band.
    //
    // It used to say "region G already has all 1 of its star", built from the
    // stars the region has *in the band* and rendered as its whole placed count.
    // That is only true when the region sits wholly inside the band; on a corpus
    // position where the region held 2 stars the sentence claimed 1, and `recheck`
    // refused the hint. The new sentence is the rule's actual premise.
    expect(await sentenceFor(B2Schema, { cols: [0, 1, 2], targetRegionId: 6 })).toBe(
      'region G cannot place a star in columns 1–3, so R9C3 must be a cross.',
    );
  });

  it('D2 states the confinement it counted, and marks both cells', async () => {
    const first = puzzleStateToBoardState(stateWithMarks());
    const apps = await D2Schema.apply({ state: first });
    const app = apps.find((entry) => entry.params.regionId === 2 && entry.params.bandType === 'rowBand' && JSON.stringify(entry.params.band) === '[0]');
    expect(app).toBeDefined();
    expect(marksOf(app!).map((mark) => mark.cell)).toEqual([7, 8]);
    // One sentence for the set: both claims render the same sentence, which
    // names the region, its need, the band and both cells.
    expect(renderClaims(app!.claims!, first)).toBe(
      'region C still needs 2 stars in row 1; everything that region can still place sits in row 1, so R1C8 and R1C9 must both be stars.',
    );
  });

  it('keeps the band highlight the narrative can still derive', async () => {
    // Claims carry cells; the strip itself is only in the sentence. The runtime
    // builds highlights from claim cells, so the cells are what must be there.
    const apps = await A1Schema.apply({ state: board });
    const app = apps.find((entry) => JSON.stringify(entry.params.rows) === '[7,8,9]' && entry.params.targetRegionId === 5);
    const narrative = buildSchemaNarrative(app!, parsePuzzleString(RECORDED));
    expect(narrative.baseHighlights?.cells).toEqual([{ row: 7, col: 2 }]);
  });
});
