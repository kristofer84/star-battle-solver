import type { TechniqueId } from '../types/hints';

/**
 * User-facing technique names, keyed by id.
 *
 * Lives in its own module so the hint layer can name a technique without
 * importing the registry (the registry imports the hint layer).
 */
export const techniqueNameById: Record<TechniqueId, string> = {
  'trivial-marks': 'Trivial Marks',
  'locked-line': 'Locked Row/Column',
  'saturation': 'Saturation',
  'adjacent-row-col': 'Adjacent Row/Column',
  'two-by-two': '2×2 Blocks',
  'exact-fill': 'Exact Fill',
  'simple-shapes': 'Simple Shapes',
  'exclusion': 'Exclusion',
  'pressured-exclusion': 'Pressured Exclusion',
  'adjacent-exclusion': 'Adjacent Exclusion',
  'band-block-deficit': 'Band Block Deficit',
  'shared-row-column': 'Shared Row/Column',
  'cross-empty-patterns': 'Cross-Empty Patterns',
  'cross-pressure': 'Cross Pressure',
  'forced-placement': 'Forced Placement',
  'line-case-split': 'Line Case-Split',
  'region-candidates': 'Region Candidates',
  'forcing-chains': 'Forcing Chains',
  'overcounting': 'Overcounting',
  'partial-overcounting': 'Partial Overcounting',
  'locked-outside-footprint': 'Locked Outside Footprint',
  'square-counting': 'Square Counting',
  'undercounting': 'Undercounting',
  'partial-undercounting': 'Partial Undercounting',
  'finned-counts': 'Finned Counts',
  'composite-shapes': 'Composite Shapes',
  'squeeze': 'Squeeze',
  'set-differentials': 'Set Differentials',
  'at-sea': 'At Sea',
  'kissing-ls': 'Kissing Ls',
  'the-m': 'The M',
  'pressured-ts': 'Pressured Ts',
  'fish': 'Fish',
  'n-rooks': 'N Rooks',
  'schema-based': 'Schema-Based Logic',
  'entanglement-patterns': 'Entanglement Patterns',
  'entanglement': 'Entanglement',
  'by-a-thread': 'By a Thread',
  'by-a-thread-at-sea': 'By a Thread at Sea',
};
