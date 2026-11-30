# Schema engine: target state and migration

Decision (2026-11): the schema engine becomes the engine. Every technique ends up
expressed as a schema, and the technique files under `src/logic/techniques/` either
become schemas or disappear. This document is the contract and the order of work.
It exists so that each port can be reviewed against one written target instead of
inventing a slightly different one.

Context: `specs/product-review-2026-11.md` P1-13, theme D. Today there are two
solvers. `src/logic/schemas` (39 files, 6669 lines, 20 registered schemas) has its own
board model (`CellId` + `CellState` enum), its own deduction type (cell only), a
template-rendered explanation, and a verifier that checks applications against
`countSolutions`. `src/logic/techniques` (39 files, ~24k lines) emits five deduction
kinds and `src/logic/mainSolver.ts` resolves them through eight strategies.

## 1. What "the engine" means

One pipeline:

1. **Schemas** are the only source of deductions. Each is one rule over the board,
   with a priority, a tier, and an explanation instance.
2. **A deduction pool** accumulates what schemas emit, in the canonical vocabulary of
   `src/types/deductions.ts` (cell, block, area, exclusive-set, area-relation).
3. **One resolver** turns pool contents into a hint. `mainSolver.ts` keeps this role.
   It loses its own rule implementations (`resolveAreaDeductions`,
   `resolveBlockDeductions`, `trySaturationHint` and friends move into schemas).
4. **One verifier** checks a proposed hint before it is shown, using
   `countSolutions` under a budget. It already exists
   (`schemas/verification/schemaHintVerifier.ts`) and is now also used by
   `src/logic/verification/forceVerifier.ts` for pattern hints.
5. **One explanation shape**: the structured `ExplanationInstance` from a schema is
   rendered by `schemas/explanations/templates.ts`. Technique prose that is better
   than the template is moved into the template, not kept beside it.

Techniques that are searches rather than rules (`by-a-thread`, `at-sea`,
`entanglement`, `entanglement-patterns`, `forcing-chains`, `line-case-split`) need a
branch-capable schema shape; they are the last tier, not the first.

## 2. Contract changes (blocking, do these first)

### 2.1 Deduction vocabulary

`src/logic/schemas/types.ts` currently has:

```ts
export type DeductionType = 'forceStar' | 'forceEmpty';
export interface Deduction { cell: CellId; type: DeductionType }
```

Replace with a union that carries the same information the technique deductions do,
in `CellId` space:

```ts
export type SchemaDeduction =
  | { kind: 'cell'; cell: CellId; type: 'forceStar' | 'forceEmpty' }
  | { kind: 'block'; topLeft: CellId; starsRequired?: number; minStars?: number; maxStars?: number }
  | { kind: 'area'; areaType: 'row' | 'column' | 'region'; areaId: number; candidates: CellId[]; starsRequired?: number; minStars?: number; maxStars?: number }
  | { kind: 'exclusive-set'; cells: CellId[]; starsRequired: number }
  | { kind: 'area-relation'; areas: Array<{ areaType: 'row' | 'column' | 'region'; areaId: number; candidates: CellId[] }>; totalStars: number };
```

`schemaApplicationToHint` in `runtime.ts` maps each variant into the canonical
`Deduction` (`src/types/deductions.ts`) so `mainSolver` sees one vocabulary. The four
existing `as any` casts in `runtime.ts` (lines 67, 73, 114, 120) go away in the same
change; if one is still needed, the contract is not finished.

### 2.2 Tier and guide section on `Schema`

```ts
export interface Schema {
  id: string;
  kind: SchemaKind;
  priority: number;
  /** 1..5, matching the sections of TECHNIQUES.md. */
  tier: number;
  apply(ctx: SchemaContext): Promise<SchemaApplication[]>;
}
```

Ordering becomes `tier`, then `priority`. `TECHNIQUES.md` already carries the tiers
for the current techniques; the registry entries must agree with it, and a test
asserts the two lists have the same ids in the same order (replaces the triplicated
36-id assertions, P2-16).

### 2.3 Branch shape

```ts
export interface BranchSchema extends Schema {
  /** Enumerate the placements of a unit and report what every one of them forces. */
  branch(ctx: SchemaContext): Promise<SchemaBranchResult[]>;
}
export interface SchemaBranchResult {
  hypothesis: SchemaDeduction[];       // the case being assumed
  forced: SchemaDeduction[];           // deductions that hold in this case
  contradiction?: string;              // why this case dies, if it does
}
```

Two consumers: cross-case intersection (a deduction that appears in every surviving
case becomes a plain deduction) and dead-case elimination (a hypothesis that only
appears in dead cases yields its negation). `lineCaseSplit` and `forcingChains` are
the existing implementations of exactly this; they become the first two branch
schemas and `src/logic/propagation.ts` becomes their shared propagation kernel.

## 3. Port order

Each port is one commit. A port is done when:

- the rule lives in `src/logic/schemas/schemas/<X>.ts` with a `tier` and `priority`,
- the old `src/logic/techniques/<x>.ts` file is deleted in the same commit,
- `techniques.ts` no longer lists it as a technique and no other file imports it,
- the hint set on the corpus below is identical or strictly better, and
- `tests/regressions/` stays green.

Corpus for "identical or better": `tests/puzzles.ts` (real boards), the example board
in `tests/testExampleBoard.test.ts`, and the twelve states in
`tests/regressions/`. Record the hint sequence (technique id + cells) for each state
before and after the port; store it as a fixture under `tests/schemaPorts/`.

Tier 1, counting rules that already have schema machinery (do first):

| Technique | Target schema | Note |
|---|---|---|
| `two-by-two` | `G1_blockSingleStar` | block deduction with `maxStars`, already a schema helper |
| `exact-fill` | `G2_unitExactFill` | cell deductions from quota; A1/A2 overlap, merge not duplicate |
| `saturation` | delete | duplicate of `trivial-marks`; P1-8 already removes it |
| `locked-line` | `G3_lockedLine` | area-relation over two units |
| `adjacent-row-col` | `G4_adjacentUnits` | area-relation |
| `undercounting`, `overcounting` | `G5_undercount`, `G6_overcount` | the disabled `finned-counts` body shared this code; it was deleted, so the ground is G5/G6 with an exception set |

Tier 2, projections and set logic:

`forced-placement`, `exclusion`, `pressured-exclusion`, `adjacent-exclusion`,
`squeeze`, `set-differentials`, `composite-shapes`,
`band-block-deficit`, `region-candidates`, `cross-pressure`, `cross-empty-patterns`,
`simple-shapes`, `square-counting`, `n-rooks`, `the-m`, `kissing-ls`,
`pressured-ts`, `shared-row-column`.

(`finned-counts` was in this tier. It is not implemented: the registered body returned
`null` and was deleted; any future finned count is a variant of `G5`/`G6`.)

Tier 3, branch and search (needs 2.3):

`line-case-split`, `forcing-chains`, `by-a-thread`, `at-sea`, `by-a-thread-at-sea`,
`entanglement`, `entanglement-patterns`, `locked-outside-footprint`.

Tier 4, cleanup:

- Delete `mainSolver`'s per-kind resolvers that schemas now cover; keep one resolver.
- Delete `findHint` from the technique interface once no technique files remain.
- Delete the schema `BoardState` conversion shim only if the last port lands; until
  then it stays and is documented as the boundary (see P1-14).

## 4. Rules that keep the migration honest

- No behaviour changes hidden inside a port. If a port fixes a wrong hint, that is a
  separate commit with the state that shows it.
- No port may increase the hint search time by more than 20% on the corpus. Measure
  with `pnpm run benchmark` before and after and put both numbers in the commit body.
- Delete, do not deprecate. Two implementations of one rule is the problem this
  migration exists to remove; a compatibility shim doubles it.
- Every schema gets at least two tests: one state where it fires with exact cells,
  one where it must not fire.
- The verifier runs on every schema hint in the corpus test, so a soundness bug
  fails the port rather than reaching the app.

## 5. Explicitly out of scope

- Porting `src/logic/patterns` and `src/logic/entanglements` data loaders. They stay
  as data sources; only their matchers become schemas.
- Unifying `CellId` and `Coords` across the whole codebase. The conversion stays at
  the schema boundary until tier 4.
- Rewriting the explanation templates to prose-rich text. That is P1-2.

---

## 6. Status (2026-11-29)

Done. The registry holds `schema-based` (the engine entry) and one disabled row; every rule
that was a technique is a schema, `G1` to `G35`.

- §2.1 deduction union and `deductionBridge.ts`: done.
- §2.2 `Schema.tier`, tier-then-priority ordering: done.
- §2.3 `SchemaBranch`, `BranchSchema`, `branchResolver.ts`: done. The contract gap found during
  the by-a-thread port (a schema may not count solutions, so "this case has exactly one
  completion" had nowhere to live) was closed in the verifier layer, not the schema layer:
  `src/logic/schemas/verification/branchCompletion.ts` asks the counter and reports a verdict,
  and the runtime branch pass consumes it. See its tests and `tests/branchUniqueness.test.ts`.
- Ports: `G1`-`G35`. Four port groups reported a missing capability and each was closed rather
  than papered over: the wider deduction kinds (`G3`), tiering (`G5`/`G6` folding
  `partial-overcounting`), the cell-only forwarding bug that briefly blinded the resolver
  (`G35`), and the branch completion verdict (`G16`).

Consequences worth keeping: `square-counting`'s abuse of the block field is gone, so
`deductionUtils` and `mainSolver` no longer branch on technique id to read `bRow`/`bCol`;
`techniques.ts` holds two rows; and the cost of one hint moved inside `schema-based`, which
`9dfb45a` brought from 2.5s to 2.3ms per moving position.

Remaining, and deliberately not part of the migration: P1-6 (helper duplication), P1-14 (the
logic layer still importing the store and the DOM), and the P2 rows in the product review.
