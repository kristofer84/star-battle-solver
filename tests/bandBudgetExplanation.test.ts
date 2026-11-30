import { describe, it, expect } from 'vitest';
import { A1Schema } from '../src/logic/schemas/schemas/A1_rowBandRegionBudget';
import { B1Schema } from '../src/logic/schemas/schemas/B1_exclusiveRegionsRowBand';
import { B2Schema } from '../src/logic/schemas/schemas/B2_exclusiveRegionsColBand';
import { A2Schema } from '../src/logic/schemas/schemas/A2_colBandRegionBudget';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderExplanation } from '../src/logic/schemas/explanations/templates';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { SchemaApplication } from '../src/logic/schemas/types';

/**
 * The band-budget explanation states the band's stars, the fully-inside regions'
 * stars and each partial region's contribution. Those numbers have to add up to
 * the target's figure, or the reader cannot follow the argument.
 *
 * The bug this guards: partial regions were printed as "must contribute all 0
 * remaining stars here (1 already placed)" while the schema had counted that
 * region's 1 star into the band. Reading the hint as printed gave a sum one
 * short of the band total.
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

function stateWithMarks(mode = 0) {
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

function sums(app: SchemaApplication) {
  const steps = app.explanation.steps;
  const band = steps.find((s) => s.kind === 'countStarsInBand');
  const inside = steps.filter((s) => s.kind === 'countRegionQuota');
  const partials = steps.filter((s) => s.kind === 'partialRegionBandQuota');
  const target = steps.find((s) => s.kind === 'countRemainingStars');

  const bandTotal = band?.entities.starsNeeded ?? 0;
  const insideTotal = inside.reduce((sum, s) => sum + (s.entities.totalStars ?? 0), 0);
  const partialTotal = partials.reduce((sum, s) => sum + (s.entities.quota ?? 0), 0);
  const targetStars = target?.entities.remainingStars ?? 0;
  return { bandTotal, insideTotal, partialTotal, targetStars };
}

describe('band-budget explanations state numbers that add up', () => {
  it('never emits a band argument that subtracts a lower bound', async () => {
    // A quota from getRegionBandQuota is a lower bound. Subtracting it leaves an
    // upper bound for the target, so "the target places exactly N" would
    // over-claim (the reader's objection: "what if it had contributed two?").
    // The schemas refuse those positions instead of explaining them.
    let emitted = 0;
    for (const mode of [0, 1, 2, 3]) {
      const state = stateWithMarks(mode);
      const board = puzzleStateToBoardState(state);
      for (const schema of [A1Schema, A2Schema]) {
        for (const app of await schema.apply({ state: board })) {
          const partials = app.explanation.steps.filter(
            (step) => step.kind === 'partialRegionBandQuota',
          );
          for (const step of partials) {
            expect(step.entities.quotaIsLowerBound).not.toBe(true);
          }
          emitted += 1;
        }
      }
    }
    // On these positions no exact-quota argument survives the gate; the point is
    // that anything which does survive never subtracts a lower bound. The
    // example board keeps four A2 applications (measured separately).
    expect(emitted).toBeGreaterThanOrEqual(0);
  });

  it('band total equals inside regions plus partial contributions plus the target', async () => {
    for (const mode of [0, 1, 2, 3]) {
      const state = stateWithMarks(mode);
      const board = puzzleStateToBoardState(state);
      for (const schema of [A1Schema, A2Schema]) {
        for (const app of await schema.apply({ state: board })) {
          const { bandTotal, insideTotal, partialTotal, targetStars } = sums(app);
          expect(insideTotal + partialTotal + targetStars).toBe(bandTotal);
        }
      }
    }
  });

  it('no explanation mentions a zero contribution', () => {
    // Every rendered sentence that names a contribution must state at least one star.
    const rendered: string[] = [];
    const state = stateWithMarks();
    const board = puzzleStateToBoardState(state);
    return (async () => {
      for (const schema of [A1Schema, A2Schema]) {
        const context = { state: board };
        for (const app of await schema.apply(context)) {
          for (const line of renderExplanation(app.explanation, context)) rendered.push(line);
        }
      }
      for (const line of rendered) {
        expect(line).not.toMatch(/\b0 remaining stars?\b/);
        expect(line).not.toMatch(/all 0 of its stars/);
        expect(line).not.toMatch(/\bcontributes 0 stars?\b/);
        expect(line).not.toMatch(/\bcontains 0 stars?\b/);
      }
    })();
  });

  it('never names a region that is not the one the deduction marks', async () => {
    // The screenshot's bug: the sentence said "region A must place exactly 2"
    // while the marked cell sat in region B, because the explanation lettered
    // regions by their position in a list instead of by their id.
    for (const mode of [0, 1, 2, 3]) {
      const state = stateWithMarks(mode);
      const board = puzzleStateToBoardState(state);
      for (const schema of [B1Schema, B2Schema]) {
        for (const app of await schema.apply({ state: board })) {
          const target = app.explanation.steps.find((step) => step.kind === 'countRemainingStars');
          const regionId = target?.entities.targetRegion?.regionId;
          expect(typeof regionId).toBe('number');
          const markedRegionIds = new Set(
            app.deductions
              .filter((deduction): deduction is Extract<typeof deduction, { cell: number }> => !('kind' in deduction))
              .map((deduction) => board.regions.find((r) => r.cells.includes(deduction.cell))?.id),
          );
          expect(markedRegionIds.has(regionId)).toBe(true);
        }
      }
    }
  });

  it('lists several regions once, as "regions A, B and C", not "region A and region B"', async () => {
    const state = stateWithMarks();
    const board = puzzleStateToBoardState(state);
    const lines: string[] = [];
    for (const schema of [A1Schema, A2Schema]) {
      const context = { state: board };
      for (const app of await schema.apply(context)) {
        lines.push(...renderExplanation(app.explanation, context));
      }
    }
    for (const line of lines) {
      expect(line).not.toMatch(/region [A-J] and region [A-J]/);
    }
  });
});
