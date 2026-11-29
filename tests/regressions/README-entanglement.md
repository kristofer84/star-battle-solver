# Fixed: entanglement pattern forced a cross on a solution star

`entanglementPatternUserBoardSoundness.test.ts` used to be red. Both tests pass now.
The rule lives in `src/logic/schemas/schemas/G29_entanglementPatterns.ts` since the
entanglement patterns became a schema (`specs/schema-engine.md` §3, tier 3); the
former `techniques/entanglementPatterns.ts` is gone.

## What was wrong

`findEntanglementPatternHint` returned pattern `[161030]` as `place-cross` with six
result cells, `(3,5) (7,4) (3,5) (8,3) (8,3) (7,5)`:

1. `(8,3)` is a star in the user's completed board, which is rule-clean, so forcing
   it empty was unsound.
2. `(3,5)` and `(8,3)` were each listed twice.

The pattern itself is mined from other boards and translated onto this one with a D4
transform plus an offset (`src/logic/entanglements/matcher.ts`). Its forced-empty set
was derived under constraints (`allStarsInLeftHalf`,
`has_empty_on_col_board_size_minus_1`) that are board-absolute, so a translated match
can point at a cell that is legal here.

## Fix

- `matcher.ts`: `applyTripleRule`, `applyConstrainedRule` and `applyPairPattern` drop
  duplicate cells before returning.
- `src/logic/verification/forceVerifier.ts`: before a pattern hint reaches the user,
  each candidate cell is checked with `countSolutions` on the opposite assumption,
  under a per-cell and a total budget. Only `count === 0 && !timedOut && !capped`
  survives, so a slow board loses cells rather than gaining wrong ones.
- The schema (`G29_entanglementPatterns`) runs every candidate set of every mined
  rule through that filter, drops a rule whose whole set is dropped, and emits only
  the cells that survived as `forceEmpty` deductions. The filter is the schema's own
  gate, on the verifier's default budget; it is not relaxed, and the runtime's
  verifier then re-checks the first cell it emits from the shared cache.

On the board above the application is now `(3,5) (7,4) (7,5)`.

## Gate

`npx vitest run tests/regressions/entanglementPatternUserBoardSoundness.test.ts`
