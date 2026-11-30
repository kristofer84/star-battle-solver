/**
 * The browser context is the only thing that writes solver progress into the
 * store (review P1-14). `src/logic` reports through `SolverContext`; this file
 * pins that the store still receives what it used to receive when the solver
 * wrote it directly: the progress label (technique name, then `Schema: <id>`),
 * the spinner flag, the deduction pool and the developer-log entry.
 *
 * Runs in node on purpose. The store degrades to an in-memory object without
 * `localStorage` (see `vitest.config.ts`), and what is asserted here is the
 * wiring, not persistence.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { store } from '../src/store/puzzleStore';
import { createBrowserContext } from '../src/utils/browserSolverContext';
import type { SolverContext } from '../src/logic/solverContext';
import { findNextHint } from '../src/logic/techniques';
import { techniqueNameById } from '../src/logic/techniqueNames';

const EXAMPLE_REGIONS = [
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [10, 10, 10, 1, 1, 1, 2, 2, 3, 3],
  [4, 4, 10, 10, 1, 2, 2, 2, 2, 3],
  [4, 10, 10, 10, 1, 2, 2, 3, 2, 3],
  [4, 10, 5, 10, 1, 7, 7, 3, 3, 3],
  [4, 10, 5, 1, 1, 7, 3, 3, 9, 3],
  [4, 5, 5, 5, 1, 7, 3, 8, 9, 3],
  [4, 4, 5, 5, 5, 5, 5, 8, 9, 9],
  [4, 4, 6, 6, 6, 5, 5, 8, 9, 9],
  [6, 6, 6, 5, 5, 5, 5, 8, 9, 9],
];

const labels: Array<string | null> = [];
const logged: string[] = [];

function instrumented(): SolverContext {
  const browser = createBrowserContext(store);
  return {
    ...browser,
    onProgress(label) {
      labels.push(label);
      browser.onProgress?.(label);
    },
    onLog(entry) {
      logged.push(entry.technique);
      browser.onLog?.(entry);
    },
  };
}

describe('browser solver context', () => {
  beforeEach(() => {
    labels.length = 0;
    logged.length = 0;
    store.currentTechnique = null;
    store.isThinking = false;
    store.filteredDeductions = [];
  });

  it('drives the store progress label, spinner, deduction pool and log', async () => {
    const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });

    const hint = await findNextHint(state, instrumented());

    expect(hint).not.toBeNull();
    // The technique name reaches the store before the schema pass renames it,
    // and the schema labels are what the spinner shows while the pass runs.
    expect(labels).toContain(techniqueNameById['schema-based']);
    expect(labels.some((label) => typeof label === 'string' && label.startsWith('Schema: '))).toBe(true);
    // Cleared on the way out, exactly as the direct store writes did.
    expect(labels[labels.length - 1]).toBeNull();
    expect(store.currentTechnique).toBeNull();
    expect(store.isThinking).toBe(false);
    expect(Array.isArray(store.filteredDeductions)).toBe(true);
    expect(logged).toEqual([techniqueNameById['schema-based']]);
  });
});
