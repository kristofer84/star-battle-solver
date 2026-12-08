# Archive: one-off instruction files

These were written as prompts or step-by-step implementation orders for a coding agent, not as
living documentation. `specs/design.md`, `specs/requirements.md`, `specs/tasks.md`,
`specs/schema-engine.md` and `specs/product-review-2026-11.md` stay in `specs/`; this folder is
for finished or superseded instructions. Nothing here is maintained, and file paths quoted inside
these files may not exist any more.

| File | What it was | Still accurate? |
|---|---|---|
| `pattern_technique_refactor_instructions.md` | Order to route The M, Kissing Ls, Pressured Ts and other pattern techniques through the shared squeeze legality helpers. | Partly. The helpers exist (`src/logic/constraints/placement.ts`) and `theM.ts`/`kissingLs.ts` import `isValidStarPlacement`, but its `src/logic/techniques/patterns` path does not exist. Not a reference. |
| `schema_squeeze_refactor_instructions.md` | Order to extract squeeze legality into shared helpers so `C2_specificCase.test.ts` would pass. | Partly. `isValidStarPlacement` and `canPlaceAllStarsSimultaneously` landed in `src/logic/constraints/placement.ts`; the test it names is not in `tests/`. |
| `star-battle-refactor-spec.md` | Step-by-step spec for the C2 row-band cage logic and the `C2_specificCase` scenario. | Stale. That test does not exist; the schema port table in `specs/schema-engine.md` is the current statement of intent. `C2Schema` remains at `src/logic/schemas/schemas/C2_cagesRegionQuota.ts`. |
| `n-rooks-implementation-guide.md` | Guide to rewrite N Rooks onto the 5x5 grid of 2x2 blocks instead of individual cells. | Applied. `src/logic/techniques/nRooks.ts` works in block coordinates (`blockId`, `cellsInBlock`). Historical record of why the block model won. |
| `corrected-n-rooks-implementation.md` | Follow-up fix guide: the invariant is one empty block per block row and per block column. | Applied, same target as the guide above. Superseded by the code. |
| `schema_based_hints_best_solution.md` | Plan to make schema hints sound by treating them as proposals verified against `countSolutions`. | Implemented. `src/logic/schemas/verification/schemaHintVerifier.ts` is called from `src/logic/techniques/schemaBased.ts`. |
| `plan_deduction_tracking.md` | Plan for a deduction pool: techniques return hints or partial facts, and a main thread combines them. | Implemented, then superseded. The deduction vocabulary lives in `src/logic/schemas/deductionBridge.ts` and `src/types/deductions.ts`, and the resolver is the schema engine rather than a separate main thread. Kept as the record of why the vocabulary is a union. |
| `stats_feature.md` | Feature request for a stats/constraints layer plus subset constraint squeeze. | Not current. `src/logic/stats.ts` does not exist; the rules moved into the schema engine. |
| `stats_feature_2.md` | Follow-up request: block constraints with `minStars > 0`. | Not current, same reason as above. |
| `stats_feature_3.md` | Follow-up request: forced 2x2 block constraints in `stats.ts`, phrased as a prompt to a code bot. | Not current, same reason as above. |
