/**
 * The published example board, shared by the tests that walk it.
 *
 * Region labelling: the blob at the top left is region 10 here, because that is
 * how the older test files (`example.md`) wrote it. `tests/testBoard.ts` holds
 * the same layout as TEST_REGIONS with 0 in those cells. The two differ only in
 * the label, which is arbitrary: region ids are opaque numbers.
 *
 * Before this module the array was copied into 15 test files, so a fixture
 * change was 15 edits (review P2-10).
 */

export const EXAMPLE_REGIONS: number[][] = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

/**
 * The solution printed in example.md, row by row:
 * row 0: 3, 6; row 1: 1, 8; row 2: 3, 5; row 3: 0, 9; row 4: 4, 6;
 * row 5: 2, 8; row 6: 0, 5; row 7: 2, 7; row 8: 4, 9; row 9: 1, 7.
 */
export const EXAMPLE_SOLUTION_STARS: Array<[number, number]> = [
  [0, 3], [0, 6],
  [1, 1], [1, 8],
  [2, 3], [2, 5],
  [3, 0], [3, 9],
  [4, 4], [4, 6],
  [5, 2], [5, 8],
  [6, 0], [6, 5],
  [7, 2], [7, 7],
  [8, 4], [8, 9],
  [9, 1], [9, 7],
];
