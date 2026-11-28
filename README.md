# Star Battle 10×10 · 2★ Logic Solver

Front-end only Star Battle helper built with Vite + Vue 3 + TypeScript. The goal is to provide **purely logical**, step-by-step hints for 10×10, 2-star puzzles, following techniques from “A Star Battle Guide” by Kris De Asis (sections 1–4).

## Getting started

Requires Node 20 or newer and pnpm (the package manager the deploy workflow uses;
`npm install` works too, but do not commit the resulting `package-lock.json`).

```bash
pnpm install
pnpm run dev
```

Open the printed local URL in your browser. To work on the solver only, run
`pnpm run typecheck` and `pnpm test`.

## Modes

- **Editor mode**: assign each cell to a region (1–10). You must cover all 100 cells and use every region id at least once before switching to Play mode.
- **Play mode**: place stars and crosses manually, request hints, and apply them.

## Scripts

- `pnpm run dev` – start Vite dev server.
- `pnpm run build` – build static assets for deployment (e.g. GitHub Pages).
- `pnpm run preview` – preview the production build locally.
- `pnpm run typecheck` – `vue-tsc --noEmit` over `src/` and `tests/`.
- `pnpm test` – run the Vitest suite (about 12 minutes; `pnpm run test:slow` runs
  only the board-sized walks).
- `pnpm run benchmark` – technique timings into `benchmark-data.json`.

### GitHub Pages

If you deploy under a GitHub Pages subpath, set `base` in `vite.config.ts` to your repository name, for example:

```ts
export default defineConfig({
  base: '/star-battle-solver/',
  plugins: [vue()],
});
```


