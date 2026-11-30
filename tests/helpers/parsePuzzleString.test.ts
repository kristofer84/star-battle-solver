import { describe, expect, it } from 'vitest';
import { parsePuzzleString } from './parsePuzzleString';

describe('parsePuzzleString', () => {
  it('reads regions and the s/x marks from one grid', () => {
    const grid = [
      '0x 0x 1s 1 2 2 3 3 4 4',
      '0 0 1 1x 2 2 3 3 4 4',
      '0 0 1 1 2x 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
      '0 0 1 1 2 2 3 3 4 4',
    ].join('\n');

    const state = parsePuzzleString(grid);

    expect(state.def.size).toBe(10);
    expect(state.def.starsPerUnit).toBe(2);
    expect(state.def.regions[0]).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    expect(state.cells[0][0]).toBe('cross');
    expect(state.cells[0][2]).toBe('star');
    expect(state.cells[1][3]).toBe('cross');
    expect(state.cells[2][4]).toBe('cross');
    expect(state.cells[9][9]).toBe('empty');
  });

  it('rejects a short row and a malformed cell', () => {
    const shortRow = Array.from({ length: 10 }, () => '0 0 0 0 0 0 0 0 0').join('\n');
    expect(() => parsePuzzleString(shortRow)).toThrow(/row 0 has 9 cells/);

    const badCell = Array.from({ length: 10 }, () => '0 0 0 0 0 0 0 0 0 q').join('\n');
    expect(() => parsePuzzleString(badCell)).toThrow(/bad cell at \(0,9\)/);

    expect(() => parsePuzzleString('0 0 0')).toThrow(/expected 10 rows/);
  });
});
