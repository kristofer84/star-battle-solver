/**
 * What the UI is allowed to know about the guide's tiers (review P2-7).
 *
 * Every rule the solver runs is a schema now: `src/logic/techniques.ts` holds
 * one live registry row (`schema-based`), so "which technique produced this
 * hint" stopped being a useful question. What is still useful is where the rule
 * sits in the learning order, and that already exists as `Schema.tier` (1..5,
 * matching the sections of `TECHNIQUES.md`). This module reads the tier from
 * the schema registry instead of keeping a second list of technique ids that
 * would drift the moment a schema is added.
 *
 * Provenance comes from the hint id: the direct path names its schema
 * (`schemaHintVerifier.ts` builds `schema-verified-<schemaId>-<timestamp>`),
 * and the deduction path (`main-solver-<n>`) is built from the plain pass only,
 * which is every schema's `apply()` and never a branch schema. So a hint is a
 * branch-schema hint exactly when its id names a schema that implements
 * `branch()`.
 */

import { getAllSchemas, getBranchSchemas, getSchema } from '../logic/schemas/registry';
import type { Schema } from '../logic/schemas/types';
import type { Hint } from '../types/hints';

/**
 * Guide sections, by tier number. `TECHNIQUES.md` groups the rules the same
 * way; the numbers are the source and these are the labels for them.
 */
const TIER_LABELS: Record<number, string> = {
  1: 'Basics',
  2: 'Exclusion and counting',
  3: 'Case analysis and shapes',
  4: 'Cleanup',
  5: 'Uniqueness',
};

/** "Basics" for tier 1, "Tier 7" for a tier with no label yet. */
export function tierLabel(tier: number): string {
  return TIER_LABELS[tier] ?? `Tier ${tier}`;
}

/** "Tier 1 · Basics". */
export function tierHeading(tier: number): string {
  return `Tier ${tier} · ${tierLabel(tier)}`;
}

/**
 * The schema id inside a direct schema hint id, or null for the deduction-path
 * hints (`main-solver-<n>`) and anything else that does not name one.
 */
export function schemaIdFromHintId(hintId: string): string | null {
  const match = /^schema-verified-(.+)-(\d+)$/.exec(hintId);
  return match ? match[1] : null;
}

/** The schema that produced a hint directly, or null. */
export function schemaForHint(hint: Pick<Hint, 'id'> | null | undefined): Schema | null {
  const id = schemaIdFromHintId(hint?.id ?? '');
  if (!id) return null;
  return getSchema(id) ?? null;
}

/** True when the id names a schema that reasons by cases. */
export function isBranchSchemaId(schemaId: string | null): boolean {
  if (!schemaId) return false;
  return getBranchSchemas().some((schema) => schema.id === schemaId);
}

/**
 * True when the hint was produced by a case split rather than a counting rule.
 * This is the "case analysis" label the panel shows (P2-8) and the thing the
 * "Allow case analysis" toggle filters on.
 */
export function isCaseAnalysisHint(hint: Pick<Hint, 'id'> | null | undefined): boolean {
  return isBranchSchemaId(schemaIdFromHintId(hint?.id ?? ''));
}

/**
 * Header label for a hint: "Tier 1 · Basics", or "Tier 3 · Case analysis" for a
 * branch schema, which says what the rule does instead of naming the file.
 * Null when the hint does not name a schema (deduction-path hints), so the
 * caller keeps whatever label it already had.
 */
export function hintTierLabel(hint: Pick<Hint, 'id'> | null | undefined): string | null {
  const schema = schemaForHint(hint);
  if (!schema) return null;
  if (isBranchSchemaId(schema.id)) return `Tier ${schema.tier} · Case analysis`;
  return tierHeading(schema.tier);
}

export interface TierGroup {
  tier: number;
  heading: string;
  /** Rule ids in this tier, in the registry's own order. */
  schemaIds: string[];
  /** How many of those reason by cases. */
  branchCount: number;
}

/** Every registered rule, grouped by guide tier, tiers ascending. */
export function schemasByTier(): TierGroup[] {
  const branchIds = new Set(getBranchSchemas().map((schema) => schema.id));
  const groups = new Map<number, TierGroup>();
  for (const schema of getAllSchemas()) {
    let group = groups.get(schema.tier);
    if (!group) {
      group = { tier: schema.tier, heading: tierHeading(schema.tier), schemaIds: [], branchCount: 0 };
      groups.set(schema.tier, group);
    }
    group.schemaIds.push(schema.id);
    if (branchIds.has(schema.id)) group.branchCount++;
  }
  return [...groups.values()].sort((a, b) => a.tier - b.tier);
}

/* ------------------------------------------------------------------------- */
/* "Allow case analysis" preference (P2-8)                                    */
/* ------------------------------------------------------------------------- */

export const CASE_ANALYSIS_STORAGE_KEY = 'sbs:allowCaseAnalysis';

/**
 * Default on: the branch pass is the last tier, it only runs when no plain rule
 * fires, and on the example board it never changes the answer (see
 * `BRANCH_SCHEMAS_ENABLED` in `schemas/runtime.ts`).
 */
export function readAllowCaseAnalysis(storage: Pick<Storage, 'getItem'> | null | undefined): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(CASE_ANALYSIS_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeAllowCaseAnalysis(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  allowed: boolean,
): void {
  if (!storage) return;
  try {
    storage.setItem(CASE_ANALYSIS_STORAGE_KEY, allowed ? 'on' : 'off');
  } catch {
    // A private-mode storage that throws is not a reason to break the toggle.
  }
}
