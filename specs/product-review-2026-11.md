# Star Battle solver: product review, November 2026

Five reviews (explanations, architecture, solver, UX, tests and operations) over the current
`main`. This document is the plan of record for the next few weeks. It keeps the findings that
change what a user sees or what a contributor can safely change, groups them into themes, and
puts a sequence on them.

Line references are to `main` as reviewed. Measurements quoted from a reviewer's machine are
marked **unverified** unless I re-ran or re-read them; they are single runs, not benchmarks.

---

## 1. Where the product stands

The app is a 10x10, two-star-per-row/column/region Star Battle helper. It runs entirely in the
browser (Vite, Vue 3, TypeScript, no runtime dependency except `vue`), and it is deployed to
GitHub Pages by `.github/workflows/deploy.yml`. It is used on an Android phone as much as on a
desktop. It has two modes: Editor, where you draw the ten regions, and Play, where you mark stars
and crosses and press "Get hint" for the next forced move.

What already works, in numbers:

- 39 registry entries in `src/logic/techniques.ts:70` onwards (36 live: two disabled bodies and
  one duplicate, P1-8), ordered by a documented rationale
  (`techniques.ts:60-66`). `TECHNIQUES.md` has a section per technique, in the same order, with
  win rates. It is the only document whose technique list tracks the registry, section for section.
- The technique implementations are sound on solvable boards. On the TEST_REGIONS board, 25
  random partial states times 37 techniques produced zero hints that contradicted the known
  solution (**unverified**, reviewer measurement).
- The hint panel already has a structure worth keeping: a headline, highlight chips, a
  collapsible proof, and a "Supporting deductions" list (`src/components/HintPanel.vue`, 344
  lines).
- `src/logic/propagation.ts` (309 lines) renders real chains, for example "Placing a cross at
  R3C4 forces ... but row 5 could no longer reach 2 stars, so R3C4 cannot be a cross."
  (`propagation.ts:57-94`). `src/logic/schemas/explanations/phrasing.ts:76-82` already formats
  rows 1-based.
- The board is responsive and the two highlight colours do distinguish result cells from
  supporting cells (`src/components/StarBattleBoard.vue:51-55`).

What does not hold up:

- Most hints state a verdict and name an internal id, not a reason (theme A).
- The Play flow has three unrecoverable or two-tap states, and the hint you asked for lands below
  the fold (theme B, theme C).
- There are two full solvers and three different object models for "a deduction" (theme D).
- Nothing checks whether the board is still completable, and the one soundness test has a bad
  premise (theme E).
- CI builds and deploys without running a test or a typecheck, and the repo currently ships a
  red suite and 103 `vue-tsc` diagnostics, 46 of them in `src/` (theme F).

---

## 2. Themes

### A. The hint tells you the verdict, not the reasoning

The panel's structure is fine. The prose inside it is not the prose the techniques already
produce. `src/logic/mainSolver.ts:364-368` builds the default headline from the technique id:

> `The ${primaryTechnique} technique determines this cell.`

A technique's own explanation replaces that string only when the hint is exactly one cell from
exactly one case-split technique (`mainSolver.ts:369-384`). So region-candidates renders "The
region-candidates technique determines this cell." while it holds a perfectly good sentence,
`src/logic/techniques/regionCandidates.ts:123`: "Region D: (3,4) appears in none of the 5 valid
star placements." Two tests already assert the template must not appear
(`tests/lineCaseSplitExplanation.test.ts:94`, `tests/forcingChains.test.ts:91`).

Three mechanical faults compound it:

1. Coordinates disagree with the board. `src/logic/helpers.ts:113-121` formats 0-based indices
   ("Row 2"), while chips one line away are 1-based (`HintPanel.vue:23`, `:192-194`). A hint can
   read "Row 2 needs 1 more star" above a chip "Rows: 3".
2. Internal ids are rendered as text in four places (`HintPanel.vue:162`, `:47`, `:63`, `:68`,
   `:74`, `:80`, `src/App.vue:973`), all while `techniqueNameById` exists
   (`src/logic/techniques.ts:508`).
3. Highlights over-claim. `mainSolver.ts:100-106` (`addCell`, called from the `case 'cell'`
   branch at `:113-115`) adds a cell's row and column to the highlight payload for every cell,
   so a one-cell deduction shows "Rows: 3, Columns: 4"
   (`HintPanel.vue:188-200`). The board draws those as full outlines
   (`StarBattleBoard.vue:169-177`).

And the action is never stated: `HintPanel.vue` never reads `hint.resultCells`. The panel says
how many cells are highlighted (`:196-198`), not what to do with them. `schemaCellTypes`
(`src/types/hints.ts:69`, produced at `mainSolver.ts:409`) exists for mixed star/cross bundles; the
store applies it (`puzzleStore.ts:465-466`) but no component displays it.

The fix is convergence, not invention: one sentence shape, one formatter, one source of prose.
The good examples already inside `propagation.ts` and `schemas/explanations/phrasing.ts` are the
standard to converge on.

### B. Developer surface ships as product surface

Four separate ways in which the app shows its own insides:

- Technique ids in prose and in the technique manager (`App.vue:966-969`, `HintPanel.vue:45-84`).
- Timings and a console: `App.vue:752-975` renders five disclosure buttons under the hint,
  including a log with `({{entry.timeMs.toFixed(2)}}ms / ... total)` (`:797-800`) and a captured
  `console` fed by 142 `console.*` call sites, buffered on the device
  (`src/utils/consoleInterceptor.ts:29-45`, store `:299-305`).
- A raw coordinate model in the supporting bullets: `Block (3,4) ≤ 2 stars`
  (`HintPanel.vue:57`), where `bRow`/`bCol` mean block indices for two-by-two and cell
  coordinates for square counting (`mainSolver.ts:493-497`).
- A dead field rendered as UI: "Main solver context" (`HintPanel.vue:239-243`) reads
  `hint.details`, declared at `src/types/hints.ts:66`, written as `[]` at 10 sites in
  `mainSolver.ts` and set to a non-empty value by nothing.

None of this is wrong for a personal debugging build. It is wrong as the default on a phone.

### C. The primary action is not on screen, and marking is two taps

On a phone the layout order is right (board, controls, hint) but the proportions are not. Four
toolbar rows sit above the board (`src/components/ModeToolbar.vue:42-186`, rendered at
`App.vue:687-689`), and the hint card stacks below the board under 900px (`src/style.css:192-196`).
`scrollIntoView` appears nowhere in `src/`. The reviewer's estimate is that the hint starts at or
below the fold on a 412px-wide phone (**unverified**, CSS arithmetic, not measured).

Two concrete flows cost the user work:

- The editor cannot undo. `handleCellClickEditor` (`src/store/puzzleStore.ts:404-409`) mutates
  regions and saves, and never calls `pushToHistory`. Undo/Redo are rendered only in Play
  (`ModeToolbar.vue:109-147`), and the keyboard handler only knows play-mode keys
  (`App.vue:433-445`). A mis-tap while drawing regions means repainting.
- A star costs two taps. `puzzleStore.ts:411-421` cycles empty → cross → star → empty, so one
  stray tap on a finished cell turns the star into a cross. A three-way selector exists in the
  store (`selectionMode`, `changeSelection`) and is wired to the board but rendered nowhere.

First run is a blank board: `loadInitialPuzzle` falls back to `createEmptyPuzzleDef()`
(`puzzleStore.ts:94-108`), `src/types/puzzle.ts:22-31` fills all 100 cells with region 1, and
the mode defaults to `'editor'` (`:179`). The sample puzzles are a `<select>` in the second card
(`App.vue:985-1005`), below an entanglement toggle (`:753-762`).

### D. Two solvers, three deduction models, no shared vocabulary

- `src/logic/schemas` is 6669 lines in 39 files (44 with `__tests__`), with its own `BoardState` with integer
  `CellId` and an enum `CellState` (`schemas/model/types.ts:14-18`) that shadows the string union
  of `src/types/puzzle.ts`. Conversion runs on every call (`schemas/model/state.ts:12-60`) and
  the result is converted back with 4 `as any` casts (`schemas/runtime.ts:67,73,114,120`). It is
  registered as technique 36 of 39 (`techniques.ts:70` block, `schema-based` entry), after 35
  cheaper ones.
- `mainSolver.ts` is a third layer: 1038 lines, 8 resolve* strategies, 12 hand-built `Hint`
  literals (lines 513, 528, 547, 619, 634, 649, 690, 705, 767, 786, 846, 902), each ending in
  `details: []`. The "count stars in this area" block appears twice verbatim (481-498 and
  729-746).
- The techniques themselves have no shared vocabulary: 5 identical `cloneState` helpers, 33
  copies of a hint counter, and `starsPerUnit - n` computed inline 105 times in 25 files
  (reviewer counts, unverified). The abstraction that would share them, `propagation.ts`, is
  imported by 2 files. `puzzleCache.ts` is installed ambiently (`techniques.ts:379`) and
  imported by 1.

The cost is visible in the number 39: a new technique today is a 300 to 800 line file plus a
duplicated helper set, and the schema engine may implement the same rule again.

### E. The solver cannot say "this board is impossible"

There is no contradiction or solvability check in the solve path. `countSolutions` appears only
inside individual techniques: seven call sites over six files (`undercounting.ts:105`, `byAThread.ts:159`,
`byAThreadAtSea.ts:227`, `:233`, `pressuredExclusion.ts:98`, `compositeShapes.ts:245`,
`schemaHintVerifier.ts:112`).
`validateRegions` (`src/logic/validation.ts:63-87`) checks that every cell's id is 0-9
(`:72-73`) and that all ten ids appear (`:80-84`); it never checks solvability. Measured by
the solver reviewer (**unverified**): one wrong cross on a solution star gives
`countSolutions = {count: 0}`, and `findNextHint` then returns six confident bundles of
`trivial-marks` crosses with no complaint. `App.vue:261-268` says "No further logical hint found"
only when `findNextHint` returns null, which it does not do in that state.

Related, and the place to be honest about a disagreement: the tests reviewer calls Property 21
Extended "a real unsoundness bug"; the solver reviewer calls it "a bad premise". Both are right
about their own half. The generator places stars with `Math.random` inside
`fc.constant().map()` (`tests/propertyTests.test.ts:70-110`) and the shrunk grid has zero
completions (**unverified**). That makes the property untrustworthy, and the failure
(locked-outside-footprint putting 4 stars in a column) is a real quota violation that a
technique should never emit. Fix both: generate states from a known solution, and add a 30-line
quota assertion that every technique test can call.

Selection policy also ignores the documented order. `techniques.ts:454` returns any `place-star`
immediately, even from an expensive technique, while `:408` stops at the first expensive one
only after a cross was found. `specs/requirements.md:268` says the earliest technique in the
ordering should win. Measured: a 56-hint walk took 7.6s, of which 4.4s was two `schema-based`
single-star calls at 1723ms and 2667ms, while a 5ms cross was available at step 0
(**unverified**). On a phone that is seconds of frozen UI, with only advisory frame yields
(`techniques.ts:420`) to repaint a spinner. The budget exists but cannot interrupt:
`MAX_TECHNIQUE_TIME_MS = 10000` and `MAX_TOTAL_TIME_MS = 30000` (`techniques.ts:354-355`) are
checked after the work finished (`:435-439`).

### F. No gate, so the known-bad state is invisible

`.github/workflows/deploy.yml:26-44` runs `pnpm install` and `pnpm run build`, on every push to
`main`. `build` is `vite build` (`package.json:8`), which strips types and never runs `vue-tsc`.
There is no test step, no typecheck script, no lint config anywhere in the repo. Meanwhile both
lockfiles are tracked, README says `cd web` (`README.md:8`), 25 test files assert nothing, and
`tests/setup.ts:3-4` replaces `console.log` and `console.warn` with no-ops, which is where the
slow-technique warning goes (`techniques.ts:448`). The repo has five failing test files and
46 `vue-tsc` diagnostics in `src/` (103 with `tests/`), and nothing in the pipeline notices.

---

## 2b. Status after the first pass

Done and pushed (see `git log --oneline` for the commit bodies):

| Row | Commit | What changed |
|---|---|---|
| P0-8 | `4fabc6e` | core dump and `package-lock.json` untracked, `.gitignore`, README setup fixed, `typecheck` script |
| P0-4 | `4fabc6e`, `478304e` | `ci.yml` (install, typecheck, build, test) and 46 `src/` diagnostics to 0 |
| P0-5 | `4fabc6e` | `console.warn` back in `tests/setup.ts`, debug stdout hack removed |
| P1-16 | `66adac2` | 25 assertion-free files triaged: 24 removed, 40 assertions across 7 regression tests |
| P0-1 | `e149931` | headline is the technique's own prose, names instead of slugs, block labels in cells |
| P0-3 | `e8c3acf` | 1-based `formatRow`/`formatCol`/`cellLabel`, 29 interpolations converted |
| P0-6, P0-7 | `3bcba48` | editor undo/clear, tool-based marking, and a repaired history model (redo restored stale boards before) |
| P1-1, P1-9, P1-10 | `a019289` | action line, two-swatch legend, collapsed toolbar, hint scrolled into view, first run starts on a sample in Play |
| Solver bug | `89958e8` | entanglement pattern `[161030]` was crossing a solution star; cells are now proved with `countSolutions` before display |
| P1-13 | `db97bf9` | `specs/schema-engine.md`: contract, tiers and acceptance test per port |

Still open from the P0/P1 lists: P1-2 (explanations that name no cell), P1-3
(solvability signal), P1-4 (soundness property and quota assertion), P1-5 (monotone
hint ordering), P1-6, P1-7, P1-8, P1-11, P1-12, P1-14, P1-15 and the P2 rows.

New known issues found while doing the above, not yet in the backlog:

- `tests/integration-{basics,counting,idiosyncrasies,uniqueness}.test.ts` still carry
  30 `vue-tsc` errors because `tests/integration-helpers.ts` wraps a now-async
  `findNextHint`. CI typecheck is therefore passing only because those files are
  excluded from nothing: it is red. Give them their own fix or drop them with P1-16.
- The deleted `core` dump is still in git history (`git count-objects -vH`); untracking
  does not shrink a clone. A history rewrite is the only cure and needs a force push.


Second pass (schema migration + remaining P1s):

| Row | Commit | What changed |
|---|---|---|
| P1-3 | `59be871` | `src/logic/solvability.ts`: bounded `countSolutions` gives three verdicts (inconsistent marks, stuck-but-solvable, complete) shown beside rule violations |
| P1-4 | `358d314`, `95f8c4e` | soundness property generated from a known solution (9s, 24 tests); `tests/helpers/techniqueAssertions.ts` quota/adjacency assertion now called by every regression guard |
| P1-11 | `6f8f13a` | developer surface behind `?debug=1`, console captured only while the panel is open |
| P1-12 | `3493d9f` | node by default, jsdom on request, `test:fast`/`test:slow` |
| P1-15 | `2de2ba6` | grid semantics, roving tabindex, per-cell aria-label, aria-live actions, non-colour violation badge |
| P1-8, P2-16 | `2379ffe` | `saturation` deleted, disabled rows named, ordering assertions reduced to properties |
| §2.1 | `2957838` | schema deduction union (cell/block/area/exclusive-set/area-relation) plus `deductionBridge.ts` |
| §2.2 | `b50dcba` | `Schema.tier`, tier-then-priority ordering |
| §2.3 | `76632aa` | `SchemaBranch`, `BranchSchema`, `branchResolvers`: common deductions and dead-hypothesis negation |
| Ports | `aef162f`, `93390ff`, `270d549`, `415bc89` | `two-by-two`→`G1`, `exact-fill`→`G2`, `locked-line`→`G3`, `adjacent-row-col`→`G4`, `undercounting`→`G5`, `overcounting`+`partial-overcounting`→`G6`. Registry 39 → 31 rows. |

Open after this pass: P1-2, P1-5, P1-6, P1-14, the remaining P2 rows, tier-2/3 ports, and wiring `branchResolver` into `lineCaseSplit` and `forcingChains`.

`tests/debugSolverStop.test.ts` was deleted in P1-7. It was a diagnostic script, not a guard: it
probed every registry row through the second entry point (`technique.findHint`, null for the
deduction-emitting techniques) and its only assertion was `iteration > 0`. What it looked for, a
walk over the published example board that stops before the board is solved, is guarded by
`tests/regressions/exampleBoardHintsStayConsistent.test.ts` (same board, every hint checked against
the known solution) and by the walk-until-stop loop in `tests/explanationNamesCells.test.ts` (same
board, every hint's explanation checked).

Third pass (migration completed, plus the closing P1 rows):

| Row | Commit | What changed |
|---|---|---|
| P1-5 | `9e7aade` | cheap tier then expensive tier, first hint of any kind wins, star hoist and cross fallback removed; measured 61->58 hints and 227->184 technique calls |
| P1-7 | `ee7bc7a`, `189084e` | `findResult` is the single entry point; the `findHint` shims and wrapper are gone; `debugSolverStop` deleted, which was the last red file |
| P1-2 | `a7ae287` | one sentence shape (`explanationText.ts`), 19 locationless explanations to 0, guard test over 84 literals and a board corpus |
| P2-9 | `548f7c4` | README in five sections with verified numbers, prompt artifacts archived, `AGENTS.md` the single instruction source |
| P1-3 | `59be871` | solvability verdicts (inconsistent / stuck / complete) from a bounded `countSolutions` |
| P1-4 | `358d314`, `95f8c4e` | soundness property generated from a known solution; quota assertion in every regression guard |
| Ports | `818d8f0` … `8642a65` | `G7`-`G35`: exclusion, pressured-exclusion, cross-pressure, squeeze, set-differentials, square-counting, simple-shapes, composite-shapes, locked-outside-footprint, by-a-thread (first branch schema), the shape idiosyncrasies, adjacent-exclusion, shared-row-column, region-candidates, the two case splits, the sea pair, the entanglement pair, and the final three. Registry 39 -> 2 rows |
| Perf | `9dfb45a` | one hint 2.5s -> 2.3ms per position, 2.5s terminal position -> no full verification; example-board test 17.1s -> 3.3s; full suite green under load |

Open at this point: P1-6, P1-14, the remaining P2 rows, and the core-dump history rewrite.

---

## 3. Backlog

Effort: S = hours, M = a day or two, L = a week or more. One row, one person, one sitting where
possible.

### P0: do first, days

| ID | Item | Why it matters | Evidence | Effort |
|----|------|----------------|----------|--------|
| P0-1 | Default headline comes from the deduction's own explanation, and internal ids leave the panel; keep the template only when nothing has prose | Removes "The region-candidates technique determines this cell." for most hints, and the ids that read as slugs beside it. Caveat: the duplicate filter (`HintPanel.vue:142`) only matches once the headline equals the deduction's trailing text, and `mainExplanation` truncates at the `Proof:` separator (`HintPanel.vue:91-96`), so hints carrying a proof block still repeat | `src/logic/mainSolver.ts:364-384`; `HintPanel.vue:142`, `:91-96`, `:162`; `App.vue:973`; good prose exists at `regionCandidates.ts:123`, `exactFill.ts:115`; names exist at `techniques.ts:508`; tests already forbid the template: `tests/lineCaseSplitExplanation.test.ts:94` | S |
| P0-3 | 1-based row/column in every user-facing formatter | The same panel shows "Row 2" and "Rows: 3" for one cell | `helpers.ts:113-121` (0-based) vs `HintPanel.vue:23`, `:192-194`; 1-based implementations at `propagation.ts:30-32`, `phrasing.ts:76-82` | S |
| P0-4 | CI runs `vue-tsc --noEmit` and `vitest run`; fix the `src/` type errors first | Today the red suite and the type errors ship silently on every push | `deploy.yml:26-44`; `package.json:8`; 46 diagnostics in 18 `src/` files, 8 of them in `mainSolver.ts`; the schema ones are semantic, e.g. `schemas/registry.ts(71)` iterates a `Promise<SchemaApplication[]>` | M |
| P0-5 | Restore `console.warn` in the test setup | The no-op hides the slow-technique warning, so a 300ms technique looks fine in tests | `tests/setup.ts:4`; warning at `techniques.ts:448` | S |
| P0-6 | Editor undo/redo plus Clear regions, and keyboard undo in both modes | A mis-tap while drawing regions is unrecoverable today | `src/store/puzzleStore.ts:404-409` (no `pushToHistory`), `:428`; `ModeToolbar.vue:109-147`; `App.vue:433-445` | S |
| P0-7 | Stop cycling a star out on one tap; render the star/cross/erase control the store already has | A star costs two taps and one stray tap demotes it to a cross | `puzzleStore.ts:411-421`; unused `selectionMode` wiring at `ModeToolbar.vue:14`, `App.vue:692`, `StarBattleBoard.vue:9-11` | S |
| P0-8 | Repo hygiene in one sitting: `git rm --cached core` (36,495,360 bytes), keep `pnpm-lock.yaml` and delete `package-lock.json`, fix the README setup line, add `.gitignore` | 36MB of another program's core dump are tracked; README sends readers to a folder that does not exist | tracked `core` (execfn `/usr/bin/light-locker`, added in 0655f57); `package-lock.json` + `pnpm-lock.yaml`; `README.md:8` | S |

### P1: next, weeks

| ID | Item | Why it matters | Evidence | Effort |
|----|------|----------------|----------|--------|
| P1-1 | State the action line and scope the highlights: one imperative sentence from `kind` + `resultCells` + `schemaCellTypes`, cells only for cell deductions, two-swatch legend | The panel never says "place a star at R3C4"; every cell deduction lights its row and column | `HintPanel.vue` reads no `resultCells`; `mainSolver.ts:100-106`, `:166-203`, `:213-217`; `StarBattleBoard.vue:169-177`; legend absent | S |
| P1-2 | One sentence shape for the explanations that name no cell, plus a test that a hint with `resultCells` names at least one `R#C#` | "force specific placements" teaches nothing and cannot be checked | grep `specific placements\|are forced crosses\|cannot contain stars\|are forced positions`: `kissingLs.ts:74`, `theM.ts:43`, `pressuredTs.ts:44`, `simpleShapes.ts:106,472,504,587`, `entanglementPatterns.ts:144` | M |
| P1-3 | Contradiction and solvability signal: bounded `countSolutions({maxCount: 1, timeoutMs: ~300})` on a null hint and on a debounced mark change, reported as three distinct messages | One wrong cross currently produces an endless stream of confident hints | no `countSolutions` in the solve path; `validation.ts:63-87`; `App.vue:261-268` | M |
| P1-4 | Fix the soundness property to generate from a solution, and add a shared "result keeps quota" assertion used by every technique test | The only soundness detector has a false premise, and the quota violation it found is real | `tests/propertyTests.test.ts:70-110`, `:1128-1232`, `:1166`; call `findResult`, not the `findHint` shims (`forcingChains.ts:23-25`) | M |
| P1-5 | Hint selection is monotone in difficulty: first hint of any kind from the earliest cheap technique, then a bounded escalation, then an explicit "search harder" | The star hoist contradicts the documented ordering and costs seconds when 5ms would do | `techniques.ts:454`, `:408`, `:354-355`, `:435-439`; `requirements.md:268` | M |
| P1-6 | Four shared helpers in `helpers.ts` (`remainingStars`, `isAdjacent`, `cloneState`, `nextHintId`) and delete the local copies | One technique today costs a new file plus a duplicated helper set | 33 copies of the hint counter, 5 identical `cloneState` (`byAThread.ts:268`), 25 files with inline quota math; `propagation.ts` used by 2 files | M |
| P1-7 | One entry point per technique: drop `findHint` from the interface, delete the three null stubs and `wrapOldTechniqueResult` | Half the interface is unreachable; the tests that keep it alive test the wrong function | `techniques.ts:53-56`, `:428-430`; `forcingChains.ts:23-25`, `lineCaseSplit.ts:360-362`, `regionCandidates.ts`; `propertyTests.test.ts:1133` | M |
| P1-8 | Registry says what is real: remove `saturation`, and either implement or delete the two disabled bodies | 39 ids today. Removing `saturation` leaves 38 registered; `finned-counts` and `set-differentials` are disabled bodies returning null, so 36 are live. `tests/techniqueOrdering.test.ts:100` asserts 36 and must move to 38 in the same commit | `finnedCounts.ts:101-106`, `setDifferentials.ts:46-47`, `saturation.ts:25-58`; `techniques.ts` 39 `id:` lines; `tests/techniqueOrdering.test.ts:100` | S |
| P1-9 | Hint reachable on a phone: one primary toolbar row, rest behind a sheet, `scrollIntoView` on request, sticky board | The action you pressed the button for renders below the fold under four rows of controls | `ModeToolbar.vue:42-186`; `App.vue:687-689`, `:745-750`; `style.css:192-196`; no `scrollIntoView` in `src/` | M |
| P1-10 | First run: bundled sample puzzle in Play mode, "Play a sample / Paste / Open a link" as the first row, disabled Play toggle labelled with the region count | A new visitor, and every shared link, lands in an editor with a blank board | `puzzleStore.ts:94-108`, `:179`; `types/puzzle.ts:22-31`; `App.vue:992-994`, `:206-214`; `puzzleStore.ts:520-536` forces editor | S |
| P1-11 | Developer surface behind `?debug=1`; console capture only while the panel is open; per-technique ms and raw ids move into the details block | Five debug disclosures and a buffered console are always on, on a phone | `App.vue:752-975`, `:474`; `utils/consoleInterceptor.ts:29-45`; `store:299-305` | S |
| P1-12 | Test budget: `environment: 'node'` plus per-file jsdom, split slow board walks into `test:slow`, one real-puzzle regression over `tests/puzzles.ts` | 12 minutes is not a push-sized budget; the real-puzzle file is not collected by vitest | `vitest.config.ts:7,8`; `tests/puzzles.ts` imported only by `tests/runFullBoardTest.ts:6`; `testExampleBoardComplete.test.ts` 22.6s alone | M |
| P1-13 | Write the one-page decision: schemas become the engine, or are frozen behind a boundary. Executing it is separate L work and not on this list | Half-and-half is why every new feature costs two implementations | `src/logic/schemas` 6669 LOC in 39 files; `schema-based` is registry entry 36; `schemas/runtime.ts:67,73,114,120`; `patterns/runtime.ts:49` vs `specs/patterns/index.ts` | S |
| P1-14 | Take the DOM and the store out of `src/logic` via an injected context (`onProgress`, `onYield`, deadline) | Logic cannot run as plain modules; jsdom is forced on every test; the benchmark needs a polyfill | `techniques.ts:344`; `schemas/runtime.ts:186-187`, `:170-239`; `vitest.config.ts:7`; `scripts/benchmark.mts:20-22` | M |
| P1-15 | Board accessibility: `role="grid"`, per-cell `aria-label`, roving tabindex, arrow keys, `aria-live` status | The board is 100 unlabelled divs, unusable without a pointer or with a screen reader, on a product used on a phone | `StarBattleBoard.vue:213-260`; four `aria-label` and two `aria-expanded` in `src/`, no grid semantics; colour-only violations `style.css:743-780` | M |
| P1-16 | Triage the assertion-free test files: 25 `.test.ts` files contain no `expect(`, and 27 paths match `tests/debug*` (23 of them `.test.ts`) | None of the five failing files is in the 25, so deleting them does not turn CI green; the ones that document real bugs are worth keeping as `tests/regressions/` | `grep -rL 'expect(' --include='*.test.ts' tests src` → 25; `ls tests \| grep ^debug` → 27; junk example: `tests/debugSolutionComparison.ts` is not even collected | S |

### P2: later

| ID | Item | Why it matters | Evidence | Effort |
|----|------|----------------|----------|--------|
| P2-2 | Extract `src/lib/puzzleCodec.ts` and `src/lib/solveController.ts` from `App.vue` | 1030 lines own the solve loop, the codec, URL state and keyboard; the format is parsed again in 17 test files | `App.vue:278-405`, `:448-490`, `:497-588`, `:632-641` | M |
| P2-3 | Split the store into session / UI prefs / telemetry | 25 fields over five unrelated concerns, and importing the store touches `document` | `store/puzzleStore.ts:48-77`, `:247` | M |
| P2-4 | Collapse `mainSolver`'s 12 hint literals and 8 strategies into one resolver table | ~300 lines for one algorithm written twelve times; the 9th strategy is a 90-line function | `mainSolver.ts:205-273`, `:481-498` vs `:729-746`, 12 literals listed above | M |
| P2-5 | Cooperative deadline through `findResult` and the enumeration loops | A phone can freeze for seconds and the timeout throws away finished work | `techniques.ts:354-355`, `:435-439`; `schemas/runtime.ts:149`, `:233` | L |
| P2-6 | Block coordinates: normalise to a cell list, delete the three compensations; derive `TechniqueId` from the registry | One field means two coordinate spaces; the id union is maintained by hand beside the array | `types/deductions.ts:26`; `mainSolver.ts:118-119`, `:493-497`, `:584-587`; `deductionUtils.ts:40-45`; `types/hints.ts:3-51` vs `techniques.ts:70` | S |
| P2-7 | Tier and guide-section on `Technique`, shown in the hint header, technique manager grouped by tier | The learner cannot see where a hint sits in the guide; tiers exist only in `TECHNIQUES.md` | `techniques.ts:45-60`; `App.vue:970-977`; no `TECHNIQUES.md` reference in `src/` | M |
| P2-8 | Search-based hints labelled as such, off by default in Play behind a visible toggle | "Assuming the opposite leaves 0 completions" is not generalisable, and costs 1.7 to 2.7s | `byAThread.ts:6-9`; `verification/schemaHintVerifier.ts`; `TECHNIQUES.md:271-277` | M |
| P2-9 | Documentation pass: rewrite the README around five headings (what it is, a screenshot, run locally, deploy, where hints come from), using the per-technique sections in `TECHNIQUES.md` and the architecture sketch at `CLAUDE.md:31`; keep one instruction file; archive the prompt artifacts under `specs/archive/` | README says `cd web`; specs hold AI prompt artifacts and a stale "5 basic techniques" opening | `README.md:8`, `:25`; `specs/design.md:5`, `:52`; `AGENTS.md` vs `CLAUDE.md:50,62-65`; `specs/*_instructions.md` | M |
| P2-10 | One fixture module for the boards copied into 22 files; one `parsePuzzleString` in tests | A fixture change today is 22 edits | `grep -rl "\[10, 10, 10, 1, 1, 1, 2, 2, 3, 3\]"` → 22 files; `tests/testBoard.ts` exports only `TEST_REGIONS` | S |
| P2-11 | Delete dead exports and the dead field: `normalizeDeductions`, `findTwoByTwoBlocks`, `Hint.details`, `getRegionEmptyCells` | Dead code with a doc comment is a trap for the next technique | `deductionUtils.ts:331`; `helpers.ts:257`; `types/hints.ts:66` + 10 `details: []` writes; `puzzleCache.ts:104-111` (returns all cells, no callers) | S |
| P2-12 | Self-host the icon font, `viewport-fit=cover` and safe-area padding | With the font blocked, buttons read "sports_esports" instead of icons | `style.css:1`; `ModeToolbar.vue:158`; `index.html:6` | S |
| P2-14 | Coverage number published, floor set at the current value for `src/logic` | Prevents a new technique landing with zero tests | `vitest.config.ts` has no `coverage` block; no `@vitest/coverage-v8` in `package.json` | S |
| P2-15 | Include a regions signature in the verification cache key | Two puzzles sharing a cell grid share cached "proved" results; low risk in-app because the store clears on mutation | `verification/verificationCache.ts:5-12`; clears at `puzzleStore.ts:382,391,407,438` | S |
| P2-16 | Two ordering tests hardcode 36 ids; replace with one exported `TECHNIQUE_ORDER` | The only ordering guard is triplicated and already stale | `tests/techniqueOrdering.test.ts:100`; `tests/integration-verification.test.ts:46` | S |
| P2-17 | Pre-caching service worker so the installed app opens offline | The manifest says "standalone", but there is no offline story | `public/manifest.webmanifest`; no service worker registration in `src/` or `index.html` | M |

---

## 4. Deliberately not doing

- **Merging the schema engine into the main solver now** (L). The decision (P1-13) comes first.
  Freezing schemas at current capability and moving them behind a clear boundary is one order of
  magnitude cheaper than unifying the models, and it stops the growth.
- **Adding technique 40 or any new technique.** The 39 existing ones do not explain themselves.
  Adding more multiplies the problem.
- **Rewriting the property suite.** Fix the premise and add the quota assertion (P1-4). The
  50-run loops cost minutes; that is a budget question, not a test-design question.
- **Migrating to Pinia, or adding a router, an i18n layer, a component library.** The app is one
  screen with a store; the problems are inside that screen.
- **A full `App.vue` and store split in one change** (P2-2, P2-3). Do them when a screen change
  needs them, not as a standalone refactor with no visible difference.
- **Gating CI on a coverage percentage or on lint, initially.** Publish, then floor at the
  current number. A non-blocking lint at first.
- **Versioning and release ceremony.** `0.0.1` is fine until the first green CI run.
- **Deleting `jsdom` before the logic layer stops importing the store** (P1-14 precedes it).
- **Deleting `specs/design.md` and `specs/requirements.md`.** They are stale in places but they
  are the only written statement of intent. Update the openings, archive the prompt artifacts.
- **Keeping `Hint.details` "for later".** Nothing produces it. Delete it (P2-11).
- **A standalone restyle.** `style.css` is 1750 lines with 44 `!important` and 143 distinct
  `rgba()` values. Consolidate tokens and the highlight outline rules when a change already
  touches a screen, not as its own project.

---

## 5. Two-week sequence

Ten working days. Each day ends on a commit that either changes what the user sees or narrows
what can break. Ship at the end of day 5.

1. Repo hygiene (P0-8): `git rm --cached core`, keep `pnpm-lock.yaml`, delete
   `package-lock.json`, correct README setup, add a `typecheck` script (`vue-tsc --noEmit`).
2. Fix the 46 `src/` type errors (P0-4), cheapest first: `mainSolver.ts` has 8, the rest are
   mostly the same pattern in schema files. Add `.github/workflows/ci.yml` running install +
   typecheck, not yet required.
3. Restore `console.warn` in `tests/setup.ts` (P0-5), point the two ordering tests at the real
   count (P1-8, P2-16), start the assertion-free file triage (P1-16). CI now runs `vitest run`
   and `vue-tsc --noEmit` but still does not block: `propertyTests` and
   `integration-verification` stay red until P1-4 (P1-7 removed the red `debugSolverStop`
   diagnostic; it is documented in the section above).
4. P0-1: headline from the deduction's own explanation, ids out of the panel, bullets and
   technique manager.
5. P0-3: 1-based `formatRow`/`formatCol`, move `cellLabel` into `helpers.ts`, fix the six raw
   coordinate sites. **Release 0.1: same app, hints that read like English, CI running.**
6. P1-1: action line built from `kind` + `resultCells` + `schemaCellTypes`, cells-only highlights,
   two-swatch legend on the board.
7. P0-6 and P0-7: editor undo/redo and clear, global undo keys, single tap marks a cross, mode
   control rendered.
8. P1-9 and P1-10: one primary toolbar row plus a sheet, scroll the hint into view, sample puzzle
   on first run in Play mode, Play toggle labelled with the region count.
9. P1-3: bounded `countSolutions` on a null hint and on mode switch, three distinct messages in
   the panel, plus the cheap `isPuzzleComplete` short-circuit.
10. P1-4 and P1-12 first half: quota assertion helper reused by technique tests, the property
    generated from a solution, `environment: 'node'`, `test:slow` split. Write the P1-13 schema
    decision note (one page).

---

## 6. Evidence quality

Re-checked directly for this review, so treated as facts: the tracked 36,495,360-byte `core`
dump (`git ls-files --error-unmatch core`, execfn `/usr/bin/light-locker`), both tracked
lockfiles, 39 registry `id:` lines in `src/logic/techniques.ts`, the ordering test asserting 36
(`tests/techniqueOrdering.test.ts:100`), 25 `.test.ts` files with zero `expect(` and 27
`tests/debug*` paths (23 `.test.ts`), the `console` no-ops in `tests/setup.ts:3-4`,
`environment: 'jsdom'` in `vitest.config.ts:7`, `cd web` in `README.md:8`, the two disabled
technique bodies, no test or typecheck step in `deploy.yml:26-44`, and the typecheck picture:
103 `vue-tsc` diagnostics, 46 in 18 `src/` files (`mainSolver.ts` 8, schema files 26). Also
measured: 142 `console.*` call sites in `src/`, `style.css` at 1750 lines with 44 `!important`
and 143 distinct `rgba()` values, `src/logic/schemas` at 6669 lines in 39 files (7216 in 44 with
tests), four `aria-label` and two `aria-expanded` in `src/`.

Asserted by a reviewer without a `file:line`, so marked **unverified** above and worth
re-measuring before anyone spends a week on it:

- Every millisecond figure: 132ms / 5ms / 1723ms / 2667ms / 7.6s / 3169ms / 19.5s, the per
  technique averages, and "4.4s in two calls".
- The code-shape counts: 105 inline `starsPerUnit - n` in 25 files, 91 `formatRow`/`formatCol`
  call sites in 21 files, and how many explanations are hand-wavy (the doc points at the grep
  instead of a count).
- The measurements behind "saturation and trivial-marks produced identical hint sets on 11 of
  12 states" and "zero hints contradicted the solution on 25 states x 37 techniques". The method
  is described; the data is not in the repo.
- The 412px and 360px fold arithmetic and the ~30px cell size. Inferred from `style.css`, not
  measured on a device.
