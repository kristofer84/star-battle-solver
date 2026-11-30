/**
 * The one seam between `src/logic` and the world around it.
 *
 * Everything the solver needs from its host — progress reporting, a frame to
 * paint on, a clock, a cancellation signal, the disabled-technique list and the
 * sinks for the deduction pool and the developer log — arrives through a
 * {@link SolverContext}. Nothing under `src/logic` imports the store or touches
 * `requestAnimationFrame` directly any more (review P1-14): the browser wiring
 * lives in `src/utils/browserSolverContext.ts`, and every default here is a
 * pure no-op so the same modules run in node, in a worker, and in the
 * benchmark.
 *
 * Three levels, in resolution order:
 *
 * 1. an explicit argument (`findNextHint(state, ctx)`);
 * 2. the active context, installed for the duration of one hint attempt
 *    ({@link setActiveSolverContext}) so that deeply nested helpers which
 *    cannot take a parameter — `schemas/helpers/bandHelpers.ts` reads the solve
 *    signal inside its search loop — see the same context as their caller;
 * 3. the installed context ({@link installSolverContext}), the browser entry
 *    point's wiring;
 * 4. {@link defaultSolverContext}: no callbacks, `yield` resolves immediately.
 */

import type { TechniqueId } from '../types/hints';
import type { Deduction } from '../types/deductions';

/** Why the solver is handing control back. */
export type YieldReason = 'frame' | 'tick';

/**
 * The shape `puzzleStore.LogEntry` has. Duplicated here on purpose: the logic
 * layer must not import from `src/store`, and the browser context assigns an
 * entry of this shape to `addLogEntry`, so a drift between the two is a
 * compile error at the assignment (`src/utils/browserSolverContext.ts`).
 */
export interface SolverLogEntry {
  timestamp: number;
  technique: string;
  timeMs: number;
  message: string;
  testedTechniques: Array<{ technique: string; timeMs: number }>;
  contributingTechniques?: string[];
}

export interface SolverContext {
  /**
   * The label to show while the solver works: a technique name, a
   * `Schema: <id>` during the schema pass, or `null` when it is done. Replaces
   * the `store.currentTechnique` writes.
   */
  onProgress?(label: string | null): void;
  /**
   * The label currently shown, so a nested pass can restore it when it ends.
   * Only meaningful together with {@link onProgress}.
   */
  progress?(): string | null;
  /**
   * Hand control back to the host. `frame` asks for a paint (the browser
   * context awaits `requestAnimationFrame`), `tick` for a macrotask break.
   * The default resolves immediately, which is what makes a node run of the
   * solver spend its time in the solver.
   */
  yield?(reason: YieldReason): Promise<void>;
  /** Clock for every deadline in the solver. Defaults to `performance.now()`. */
  now?(): number;
  /**
   * Absolute `now()` ceiling for one hint attempt, when the caller wants a
   * tighter bound than the per-technique budgets.
   */
  deadlineMs?: number;
  /** Cooperative cancellation. The browser context reads the store live. */
  signal?: AbortSignal | null;
  /** Techniques the user turned off. Empty by default. */
  disabledTechniques?: readonly TechniqueId[];
  /**
   * The deduction pool the UI shows. `generated` is passed only when the
   * deduction statistics panel should be refreshed with it as well.
   */
  onDeductions?(used: Deduction[], generated?: Deduction[]): void;
  /** The developer log. */
  onLog?(entry: SolverLogEntry): void;
  /** The spinner. */
  onThinking?(thinking: boolean): void;
}

/** `performance.now()` where it exists, `Date.now()` where it does not. */
export function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * The context a plain module run gets: nothing is reported, nobody is asked to
 * paint, and `yield` is a resolved promise. This is what the benchmark and the
 * node test run use, and it is why neither needs a `requestAnimationFrame`
 * polyfill or a jsdom window any more.
 */
export const defaultSolverContext: SolverContext = {
  yield: () => Promise.resolve(),
  now: defaultNow,
  signal: null,
  disabledTechniques: [],
};

let installedContext: SolverContext | null = null;
let activeContext: SolverContext | null = null;

/**
 * Wire the host's context once, at the application entry point. The browser
 * calls this from `src/main.ts` with `createBrowserContext(store)`; nothing
 * under `src/logic` calls it.
 */
export function installSolverContext(context: SolverContext): void {
  installedContext = context;
}

/** The installed context, or null when no host installed one (node, tests). */
export function installedSolverContext(): SolverContext | null {
  return installedContext;
}

/**
 * Scope a context to one hint attempt, so nested helpers that cannot take a
 * parameter see it. Returns the previous value; `findNextHint` restores it in
 * its `finally`.
 */
export function setActiveSolverContext(context: SolverContext | null): SolverContext | null {
  const previous = activeContext;
  activeContext = context;
  return previous;
}

/** Explicit argument, else the active scope, else the installed host, else the default. */
export function resolveSolverContext(context?: SolverContext): SolverContext {
  return context ?? activeContext ?? installedContext ?? defaultSolverContext;
}

/**
 * The ambient solve signal, for helpers that run inside a schema's `apply()`
 * and have no parameter to carry one (`schemas/helpers/bandHelpers.ts`).
 */
export function activeSolveSignal(): AbortSignal | null {
  return (activeContext ?? installedContext)?.signal ?? null;
}

/** Clock of a context, falling back to the default. */
export function contextNow(context: SolverContext): number {
  return context.now ? context.now() : defaultNow();
}

/** Yield through a context, falling back to an immediate resolve. */
export function contextYield(context: SolverContext, reason: YieldReason): Promise<void> {
  return context.yield ? context.yield(reason) : Promise.resolve();
}
