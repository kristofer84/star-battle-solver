import { describe, it, expect } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { toCanonicalDeduction, toCanonicalDeductions } from '../src/logic/schemas/deductionBridge';
import type { SchemaDeduction } from '../src/logic/schemas/types';

const REGIONS = Array.from({ length: 10 }, (_, r) => new Array(10).fill(Math.floor(r / 2)));
const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: REGIONS });
const id = (row: number, col: number) => row * 10 + col;

describe('schema deduction bridge', () => {
  it('maps a cell deduction to row/col and keeps the technique', () => {
    const out = toCanonicalDeduction({ cell: id(3, 7), type: 'forceStar' }, state, 'schema-based');
    expect(out).toEqual({ kind: 'cell', cell: { row: 3, col: 7 }, type: 'forceStar', technique: 'schema-based' });
  });

  it('drops a cell deduction outside the board', () => {
    expect(toCanonicalDeduction({ cell: 999, type: 'forceEmpty' }, state, 'schema-based')).toBeNull();
  });

  it('converts a block addressed by top-left cell id into block indices', () => {
    const out = toCanonicalDeduction({ kind: 'block', topLeft: id(4, 6), maxStars: 1 }, state, 'schema-based');
    expect(out).toMatchObject({ kind: 'block', block: { bRow: 2, bCol: 3 }, maxStars: 1 });
  });

  it('converts an area bound and keeps its candidate cells', () => {
    const out = toCanonicalDeduction(
      { kind: 'area', areaType: 'row', areaId: 3, candidates: [id(3, 8), id(3, 9)], minStars: 1 },
      state,
      'schema-based',
    );
    expect(out).toMatchObject({
      kind: 'area',
      areaType: 'row',
      areaId: 3,
      candidateCells: [{ row: 3, col: 8 }, { row: 3, col: 9 }],
      minStars: 1,
    });
  });

  it('converts an exclusive set and an area relation', () => {
    const set = toCanonicalDeduction(
      { kind: 'exclusive-set', cells: [id(0, 0), id(0, 1)], starsRequired: 1 },
      state,
      'schema-based',
    );
    expect(set).toMatchObject({ kind: 'exclusive-set', starsRequired: 1 });
    if (set?.kind !== 'exclusive-set') return;
    expect(set.cells).toHaveLength(2);

    const relation = toCanonicalDeduction(
      {
        kind: 'area-relation',
        areas: [
          { areaType: 'row', areaId: 0, candidates: [id(0, 0)] },
          { areaType: 'region', areaId: 2, candidates: [id(0, 1)] },
        ],
        totalStars: 1,
      },
      state,
      'schema-based',
    );
    expect(relation).toMatchObject({ kind: 'area-relation', totalStars: 1 });
  });

  it('drops a deduction whose cells all fall outside the board', () => {
    const outside: SchemaDeduction = { kind: 'area', areaType: 'row', areaId: 0, candidates: [12345] };
    expect(toCanonicalDeduction(outside, state, 'schema-based')).toBeNull();
  });

  it('converts a batch and keeps order', () => {
    const out = toCanonicalDeductions(
      [
        { cell: id(1, 1), type: 'forceEmpty' },
        { kind: 'exclusive-set', cells: [id(2, 2)], starsRequired: 1 },
      ],
      state,
      'schema-based',
    );
    expect(out.map((d) => d.kind)).toEqual(['cell', 'exclusive-set']);
  });
});
