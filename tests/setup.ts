// Keep debug chatter out of the test output, but leave warnings and errors
// visible: the solver's slow-technique warning goes through console.warn and is
// a signal, not noise (specs/product-review-2026-11.md P0-5).
console.log = () => {};
console.debug = () => {};

// requestAnimationFrame shim, installed per-global and only when absent.
//
// This is load-bearing, not cosmetic: `findNextHint` (src/logic/techniques.ts)
// and the schema runtime await a bare `requestAnimationFrame` to yield a frame
// before each expensive technique. jsdom does not implement rAF (and node has
// none at all), so without a shim the solver throws
// `ReferenceError: requestAnimationFrame is not defined`.
//
// It is guarded so it never creates a browser: with `environment: 'node'`
// (the default, see vitest.config.ts) `window` does not exist and only the two
// globalThis branches run. jsdom aliases `globalThis` to `window`, so the
// global branches cover it; the explicit window branch below keeps the previous
// behaviour of replacing jsdom's native rAF, because a real paint callback can
// stall a test.
const rafShim = (callback: FrameRequestCallback): number =>
  setTimeout(() => {
    try {
      callback(performance.now());
    } catch {
      // Ignore errors in test environment
    }
  }, 0) as unknown as number;

const cafShim = (id: number): void => {
  clearTimeout(id);
};

if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = rafShim;
}

if (typeof globalThis.cancelAnimationFrame !== 'function') {
  globalThis.cancelAnimationFrame = cafShim;
}

if (typeof window !== 'undefined') {
  window.requestAnimationFrame = rafShim;
  window.cancelAnimationFrame = cafShim;
}

// Module-level caches keep the last board they saw. When a test calls a
// technique directly (instead of findNextHint, which clears on the way out),
// the next test can inherit another board's cache and pick a different cell.
// Reset them between tests so a run is deterministic.
import { beforeEach } from 'vitest';
import { clearActivePuzzleCache } from '../src/logic/puzzleCache';
import { clearVerificationCache } from '../src/logic/schemas/verification/verificationCache';
import { clearPackingCache } from '../src/logic/schemas/helpers/blockPacking';

beforeEach(() => {
  clearActivePuzzleCache();
  clearVerificationCache();
  clearPackingCache();
});
