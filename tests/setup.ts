// Keep debug chatter out of the test output, but leave warnings and errors
// visible: the solver's slow-technique warning goes through console.warn and is
// a signal, not noise (specs/product-review-2026-11.md P0-5).
console.log = () => {};
console.debug = () => {};

// Polyfill requestAnimationFrame for jsdom (it may not be available or may hang in test environment)
// Always use setTimeout-based implementation in tests to avoid hanging
if (typeof window !== 'undefined') {
  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    // Use setTimeout as fallback for test environment to avoid hanging
    // This ensures the promise resolves immediately
    return setTimeout(() => {
      try {
        callback(performance.now());
      } catch (e) {
        // Ignore errors in test environment
      }
    }, 0) as unknown as number;
  };
  
  if (!window.cancelAnimationFrame) {
    window.cancelAnimationFrame = (id: number) => {
      clearTimeout(id);
    };
  }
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
