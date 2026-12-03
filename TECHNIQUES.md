# Solver Techniques Reference

Star Battle rules (10×10, 2-star variant):
- Place exactly 2 stars in every row, column, and region.
- No two stars may touch, even diagonally (8-directional adjacency).

---

## Current state of the registry (2026-11)

`src/logic/techniques.ts` is the source of truth, not this document. Counts verified against the code:

| Item | Count | Where |
|---|---|---|
| Registry rows | 1 | `techniquesInOrder` |
| Live rows | 1 | `liveTechniques` = `cheapTier` + `expensiveTier` |
| Disabled rows | 0 | the field still exists; no row sets it |
| Technique modules | 3 | `src/logic/techniques/` (`schema-based`, plus `explanationText.ts` and `shapePatternCatalog.ts` helpers) |
| Registered schemas | 51 | `src/logic/schemas/index.ts` |
| Branch-capable schemas | 4 | `G16`, `G27`, `G28`, `G32` |
| Exhaustive-only schemas | 1 | `H1_allCompletions`, tier 5; `exhaustiveOnly`, run after the branch pass |
| Techniques ported into the schema engine | 35 rows, 36 rules | `G1`-`G35` below |

Two cage rules were deleted rather than ported, both on soundness grounds measured by
`tests/schemaSoundness.test.ts`: `C3_regionLocalCages` concluded "no packing uses this cell" from
a packing enumeration that is not a partition (the region's stars need not form one), and
`C4_cageExclusion` read `getQuotaInBlock`'s 0 as "cannot use this block" when three of its four
causes mean something else. Together they produced 8390 marks that a completion contradicts.

`A5_bandCapacityBounds` is the bound-carrying sibling of the band-budget rules (tier 2): where
`A1`/`A2`/`B1`/`B2` need an *exact* in-band quota and refuse the band otherwise, A5 asks what each
region's cells *outside* the band can pack and works from that bound. It states four conclusions —
a region that can place nothing in the band, a cell that blocks every out-of-band cell a region
needs, a region forced to exactly its out-of-band capacity, and a group whose assumed-empty
out-of-band cells make the position inconsistent — all from packing capacity rather than search.
It exists because a person solves Maho Yokota's second hint in a minute with an argument the rule
set could not make; see `specs/soundness-gate.md` section 16.

Four more schemas were deleted for the opposite reason: they could never mark anything.
`A3`/`A4` (region vs row/column-band quota) treated `enumerateRowBands`' every contiguous window
as a partition of the region, so a superset band always contributed the region's whole remaining
quota and the target could never be positive; `F1` (region-pair exclusion) required two distinct
regions to share a candidate cell, which cannot happen — its sound half is `A1`/`B1`'s
`quota: 0` branch; `F2` (chains of exclusivity) was a placeholder from its first commit, and the
chain reasoning it named is done by `G27`, `G28` and `G16`. `A3`/`A4` were also the source of the
`Quota call limit reached` console noise, because they ran the exact-quota search and discarded
the answer. Deleting them removed 4 registry entries and 4 placeholder pattern files; the
registered count above is after the deletion.

Finned counting is **not implemented**. The `finned-counts` row was a 404-line body that
returned `null` on its first statement and was deleted; the counting ground it claimed is
`G5_undercount` / `G6_overcount`. `set-differentials` was the other disabled body and is
`G11_setDifferentials` now.

`H1_allCompletions` is the one rule that is not a guide technique and not local: it enumerates
the board's completions (cap 200, 250 ms ceiling) and marks only what every completion agrees on,
and only when the enumeration finished. It runs as the last tier, after `G16`/`G27`/`G28`/`G32`
have declined the position, and its explanation states the count it enumerated rather than a rule
name ("The single completion of this board places a star at R1C3."). It exists because two
bundled boards stall with provable cells that no local rule reaches; it answers 2 of 100 hints on
one of them, 1 of 100 on the other, and nothing on the remaining five.

### Ported into the schema engine

These rules no longer have a technique file or a registry row; the port deleted them. The per-technique sections below still describe them, because that is what the user sees explained.

| Guide technique | Schema | File |
|---|---|---|
| 2×2 Blocks | `G1` Block Single Star | `src/logic/schemas/schemas/G1_blockSingleStar.ts` |
| Exact Fill | `G2` Unit Exact Fill | `src/logic/schemas/schemas/G2_unitExactFill.ts` |
| Locked Row/Column | `G3` Locked Line | `src/logic/schemas/schemas/G3_lockedLine.ts` |
| Adjacent Row/Column | `G4` Adjacent Units | `src/logic/schemas/schemas/G4_adjacentUnits.ts` |
| Undercounting | `G5` Undercount | `src/logic/schemas/schemas/G5_undercount.ts` |
| Overcounting, Partial Overcounting | `G6` Overcount | `src/logic/schemas/schemas/G6_overcount.ts` |
| Exclusion | `G7` Exclusion | `src/logic/schemas/schemas/G7_exclusion.ts` |
| Pressured Exclusion | `G8` Pressured Exclusion | `src/logic/schemas/schemas/G8_pressuredExclusion.ts` |
| Cross Pressure | `G9` Cross Pressure | `src/logic/schemas/schemas/G9_crossPressure.ts` |
| Squeeze | `G10` Squeeze | `src/logic/schemas/schemas/G10_squeeze.ts` |
| Set Differentials | `G11` Set Differentials | `src/logic/schemas/schemas/G11_setDifferentials.ts` |
| Square Counting | `G12` Square Counting | `src/logic/schemas/schemas/G12_squareCounting.ts` |
| Simple Shapes | `G13` Simple Shapes | `src/logic/schemas/schemas/G13_simpleShapes.ts` |
| Composite Shapes | `G14` Composite Shapes | `src/logic/schemas/schemas/G14_compositeShapes.ts` |
| Locked Outside Footprint | `G15` Locked Outside Footprint | `src/logic/schemas/schemas/G15_lockedOutsideFootprint.ts` |
| By a Thread | `G16` By a Thread (branch) | `src/logic/schemas/schemas/G16_byAThread.ts` |
| Adjacent Exclusion | `G17` Adjacent Exclusion | `src/logic/schemas/schemas/G17_adjacentExclusion.ts` |
| Shared Row/Column | `G18` Shared Row/Column | `src/logic/schemas/schemas/G18_sharedRowColumn.ts` |
| Region Candidates | `G19` Region Candidates | `src/logic/schemas/schemas/G19_regionCandidates.ts` |
| Partial Undercounting | `G20` Partial Undercount | `src/logic/schemas/schemas/G20_partialUndercount.ts` |
| Band Block Deficit | `G21` Band Block Deficit | `src/logic/schemas/schemas/G21_bandBlockDeficit.ts` |
| Kissing Ls | `G22` Kissing Ls | `src/logic/schemas/schemas/G22_kissingLs.ts` |
| The M | `G23` The M | `src/logic/schemas/schemas/G23_theM.ts` |
| Pressured Ts | `G24` Pressured Ts | `src/logic/schemas/schemas/G24_pressuredTs.ts` |
| Fish | `G25` Fish | `src/logic/schemas/schemas/G25_fish.ts` |
| N Rooks | `G26` N Rooks | `src/logic/schemas/schemas/G26_nRooks.ts` |
| Forcing Chains | `G27` Forcing Chains (branch) | `src/logic/schemas/schemas/G27_forcingChains.ts` |
| Line Case-Split | `G28` Line Case-Split (branch, plus the saturation step) | `src/logic/schemas/schemas/G28_lineCaseSplit.ts` |
| Entanglement Patterns | `G29` Entanglement Patterns | `src/logic/schemas/schemas/G29_entanglementPatterns.ts` |
| Entanglement | `G30` Entanglement | `src/logic/schemas/schemas/G30_entanglement.ts` |
| At Sea | `G31` At Sea | `src/logic/schemas/schemas/G31_atSea.ts` |
| By a Thread at Sea | `G32` By a Thread at Sea (branch) | `src/logic/schemas/schemas/G32_byAThreadAtSea.ts` |
| Cross-Empty Patterns | `G33` Cross-Empty Patterns | `src/logic/schemas/schemas/G33_crossEmptyPatterns.ts` |
| Trivial Marks | `G34` Trivial Marks | `src/logic/schemas/schemas/G34_trivialMarks.ts` |
| Forced Placement | `G35` Forced Placement (projections, no cell marks) | `src/logic/schemas/schemas/G35_forcedPlacement.ts` |

Saturation has no row of its own; `G34_trivialMarks` performs the unit-saturation crosses,
and `G2_unitExactFill` states the same fact for a unit that has just filled up. `G35` states
only area bounds — the cells that appear in every region placement are `G19_regionCandidates`'
star case — and its bounds reach a hint through `G28`'s saturation step.
`tests/propertyTests.test.ts` reaches G7 through `G7Schema.apply`, so the property
tests that used to import `findExclusionHint` now assert on the schema's deductions
through `deductionBridge`. The port order and the rules a port must satisfy are in `specs/schema-engine.md`.

How to read the rest of this file: the sections from **How the Solver Loop Works** down describe the guide's taxonomy and the rules as they were measured before the schema ports. They are not a current registry listing. In particular the **Ordering Summary** near the end still shows the pre-tier Basics order and still lists rules that are now schemas (`Locked Row/Column`, `2×2 Blocks`, `Exact Fill`, `Adjacent Row/Column`, `Exclusion`, `Pressured Exclusion`, `Cross Pressure`, `Squeeze`) or names that no longer have a registry row (`Saturation`, `Overcounting`, `Undercounting`). The benchmark shares and win counts quoted per technique date from earlier runs and are not re-measured here; treat them as historical unless re-run with `pnpm run benchmark`.

---

## How the Solver Loop Works

Each call to `findNextHint` iterates over `techniquesInOrder` in two passes, `cheapTier` then `expensiveTier`, and handles two kinds of results:

### Direct hints (`type: 'hint'`)
The technique is certain: it returns a specific set of cells to mark as stars or crosses. The first hint of either kind wins and ends the step. There is no star-over-cross hoist: a star held back a cross the user could have had immediately.

### Deductions (`type: 'deductions'`)
The technique is not yet certain enough to produce a move, but it contributes partial information (e.g. "region A has at least 1 star in columns 3–5"). These accumulate in a pool. After each technique runs, `analyzeDeductionsWithContext` combines everything in the pool and checks whether the combined information resolves to a forced cell. When it does, the *last technique to contribute the decisive deduction* is credited as the "winner," but the log also shows `via: …` for every earlier technique whose deduction was part of the pool.

This is why **deduction-emitting techniques must run before the technique that ultimately triggers the move**: if one rule emits `forceEmpty` for a cell and a later rule resolves it to a star, removing the first rule prevents that star from being found until something else rediscovers it. The same holds inside the schema engine, where `G1`-`G6` run in tier order and share the pool.

### Technique return types

| Return type | Description |
|---|---|
| `hint` | Immediate, certain move. |
| `deductions` | Partial facts that accumulate across techniques. |
| `none` | Nothing found. |

---

## Ordering Principles

1. **Cheap and certain before expensive**: Trivial Marks runs in microseconds. By a Thread spends seconds per cell. Running expensive techniques before cheap ones wastes time on every step.
2. **High win-rate before low win-rate**: Among expensive techniques, order by how often each one is the deciding factor (benchmark data, recorded before the schema ports). The counting rows follow that: `partial-undercounting` ran before `finned-counts`; the rules that used to sit above it (`locked-outside-footprint`, `square-counting`) are `G15`/`G12` schemas now. The old Overcounting/Undercounting pair is now `G6`/`G5` and runs inside the `schema-based` row.
3. **Deduction enablers before hint resolvers**: The block rule (now `G1`) emits `CellDeduction forceEmpty` for every empty cell in a star-containing 2×2. These deductions feed the pool. Other techniques then combine them with their own deductions to reach moves. The block rule must run early every step; moving it after the counting techniques would break that chain.
4. **First hint wins, whatever its kind**: A cross found now is worth more than a star found later. The loop does not hold a cross back while it looks for a star; that hoist was removed (review P1-5).
5. **Search techniques last**: By a Thread and By a Thread at Sea enumerate cell hypotheses with full search. They are correct but expensive and should only run when every other technique is exhausted.

---

## Technique Reference

### Basics

These run every step, are cheap (microseconds to low milliseconds), and handle the most direct consequences of the placement rules.

#### Trivial Marks
Emits `forceEmpty` for any empty cell that is 8-adjacent to an existing star (stars cannot touch), and for any cell in a row/column/region that already has its full quota of stars. These are always valid and always checked first.
- **Output**: `CellDeduction forceEmpty`
- **Benchmark**: ~24.9% of all winning steps (#1 overall)

#### Locked Row/Column
When every valid placement for a region's remaining stars falls within a single row or column, all other cells in that row/column outside the region must be crosses. Example: a 1×4 horizontal region can only place its stars in that one row; no other region needs that row for stars.
- **Output**: direct `hint (place-cross)`
- **Benchmark**: ~3.8% of winning steps

#### Saturation
When a row, column, or region has already placed all required stars, remaining empty cells in that unit are crosses. This is the "quota met → empties become crosses" rule and is essentially the complement of Trivial Marks.
- **Output**: direct `hint (place-cross)` or `CellDeduction forceEmpty`
- **Benchmark**: low direct wins, but fuels many downstream deductions

#### Adjacent Row/Column
For a contiguous run of empty cells in a row or column: if the run length equals `2k−1` (where k is remaining stars needed), all cells must be stars. If the run length equals `2k`, the cells adjacent to the gaps must be crosses (they cannot both be stars because adjacency).
- **Output**: direct `hint (place-star or place-cross)`

#### 2×2 Blocks
Any 2×2 window of cells may contain at most one star. When a 2×2 block already has one star, all remaining empty cells in that block must be crosses.
- **Output**: `CellDeduction forceEmpty` for each empty cell in a 1-star block
- **Benchmark**: 0 direct wins, but **fuels ~38% of all winning steps** — the single most important deduction enabler. Must run early every step.

#### Exact Fill
When a unit (row, column, or region) has exactly as many remaining empty cells as remaining stars needed, and no two of those cells are 8-adjacent, all of them must be stars.
- **Output**: direct `hint (place-star)` or `CellDeduction forceStar`
- **Benchmark**: ~5.3% of winning steps

#### Simple Shapes (`G13_simpleShapes` schema, tier 1)
Small live shapes of a region force marks. The schema enumerates the ways to put the region's remaining stars in its still viable empty cells and reports what every way shares: a cell in all of them is a star, an empty cell that every way touches (or leaves in a row or column that way fills) is a cross. The 2–6 cell shapes are answered in O(1) from `src/logic/techniques/shapePatternCatalog.ts`, which is reused rather than reimplemented. A four-cell 1×4/4×1 strip additionally empties the rest of its row or column, because the region spends that whole line quota. The old body's ordered scan (catalog, strips, L, T, S, other) is gone: a schema states every fact it can, and the resolver picks.
- **Output**: direct `hint` through the schema verifier; `ExclusiveSet`/`AreaDeduction` and `CellDeduction` marks in the pool
- **Benchmark**: ~24.9% of winning steps (#1 or #2 overall)

---

### Exclusion Family

These identify cells that *cannot* be stars because placing one there would prevent some unit from reaching its quota.

#### Exclusion
For each empty cell, checks whether placing a star there would leave any row, column, or region unable to place its remaining required stars (not enough valid cells remain). If yes, the cell must be a cross.
- **Output**: direct `hint (place-cross)`

#### Pressured Exclusion
Same idea as Exclusion but with a deeper check: after placing the hypothetical star and propagating immediate consequences (adjacency crosses, 2×2 crosses), checks again whether any unit is now undersupplied. Catches cases that plain Exclusion misses.
- **Output**: direct `hint (place-cross)`
- **Cost**: expensive (iterates over all empty cells with propagation)

#### Adjacent Exclusion (`G17_adjacentExclusion` schema, tier 2)
For each empty cell, asks whether some unit that still needs stars can place them anywhere but next to that cell. Assuming a star there rules out the cell's eight neighbours, so when the unit's remaining stars no longer fit outside that shadow, the cell is a cross. Regions are checked first, then rows and columns, as the deleted body did; the unit the cell belongs to is not checked, because there the hypothesis hands the unit a star of its own (that reading is G8's).
- **Output**: direct `hint (place-cross)` through the schema verifier; `CellDeduction forceEmpty` in the pool
- **Cost**: nine shadow cells and their units per empty cell, ~4 ms per full pass on a 10×10
- **Status**: a tier-2 schema since the port; `techniques/adjacentExclusion.ts` is gone.

#### Band Block Deficit (`G21_bandBlockDeficit` schema, tier 2)
Within a strip of two rows or columns, 2×2 blocks can absorb at most one star each. If `k` disjoint star-free blocks cover every strip empty cell that does not touch a candidate cell C, then at most `k` of the strip's remaining stars can go there and the rest must touch C — so C is a cross. The rule is the `N = 1` case of adjacent exclusion widened to a two-wide strip.
- **Output**: direct `hint (place-cross)` through the schema verifier; `CellDeduction forceEmpty` in the pool
- **Cost**: an exact cover search over at most `size − 1` blocks per strip, ~1 ms per strip
- **Status**: a tier-2 schema since the port; `techniques/bandBlockDeficit.ts` is gone.

#### Shared Row/Column (`G18_sharedRowColumn` schema, tier 2)
When several regions cannot spend their remaining stars outside one row or column, they fill that unit's quota between them, and the unit's other cells are crosses. The schema takes the first `remaining(unit)` confined regions: each contributes at least one star, so together they account for the whole quota. The deleted body's two branches (one confined region when the unit already holds a star, two when it does not) are the `remaining = 1` and `remaining = 2` cases of that one statement.
- **Output**: direct `hint (place-cross)` through the schema verifier; `CellDeduction forceEmpty` in the pool
- **Cost**: one packing test per unit and region, ~40 per pass on a 10×10
- **Status**: a tier-2 schema since the port; `techniques/sharedRowColumn.ts` is gone.

#### Cross-Empty Patterns
Detects specific configurations where crosses and empty cells in a row/column force structural constraints. Example: a row with exactly 5 crosses and 5 adjacent empties in a known pattern forces the 2nd and 4th empties to be crosses (they cannot both be stars given adjacency).
- **Output**: direct `hint (place-cross)`

#### Cross Pressure
When a row/column has 7 crosses and 3 remaining empty cells (needing 2 stars), and the 3 empties are in a specific adjacency pattern, certain cells are forced. Three adjacent empties: the middle cell must be a star. Non-adjacent patterns: adjacency constraints force crosses.
- **Output**: direct `hint (place-star or place-cross)`

#### Forced Placement
Enumerates all valid star placements for a region. If a cell appears in every valid placement, it must be a star. Also projects: if every valid placement uses column C, other regions' cells in column C may become crosses.
- **Output**: direct `hint (place-star)`

---

### Case Split / Enumeration

#### Line Case-Split
For rows or columns with few remaining empty cells (≤4) and few remaining stars (≤2), enumerates all valid placements. Propagates each placement to fixed point. If a cell is forced in every non-contradictory branch, it is a forced move.
- **Output**: direct `hint (place-star or place-cross)`
- **Cost**: expensive (propagation per branch)
- **Benchmark**: ~332 wins per 1000 puzzles

#### Region Candidates (`G19_regionCandidates` schema, tier 2)
For each region, enumerates all valid subsets of `starsPerUnit` empty cells that satisfy: mutual non-adjacency, no adjacency to existing stars, and row/col quotas. Cells appearing in zero valid subsets must be crosses; cells in all valid subsets must be stars. Up to 22 candidates, as in the deleted body; where G13_simpleShapes also enumerates a region it runs first (tier 1) and this schema adds the larger regions and the quota test.
- **Output**: `CellDeduction forceEmpty/forceStar` in the pool, through the schema verifier
- **Benchmark**: ~30 wins per 200 puzzles; complements Line Case-Split with a region-centered view
- **Status**: a tier-2 schema since the port; `techniques/regionCandidates.ts` is gone.

#### Forcing Chains (Depth-1)
For each empty cell in a constrained unit (≤4 empty cells in its row, column, or region), tests two hypotheses:
1. Place star here + propagate → contradiction means the cell must be a cross.
2. Place cross here + propagate → contradiction means the cell must be a star.
The propagation applies all basic rules (adjacency, 2×2, quota, tightness) to fixed point. Depth-1 only (no recursive branching).
- **Output**: `CellDeduction forceEmpty/forceStar`
- **Benchmark**: ~184 wins per 200 puzzles (~1.9% of steps)

---

### Counting

These analyze groups of cells, rows, columns, and regions to derive lower and upper bounds on star counts, then use those bounds to force moves.

The counting section is **ordered by win rate from benchmark data**. Faster techniques that win more often run before slower ones that rarely win.

#### Overcounting (G6_overcount schema, 479 wins/1000, ~1.0%)
Identifies a set of regions whose valid placements are all confined within a fixed set of rows or columns. If the total star demand equals the line capacity, no other region can use those lines. Other cells in those lines are crosses.
- **Output**: direct `hint (place-cross)`
- **Cost**: expensive
- **Status**: a tier-2 schema since the port; `techniques/overcounting.ts` is gone.

#### Partial Overcounting (folded into G6_overcount, 210 wins/1000, ~0.5%)
Variant of Overcounting that considers partial confinement: some but not all placements are confined. Derives upper bounds on how many stars can land outside the confined area. It is the same rule as Overcounting with the full case as the degenerate partial case, so the two are one schema, `G6_overcount`, in its general form.

#### Locked Outside Footprint (177 wins/1000, ~0.4%)
When a region's "footprint" (the minimal bounding box of its valid placements) is contained within a band of rows/columns, other regions sharing those rows/columns but outside the footprint are constrained.
- **Output**: direct `hint (place-cross)`
- **Cost**: expensive

#### Square Counting (`G12_squareCounting` schema, tier 2)
A band of two adjacent rows or columns needs `remaining` more stars, and those stars can only stand one per non-overlapping 2×2 window along the band. The schema enumerates the packings of windows and states what they share: a cell in every packing is a star, and when every packing uses the same window set, each of those windows holds exactly one star. The window fact is an `exclusive-set` over its four cells, not a `block` deduction: the canonical block deduction addresses windows on even coordinates, and these start anywhere.
- **Output**: `ExclusiveSetDeduction` beside the forced-star cell marks
- **Cost**: a DFS per band (18 bands on a 10×10), the same enumeration the deleted technique ran

#### Undercounting (G5_undercount schema, ~rare wins)
Computes a lower bound on how many stars must fall within a composite shape (union of rows + regions). If the minimum exceeds the cells available outside the shape, some must be stars inside.
- **Output**: `AreaDeduction minStars`
- **Cost**: expensive
- **Status**: a tier-2 schema since the port; `techniques/undercounting.ts` is gone. The old per-cell `countSolutions` confirmation moved to the schema verifier, which every schema hint already goes through.

#### Partial Undercounting (`G20_partialUndercount` schema, tier 2)
The star side of the band-saturation rule that G6 states as crosses. For a band of one to four rows or columns, a region's mandatory contribution is `remaining − (what fits outside)`, those minimums cannot exceed the band's quota, and when they are equal a region whose in-band candidates are exactly its minimum must place all of them. It is not G5: G5 intersects one unit with a region group, this ranges over bands and sums per-region minima, which is what makes the minimum exact.
- **Output**: `ExclusiveSetDeduction` per tight region, beside the forced-star cell marks
- **Cost**: the same 385-band loop as G6, ~40 ms per full pass
- **Status**: a tier-2 schema since the port; `techniques/partialUndercounting.ts` is gone. Its `countSolutions`-free arithmetic is kept whole — the old body never counted solutions, so nothing moved to the verifier.

#### Finned Counts (not implemented)
Case analysis on "fin" cells — cells that are the sole exception in a counting argument. No
rule does this today. The row of that name was a 404-line body with `return null` on its first
statement, kept registered and disabled; it was deleted rather than left as a stub, because a
permanently-null body is a trap for the next technique. A finned count would be a special case
of the `G5_undercount` / `G6_overcount` arithmetic with an exception set, so any future attempt
belongs there, not in a registry row of its own.
- **Output**: none
- **Benchmark**: 0 wins, so nothing observable was lost with the body

---

### Composite / Structural

These build and analyze composite shapes to find forced moves that individual unit analysis cannot see.

#### Composite Shapes (`G14_compositeShapes` schema, tier 3)
A row that meets the union of three regions in a small shape. Two lower bounds on the shape's future stars (the row's quota minus the row's empty cells outside the shape, and the three regions' quota minus their empty cells outside the shape) and one upper bound (the row's quota, the union's quota, the viable empty cells) decide the two cases: the bound fills the shape, so every empty cell in it is a star; or the bound is zero, so none of them is. Rows only, as in the deleted body. The intermediate "at least k of these" case is not stated: the pool reads `starsRequired` as exact, so a lower bound there could be resolved into "the rest are crosses".
- **Output**: `ExclusiveSetDeduction` (stars) or `AreaDeduction` with `maxStars: 0` (crosses), beside the cell marks
- **Cost**: ~1 ms per pass over the 120 region triples × 10 rows

#### Squeeze (`G10_squeeze` schema, tier 2)
Identifies a unit and a region that cannot spend their quotas apart: if the viable cells they share are exactly as many as the two quotas still need there, all of them are stars. The rule is a schema now, not a registry row.
- **Output**: `ExclusiveSetDeduction` beside the forced-star cell marks
- **Cost**: one pass over the 20 units × 10 regions (~5ms per hint)

#### Set Differentials (`G11_setDifferentials` schema, tier 2)
Two overlapping composites of one unit and their difference: an upper bound on the larger shape minus a lower bound on the smaller one caps what the difference can hold, and a lower bound minus an upper bound floors it. The technique body this replaces was disabled and returned null; the schema is the corrected set arithmetic.
- **Output**: `AreaDeduction` (crosses) or `ExclusiveSetDeduction` (stars), beside the cell marks

---

### Shape / Pattern Idiosyncrasies

These handle special regional shapes and spatial patterns that arise in practice.

#### At Sea (`G31_atSea` schema, tier 3)
A unit whose remaining cells are all claimed by tight units, i.e. units that have exactly as many empty cells left as stars still to place, must put its stars in those cells. Rows, columns and regions are all checked, in that order. The rule is a schema now, not a registry row.
The old body's `place-cross` arm is not ported: it crossed the unclaimed cells of a unit that had exactly as many empties as stars left, which contradicts the count it reasoned from, so it was unsound whenever it fired. Nothing observable was lost; the rule never won a hint on the example board or the regression positions.
- **Output**: `AreaDeduction` for each claiming unit and an `ExclusiveSetDeduction` over the isolated cells, beside the forced-star cell marks
- **Benchmark**: 9 wins/1000 as a technique; 0 on the example-board walk, where G2 reaches the same cells first

#### Kissing Ls
When two L-shaped regions share a corner (they "kiss"), the geometric constraints from both needing 2 stars each force specific placements. Hard-coded for the L+L kissing configuration.
- **Output**: direct `hint`
- **Benchmark**: 1 win/1000

#### The M
Handles M-shaped regions (two peaks, one valley). The shape's adjacency constraints combined with the 2-star requirement force the stars to specific cells.
- **Output**: direct `hint`
- **Benchmark**: 1 win/1000

#### Pressured Ts
T-shaped regions under external pressure (surrounding crosses, adjacent stars, 2×2 blocks) have limited valid placements. When the pressure reduces options to a forced outcome, this fires.
- **Output**: direct `hint`
- **Benchmark**: 0 wins across 1000 puzzles

#### Fish (X-Wing / Swordfish)
If N base rows (or columns) have all their valid star positions confined to the same N cover columns (or rows), AND the total remaining stars in the base rows equals the total remaining capacity of the cover columns, the cover columns receive all their remaining stars from the base rows. Any cell in the cover columns outside the base rows must be a cross.

The `totalBaseRemaining === totalCoverRemaining` equality check is essential for correctness when `starsPerUnit > 1`. For `starsPerUnit=1` this always holds automatically; for 2-star puzzles it can fail if base rows are partially satisfied.
- **Output**: direct `hint (place-cross)`
- **Benchmark**: ~18 wins/1000

#### N Rooks
Uses the 2×2 block structure of the 10×10 grid to analyze how blocks in rows and columns constrain placements. Named after the N-rooks problem from combinatorics.
- **Output**: `CellDeduction` or `AreaDeduction`
- **Benchmark**: 11 direct wins/1000, fuels 52 downstream

---

### Schema-Based Logic

#### Schema-Based Logic (109 wins/1000)
A rule-based engine that applies pre-coded logical schemas (patterns of band/region/row relationships) to derive forced moves. Schemas include band budget constraints, exclusive region confinement, and intersection arguments. Each schema is verified against the current puzzle state before a deduction is made.
- **Output**: `AreaDeduction` or direct `hint`
- **Cost**: expensive (checks many schemas)

#### Entanglement Patterns (14 wins/1000)
Uses pre-computed JSON pattern specs that describe geometric relationships between placed stars. Matches the current board against the pattern library and fires when a known entanglement configuration is detected.
- **Schema**: `G29_entanglementPatterns`, tier 3, priority 29
- **Output**: `CellDeduction` (forced crosses), each proved by `verifyForcedCells` before it is emitted
- **Cost**: expensive (pattern matching across board)

---

### Search / Uniqueness

These are last-resort techniques that rely on backtracking search or solution counting. Correct but expensive; only run when all other techniques are exhausted.

#### Entanglement
When multiple units have limited placements with complex interdependencies, analyzes constraint interactions through constrained enumeration. More thorough than Entanglement Patterns but slower.
- **Schema**: `G30_entanglement`, tier 3, priority 30
- **Output**: `CellDeduction` (forced stars or crosses), verified by the runtime before it is shown
- **Cost**: O(n³+) over constrained units, expensive

#### By a Thread (209 wins/1000)
For each empty cell, counts solutions under the "star here" and "cross here" hypotheses. If one hypothesis produces 0 solutions, the other must be true. If one hypothesis produces a unique solution and the other has ≥2, the forced move is the one that leads to the unique solution.

This is essentially a backtracking solver called per cell. It is correct for any solvable puzzle but costs O(cells × backtrack_time). Avg 29495ms wasted by preceding techniques before it wins.
- **Output**: direct `hint (place-star or place-cross)`
- **Benchmark**: 209 wins/1000 (~0.4%)

#### By a Thread at Sea (`G32_byAThreadAtSea` schema, tier 3)
Combines By a Thread's hypothesis split with At Sea's isolation condition: only cells that sit in a tight unit are split, and a cross there breaks the unit's quota outright. A branch schema now: `branch()` reports the star case and the cross case with the propagation contradiction that kills one of them, and the counting half lives in the branch pass (`verification/branchCompletion.ts`).
It answers on "no completion" instead of the technique's "exactly one against more", so it is sound without assuming the board has a unique solution, and it fires on some states where the technique waited for its count to line up. On a consistent board G16_byAThread reaches the same dead case first, so the pass resolves it there.
- **Output**: the two cases; the pass negates the dead one into a cell mark
- **Benchmark**: 0 direct wins, rarely fires

---

## Deduction Enablers vs. Direct Winners

Some techniques never directly produce a hint but are essential because they feed the deduction pool:

| Technique | Cost | Direct wins | Downstream wins fueled | Notes |
|---|---|---|---|---|
| 2×2 Blocks | ~2s/1000 | 0 | ~38% of all steps | Must run early every step |
| Composite Shapes | ~91s/1000 | 0 | ~46/1000 | Very expensive enabler |
| Squeeze | ~44s/1000 | 0 | ~50/1000 | Expensive enabler |
| N Rooks | ~1s/1000 | 11 | 52 | Both direct and enabler |

The key insight: `accumulatedDeductions` persists across all techniques in a single solver step. When 2×2 Blocks marks 3 cells as `forceEmpty`, and then Exact Fill marks 2 cells as `forceStar`, `analyzeDeductionsWithContext` combines all 5 deductions. If the combination resolves to a hint, Exact Fill gets credit — but 2×2 was the silent prerequisite.

If you move a deduction enabler *after* the technique that consumes its output, the consumer never sees the enabler's deductions in the same step, breaking the chain.

---

## Ordering Summary

```
Basics (cheap, high win rate, deduction seeds)
  Trivial Marks → Locked Row/Col → Saturation → Adjacent Row/Col
  → 2×2 Blocks → Exact Fill → Simple Shapes (`G13_simpleShapes`)

Exclusion family (O(n²), medium cost)
  Exclusion → Pressured Exclusion → Adjacent Exclusion
  → Band Block Deficit → Shared Row/Col
  → Cross-Empty Patterns → Cross Pressure → Forced Placement

Case split / enumeration
  Line Case-Split → Region Candidates → Forcing Chains

Counting (ordered by win rate: high → low)
  Overcounting + Partial Overcounting (G6_overcount schema)
  → Locked Outside Footprint → Square Counting (`G12_squareCounting`)
  → Undercounting (G5_undercount schema) → Partial Undercounting
  → Composite Shapes (`G14_compositeShapes`) → Squeeze (`G10_squeeze`)
  → Set Differentials (`G11_setDifferentials`)
  (Finned Counts: no rule; the row was deleted)

Shape idiosyncrasies (rare, specific)
  At Sea → Kissing Ls → The M → Pressured Ts → Fish → N Rooks

Schema / pattern matching
  Schema-Based Logic → Entanglement Patterns

Search / uniqueness (last resort)
  Entanglement → By a Thread → By a Thread at Sea
```

### Why Overcounting before Undercounting?

From 1000-puzzle benchmark:
- Overcounting: **479 wins**, avg 3319ms wasted before winning
- Undercounting: **near-zero wins**, slow
- Partial Undercounting: **24 wins**, avg **16622ms wasted** before winning

Running Partial Undercounting before Overcounting wastes up to 16 seconds on puzzles where Overcounting would have found the answer in ~300ms. The previous order was purely conceptual ("under before over"); the current order is empirical.

### Why 2×2 Blocks runs in Basics, not Counting?

2×2 Blocks emits `CellDeduction forceEmpty` immediately and cheaply (one pass over the board, ~0.25ms). It fuels ~38% of all winning steps. If it ran in the Counting section, every technique before it (exclusion, forced placement, line case-split, etc.) would run without the 2×2 cross information in the pool for that step, potentially missing deductions that depend on it.
