import type { Coords } from './puzzle';

export type TechniqueId =
  // 1. The basics
  | 'trivial-marks'
  // `square-counting` is G12_squareCounting now; no technique emits this id.
  // It stays in the union only because HintPanel.vue's formatBlock still
  // compares a block deduction's technique against it. Delete both together.
  | 'square-counting'
  | 'cross-empty-patterns'
  | 'shared-row-column'
  | 'adjacent-exclusion'
  | 'band-block-deficit'
  | 'forced-placement'
  | 'line-case-split'
  // 2. Counting
  | 'partial-undercounting'
  | 'finned-counts'
  // 3. Uniqueness
  | 'at-sea'
  | 'by-a-thread-at-sea'
  // 4. Idiosyncrasies
  | 'kissing-ls'
  | 'the-m'
  | 'pressured-ts'
  | 'fish'
  | 'n-rooks'
  | 'entanglement'
  | 'entanglement-patterns'
  // 5. Schema-based (new)
  | 'schema-based'
  // 6. New techniques
  | 'region-candidates'
  | 'forcing-chains';

export type HintKind = 'place-star' | 'place-cross';

export interface HintHighlight {
  cells?: Coords[];
  rows?: number[];
  cols?: number[];
  regions?: number[];
}

export interface Hint {
  id: string;
  kind: HintKind;
  technique: TechniqueId;
  resultCells: Coords[];
  explanation: string;
  highlights?: HintHighlight;
  details?: string[];
  patternId?: string; // For entanglement hints: the pattern ID that was matched
  // For schema-based hints: maps cell coordinates to their type when both stars and crosses are present
  schemaCellTypes?: Map<string, 'star' | 'cross'>; // key: "row,col"
}


