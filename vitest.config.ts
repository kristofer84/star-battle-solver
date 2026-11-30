import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

/**
 * Environment rule: logic tests run in node, UI/store tests declare jsdom.
 *
 * - Default is `node`. Everything under `src/logic` and `src/types` is pure
 *   functions over a board; none of it touches `document`, `window` or
 *   `localStorage`, so a jsdom window per test file is pure startup cost plus
 *   a fresh global scope, and it makes `localStorage` state leak between tests
 *   inside a file. Measured on this machine: `environment` time is 1-7 ms per
 *   file running in node vs 3.4 s total for a single-file jsdom run.
 * - A file that does need the DOM opts in with a docblock on line 1:
 *
 *       // @vitest-environment jsdom
 *
 *   Grep the candidate set before moving a file between environments:
 *
 *       grep -rlE '\b(document|window|localStorage|navigator)\b|store/puzzleStore' \
 *         tests src
 *
 *   `src/store/puzzleStore.ts` reads `localStorage` at module load (its own
 *   `typeof window === 'undefined'` guards make it safe under node, but a test
 *   that asserts store behaviour belongs in jsdom so it exercises the real
 *   branch). Today that is `tests/playToolsAndEditorUndo.test.ts` only.
 *   Nothing under `src/logic` imports the store any more: the DOM and the store
 *   reach the solver only through the injected `SolverContext` (review P1-14),
 *   and `tests/logicLayerImports.test.ts` fails if that changes. Tests that call
 *   `findNextHint` therefore get the headless default context: no callbacks, no
 *   frame yield, no store writes.
 * - `tests/setup.ts` installs no DOM globals of its own any more; it only
 *   silences `console.log`/`console.debug` and resets the module caches.
 *
 * Slow split lives in package.json (`test:fast` / `test:slow`), not here, so a
 * plain `vitest run` / `npm test` always covers the whole suite.
 */
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/__tests__/**/*.test.ts'],
    testTimeout: 30000, // 30 seconds default timeout
    hookTimeout: 30000, // 30 seconds for hooks
    setupFiles: ['./tests/setup.ts'],
    // Parallelism: files are fork-isolated by default
    // (`fileParallelism: true`, pool `forks`), and vitest groups files by
    // environment before forking (`groupFilesByEnv`), so one pool is node and
    // one is jsdom. With `node` as the default, all but one collected test file
    // never build a jsdom window; only the file carrying the docblock does.
    // maxWorkers is left at vitest's default (one fork per CPU) because the
    // board-sized walks in the slow set are CPU bound.
  },
});
