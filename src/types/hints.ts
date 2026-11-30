import type { Coords } from './puzzle';

export type TechniqueId =
  // 1. The basics
  // `trivial-marks` is G34_trivialMarks, `cross-empty-patterns` is
  // G33_crossEmptyPatterns and `forced-placement` is G35_forcedPlacement since
  // port 34/33/35; no technique emits any of those ids.
  // `square-counting` is G12_squareCounting now; no technique emits this id.
  // It stays in the union only because HintPanel.vue's formatBlock still
  // compares a block deduction's technique against it. Delete both together.
  | 'square-counting'
  // 2. Counting
  //    `finned-counts` was here as a disabled body that returned null; the body
  //    and the id were deleted (finned counting is not implemented).
  // 3. Uniqueness
  // `at-sea` is G31_atSea and `by-a-thread-at-sea` is G32_byAThreadAtSea now;
  // no technique emits either id.
  // 4. Idiosyncrasies
  //    `entanglement` is G30_entanglement and `entanglement-patterns` is
  //    G29_entanglementPatterns now; no technique emits either id.
  // 5. Schema-based (new)
  | 'schema-based'
  // 6. New techniques
  //    `line-case-split` and `forcing-chains` were G28/G27 branch schemas after
  //    port 27; no technique emits either id.
  ;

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
  // For schema-based hints: maps cell coordinates to their type when both stars and crosses are present
  schemaCellTypes?: Map<string, 'star' | 'cross'>; // key: "row,col"
}


