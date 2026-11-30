// Keep debug chatter out of the test output, but leave warnings and errors
// visible: the solver's slow-technique warning goes through console.warn and is
// a signal, not noise (specs/product-review-2026-11.md P0-5).
console.log = () => {};
console.debug = () => {};

// No `requestAnimationFrame` shim any more (review P1-14). The solver used to
// await a bare rAF before each expensive technique, which forced this shim into
// every test file; the frame now comes from the injected `SolverContext`
// (`src/logic/solverContext.ts`), whose default resolves immediately, and only
// the browser implementation (`src/utils/browserSolverContext.ts`) touches rAF.
// A logic test that needs a frame installs a context instead of a global.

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
