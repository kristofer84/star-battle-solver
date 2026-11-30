# Star Battle 10x10, 2 stars

A front-end Star Battle hint app for 10x10 puzzles with two stars per row, column and region. It gives one logical deduction at a time, never a guess, and names the technique that found it.

## Screenshot

<!-- Screenshot slot: capture play mode as images/board.png, then uncomment the line below. -->
<!-- ![Star Battle board in play mode: a 10x10 grid divided into ten coloured regions, with stars and crosses placed, and the hint card on the right naming the technique behind the current hint.](images/board.png) -->

Not captured yet; the image belongs at `images/board.png`.

## Run locally

Node 20 and pnpm 10, matching `.github/workflows/`.

```bash
pnpm install
pnpm run dev        # http://localhost:5173
```

```bash
pnpm run typecheck  # vue-tsc --noEmit over src and tests
pnpm run test:fast  # suite minus the board-sized, property and regression walks
pnpm test           # full Vitest suite
```

`pnpm run build` writes `dist/`, `pnpm run preview` serves it.

## Deployment

`.github/workflows/deploy.yml` builds on every push to `main` or `master` and publishes `dist/` to GitHub Pages, setting `VITE_BASE_PATH` to `/<repository-name>/`. `.github/workflows/ci.yml` runs typecheck and build on pushes and pull requests; the test step there is `continue-on-error: true` until the known failures listed in `specs/product-review-2026-11.md` are fixed.

## Where hints come from

`src/logic/techniques.ts` holds `techniquesInOrder`: one registry row, `schema-based`, which is every rule. The counting and exclusion rows it replaced are schemas `G1`-`G35` now, and the two disabled bodies (`finned-counts`, `set-differentials`) are gone: finned counting is not implemented, and `set-differentials` became `G11_setDifferentials`. Each hint request runs the cheap tier first and escalates to the expensive tier only when nothing fired. A technique either returns a hint directly or emits partial deductions; those accumulate in a pool in `src/logic/mainSolver.ts`, where a later technique can resolve them into a forced cell. Schema hints are checked before display by `src/logic/schemas/verification/schemaHintVerifier.ts` and entanglement-pattern hints by `src/logic/verification/forceVerifier.ts`, both via `countSolutions` under a budget. Six guide rules have already moved into the schema engine as `G1` to `G6` (two of them merged into `G6`; listed in `TECHNIQUES.md`); `specs/schema-engine.md` is the target for the rest, and `TECHNIQUES.md` describes each rule and marks which are now schemas.
