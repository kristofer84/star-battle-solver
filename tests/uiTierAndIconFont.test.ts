// @vitest-environment jsdom
/**
 * Guards the two UI-only helpers the P2 rows added:
 *
 * - `src/components/techniqueGuide.ts`: the tier and case-analysis labels come
 *   from the schema registry (`Schema.tier`, `branch()`), not from a second
 *   table of technique ids, so these tests assert the derivation rather than
 *   the numbers.
 * - `src/components/iconFontGuard.ts`: when the third-party icon font does not
 *   arrive, the icon spans must be hidden instead of rendering their ligature
 *   names as text.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { initSchemas } from '../src/logic/schemas/index';
import { getAllSchemas, getBranchSchemas } from '../src/logic/schemas/registry';
import {
  CASE_ANALYSIS_STORAGE_KEY,
  hintTierLabel,
  isBranchSchemaId,
  isCaseAnalysisHint,
  readAllowCaseAnalysis,
  schemaIdFromHintId,
  schemasByTier,
  tierHeading,
  writeAllowCaseAnalysis,
} from '../src/components/techniqueGuide';
import {
  ICON_FONT_MISSING_CLASS,
  applyIconFontState,
  iconFontStateFromFaces,
  type FontFaceLike,
} from '../src/components/iconFontGuard';

beforeAll(() => {
  initSchemas();
});

describe('tier labels', () => {
  it('names the guide sections the registry uses', () => {
    expect(tierHeading(1)).toBe('Tier 1 · Basics');
    expect(tierHeading(3)).toBe('Tier 3 · Case analysis and shapes');
  });

  it('falls back to the bare number for a tier with no label', () => {
    expect(tierHeading(9)).toBe('Tier 9 · Tier 9');
  });
});

describe('hint provenance', () => {
  it('reads the schema id out of a direct schema hint', () => {
    expect(schemaIdFromHintId('schema-verified-G5_undercount-1699999999999')).toBe('G5_undercount');
  });

  it('returns null for the deduction-path hint ids, which name no schema', () => {
    expect(schemaIdFromHintId('main-solver-17')).toBeNull();
    expect(schemaIdFromHintId('')).toBeNull();
  });

  it('labels a hint with the tier of the schema that produced it', () => {
    const schema = getAllSchemas().find((candidate) => !isBranchSchemaId(candidate.id));
    expect(schema).toBeDefined();
    const label = hintTierLabel({ id: `schema-verified-${schema!.id}-1` });
    expect(label).toBe(tierHeading(schema!.tier));
  });

  it('says "case analysis" for a branch schema instead of naming the tier', () => {
    const branch = getBranchSchemas()[0];
    expect(branch).toBeDefined();
    expect(isCaseAnalysisHint({ id: `schema-verified-${branch.id}-42` })).toBe(true);
    expect(hintTierLabel({ id: `schema-verified-${branch.id}-42` })).toBe(
      `Tier ${branch.tier} · Case analysis`,
    );
  });

  it('does not call a plain-schema or deduction-path hint case analysis', () => {
    const plain = getAllSchemas().find((candidate) => !isBranchSchemaId(candidate.id));
    expect(isCaseAnalysisHint({ id: `schema-verified-${plain!.id}-1` })).toBe(false);
    expect(isCaseAnalysisHint(null)).toBe(false);
    expect(isCaseAnalysisHint({ id: 'main-solver-3' })).toBe(false);
  });

  it('gives no tier label when the hint names no schema', () => {
    expect(hintTierLabel({ id: 'main-solver-3' })).toBeNull();
    expect(hintTierLabel(null)).toBeNull();
  });
});

describe('schemasByTier', () => {
  it('groups every registered rule once, tiers ascending', () => {
    const groups = schemasByTier();
    const grouped = groups.flatMap((group) => group.schemaIds);
    expect(grouped.length).toBe(getAllSchemas().length);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(groups.map((group) => group.tier)).toEqual([...groups.map((g) => g.tier)].sort((a, b) => a - b));
  });

  it('counts the case-analysis rules in each tier', () => {
    const branchIds = new Set(getBranchSchemas().map((schema) => schema.id));
    const groups = schemasByTier();
    const branchTiers = groups.filter((group) => group.branchCount > 0);
    expect(branchTiers.length).toBeGreaterThan(0);
    const counted = branchTiers.reduce((sum, group) => sum + group.branchCount, 0);
    expect(counted).toBe(branchIds.size);
    // Every branch schema is listed under exactly one tier.
    const listed = groups
      .flatMap((group) => group.schemaIds)
      .filter((id) => branchIds.has(id));
    expect(new Set(listed).size).toBe(branchIds.size);
    expect(listed.length).toBe(branchIds.size);
  });

  it('puts every branch schema in the tier its schema declares', () => {
    const groups = schemasByTier();
    for (const branch of getBranchSchemas()) {
      const group = groups.find((candidate) => candidate.schemaIds.includes(branch.id));
      expect(group?.tier).toBe(branch.tier);
    }
  });
});

describe('the allow-case-analysis preference', () => {
  function fakeStorage(initial: Record<string, string> = {}) {
    const data = { ...initial };
    return {
      getItem: (key: string) => (key in data ? data[key] : null),
      setItem: (key: string, value: string) => {
        data[key] = value;
      },
      data,
    };
  }

  it('is on by default and when nothing is stored', () => {
    expect(readAllowCaseAnalysis(null)).toBe(true);
    expect(readAllowCaseAnalysis(fakeStorage())).toBe(true);
  });

  it('round-trips the off state under its own key', () => {
    const storage = fakeStorage();
    writeAllowCaseAnalysis(storage, false);
    expect(storage.data[CASE_ANALYSIS_STORAGE_KEY]).toBe('off');
    expect(readAllowCaseAnalysis(storage)).toBe(false);
    writeAllowCaseAnalysis(storage, true);
    expect(readAllowCaseAnalysis(storage)).toBe(true);
  });

  it('does not throw when storage refuses to work', () => {
    const hostile = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readAllowCaseAnalysis(hostile)).toBe(true);
    expect(() => writeAllowCaseAnalysis(hostile, false)).not.toThrow();
  });
});

describe('icon font failure', () => {
  const iconFace = (status: string): FontFaceLike => ({ family: 'Material Symbols Outlined', status });

  it('is available when an icon face finished loading', () => {
    expect(iconFontStateFromFaces([iconFace('loaded')])).toBe('available');
  });

  it('is missing when the stylesheet never declared the face', () => {
    expect(iconFontStateFromFaces([])).toBe('missing');
    expect(iconFontStateFromFaces([{ family: 'Inter', status: 'loaded' }])).toBe('missing');
  });

  it('is missing when every icon face errored', () => {
    expect(iconFontStateFromFaces([iconFace('error'), iconFace('unloaded')])).toBe('missing');
  });

  it('toggles the class that hides the icon spans', () => {
    const doc = document;
    doc.documentElement.classList.remove(ICON_FONT_MISSING_CLASS);
    applyIconFontState(doc, 'missing');
    expect(doc.documentElement.classList.contains(ICON_FONT_MISSING_CLASS)).toBe(true);
    applyIconFontState(doc, 'available');
    expect(doc.documentElement.classList.contains(ICON_FONT_MISSING_CLASS)).toBe(false);
  });
});
