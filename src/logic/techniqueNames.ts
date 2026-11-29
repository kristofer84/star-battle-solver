import type { TechniqueId } from '../types/hints';

/**
 * User-facing technique names, keyed by id.
 *
 * Lives in its own module so the hint layer can name a technique without
 * importing the registry (the registry imports the hint layer).
 */
export const techniqueNameById: Record<TechniqueId, string> = {
  'trivial-marks': 'Trivial Marks',
  'cross-empty-patterns': 'Cross-Empty Patterns',
  'forced-placement': 'Forced Placement',
  'line-case-split': 'Line Case-Split',
  'forcing-chains': 'Forcing Chains',
  'square-counting': 'Square Counting',
  'finned-counts': 'Finned Counts',
  'at-sea': 'At Sea',
  'schema-based': 'Schema-Based Logic',
  'entanglement-patterns': 'Entanglement Patterns',
  'entanglement': 'Entanglement',
  'by-a-thread-at-sea': 'By a Thread at Sea',
};
