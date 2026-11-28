# Open defect pinned by `entanglementPatternUserBoardSoundness.test.ts`

The file is red on purpose. Both of its tests fail today.

## Board

The 10x10 board the user supplied after reporting a faulty hint, plus the
completed puzzle they supplied for the same board. Both are rule-clean:
`validateState` returns `[]` and `getRuleViolations` returns empty maps, so the
completed board is a valid witness solution.

## Failure

`findEntanglementPatternHint` returns pattern `[161030]`, `place-cross`, with six
result cells:

    (3,5) (7,4) (3,5) (8,3) (8,3) (7,5)

Two problems:

1. `(8,3)` is a **star** in the witness solution (region 6 has its stars at
   `(6,5)` and `(8,3)`). Forcing it empty is unsound: a valid solution exists
   with a star there.
2. `(3,5)` and `(8,3)` each appear twice in `resultCells`.

## History

Two throwaway scripts, `tests/debugPatternMatchingUserPuzzle.test.ts` and
`tests/debugExactUserPuzzle.test.ts` (both removed in the test-cleanup pass),
reported the same symptom for the pattern that was in play then, `[39220f]`: it
required `candidate_on_outer_ring` (row 1 or 8, column 1 or 8) and matched a
candidate that was not on that ring. That pattern id no longer matches;
`[161030]` does, and it is unsound for a different reason.

## Gate

`npx vitest run tests/regressions/entanglementPatternUserBoardSoundness.test.ts`

When both tests pass, delete this note.
