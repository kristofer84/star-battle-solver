/**
 * Yield control back to the host so a long-running computation does not freeze
 * the UI or starve the event loop.
 *
 * The frame itself belongs to the host: this used to schedule two
 * `requestAnimationFrame` turns directly, which is one of the reasons every
 * logic test needed a frame shim and why `src/logic` could not run as plain
 * modules (review P1-14). It now asks the active solver context, whose browser
 * implementation (`src/utils/browserSolverContext.ts`) awaits one animation
 * frame and whose default (node, tests, benchmark) resolves immediately.
 *
 * Still two turns, for the reason the original two had: an rAF callback runs
 * *before* its frame is painted, so only the second turn guarantees that the
 * frame the first one burned has actually been drawn. In node the two turns
 * collapse into two resolved promises, which is the whole of the speedup.
 */
import { contextYield, resolveSolverContext, type SolverContext } from './solverContext';

export async function yieldToBrowser(context?: SolverContext): Promise<void> {
  const ctx = resolveSolverContext(context);
  await contextYield(ctx, 'frame');
  await contextYield(ctx, 'frame');
}
