import { describe, it, expect } from 'vitest';
import {
  commonDeductions,
  deadHypothesisDeductions,
  deductionKey,
} from '../src/logic/schemas/branchResolver';
import { isBranchSchema } from '../src/logic/schemas/types';
import type {
  BranchSchema,
  Schema,
  SchemaApplication,
  SchemaBranch,
} from '../src/logic/schemas/types';
import type { CellId } from '../src/logic/schemas/model/types';
import type { Deduction, SchemaDeduction } from '../src/logic/schemas/types';
import type { CaseFailure } from '../src/logic/schemas/explanation/claims';

const star = (cell: CellId): Deduction => ({ cell, type: 'forceStar' });
const cross = (cell: CellId): Deduction => ({ cell, type: 'forceEmpty' });

/**
 * A dead-case reason. The resolvers only read that one exists, so the fixtures
 * carry the counted verdict rather than a propagation contradiction.
 */
const dead: CaseFailure = { kind: 'noCompletion' };

describe('commonDeductions', () => {
  it('returns the deduction shared by two surviving branches', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(1), cross(2)] },
      { hypothesis: [star(5)], forced: [cross(1), cross(3)] },
    ];

    expect(commonDeductions(branches)).toEqual([cross(1)]);
  });

  it('returns the deduction shared by three surviving branches', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(9), star(2)] },
      { hypothesis: [star(5)], forced: [cross(9), star(4)] },
      { hypothesis: [star(7)], forced: [cross(9), star(6)] },
    ];

    expect(commonDeductions(branches)).toEqual([cross(9)]);
  });

  it('does not return a deduction present in only two of three branches', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(9), cross(1)] },
      { hypothesis: [star(5)], forced: [cross(9), cross(1)] },
      { hypothesis: [star(7)], forced: [cross(9), cross(2)] },
    ];

    expect(commonDeductions(branches)).toEqual([cross(9)]);
  });

  it('returns [] when every branch is dead', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [], contradiction: dead },
      { hypothesis: [star(5)], forced: [], contradiction: dead },
    ];

    expect(commonDeductions(branches)).toEqual([]);
  });

  it('returns [] when fewer than two branches survive', () => {
    expect(commonDeductions([])).toEqual([]);

    const oneSurvivor: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(1)] },
      { hypothesis: [star(5)], forced: [], contradiction: dead },
    ];
    expect(commonDeductions(oneSurvivor)).toEqual([]);
  });

  it('ignores forced facts that only appear in dead branches', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(1)] },
      { hypothesis: [star(5)], forced: [cross(1)] },
      { hypothesis: [star(7)], forced: [cross(1), cross(2)], contradiction: dead },
    ];

    expect(commonDeductions(branches)).toEqual([cross(1)]);
  });

  it('deduplicates the same deduction expressed twice in the shared list', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(1), cross(1), cross(2)] },
      { hypothesis: [star(5)], forced: [cross(1), cross(2), cross(1)] },
    ];

    expect(commonDeductions(branches)).toEqual([cross(1), cross(2)]);
  });
});

describe('deadHypothesisDeductions', () => {
  it('negates a dead cell hypothesis that no surviving branch allows', () => {
    const branches: SchemaBranch[] = [
      {
        hypothesis: [star(0)],
        forced: [cross(1)],
        contradiction: dead,
      },
      { hypothesis: [star(5)], forced: [cross(1)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([cross(0)]);
  });

  it('negates a dead forceEmpty hypothesis back to forceStar', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [cross(3)], forced: [], contradiction: dead },
      { hypothesis: [star(4)], forced: [cross(5)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([star(3)]);
  });

  it('does not negate a hypothesis that some surviving branch also assumes', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [], contradiction: dead },
      { hypothesis: [star(0)], forced: [cross(1)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([]);
  });

  it('skips a dead hypothesis of a non-cell kind', () => {
    const blockHypothesis: SchemaDeduction = { kind: 'block', topLeft: 0, maxStars: 1 };
    const areaHypothesis: SchemaDeduction = {
      kind: 'area',
      areaType: 'region',
      areaId: 0,
      candidates: [0, 1, 10, 11],
      minStars: 2,
    };
    const branches: SchemaBranch[] = [
      {
        hypothesis: [blockHypothesis, areaHypothesis],
        forced: [],
        contradiction: dead,
      },
      { hypothesis: [star(9)], forced: [cross(8)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([]);
  });

  it('keeps the cell negations when a dead branch mixes kinds', () => {
    const blockHypothesis: SchemaDeduction = { kind: 'block', topLeft: 0, maxStars: 1 };
    const branches: SchemaBranch[] = [
      {
        hypothesis: [blockHypothesis, cross(6)],
        forced: [],
        contradiction: dead,
      },
      { hypothesis: [star(9)], forced: [cross(8)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([star(6)]);
  });

  it('deduplicates the negation of the same dead hypothesis in several branches', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(2)], forced: [], contradiction: dead },
      { hypothesis: [star(2)], forced: [], contradiction: dead },
      { hypothesis: [star(9)], forced: [cross(8)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([cross(2)]);
  });

  it('returns [] when every branch survives', () => {
    const branches: SchemaBranch[] = [
      { hypothesis: [star(0)], forced: [cross(1)] },
      { hypothesis: [star(5)], forced: [cross(6)] },
    ];

    expect(deadHypothesisDeductions(branches)).toEqual([]);
  });
});

describe('deductionKey', () => {
  it('does not collide between kinds and ignores list order', () => {
    const keys = new Set([
      deductionKey(star(0)),
      deductionKey({ kind: 'block', topLeft: 0 }),
      deductionKey({ kind: 'area', areaType: 'row', areaId: 0, candidates: [0] }),
      deductionKey({ kind: 'exclusive-set', cells: [0], starsRequired: 1 }),
      deductionKey({ kind: 'area-relation', areas: [], totalStars: 0 }),
    ]);

    expect(keys.size).toBe(5);
    expect(deductionKey(star(0))).not.toBe(deductionKey(cross(0)));

    const ordered = deductionKey({
      kind: 'area',
      areaType: 'column',
      areaId: 3,
      candidates: [13, 3, 23],
    });
    const reordered = deductionKey({
      kind: 'area',
      areaType: 'column',
      areaId: 3,
      candidates: [3, 23, 13],
    });
    expect(ordered).toBe(reordered);
  });
});

describe('isBranchSchema', () => {
  it('recognises the branch shape and rejects a plain schema', () => {
    const plain: Schema = {
      id: 'plain',
      kind: 'core',
      priority: 1,
      tier: 1,
      apply: async (): Promise<SchemaApplication[]> => [],
    };
    const branchy: BranchSchema = {
      ...plain,
      id: 'branchy',
      branch: async (): Promise<SchemaBranch[]> => [],
    };

    expect(isBranchSchema(plain)).toBe(false);
    expect(isBranchSchema(branchy)).toBe(true);
  });
});
