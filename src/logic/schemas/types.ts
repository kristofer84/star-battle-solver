/**
 * Schema framework types
 */

import type { BoardState, CellId } from './model/types';

/**
 * Deduction type
 */
export type DeductionType = 'forceStar' | 'forceEmpty';

/**
 * Deduction: a forced cell assignment.
 *
 * This is the shape every schema emits today. It stays without a discriminant so
 * the existing schema bodies keep compiling; the other variants below carry a
 * `kind` and are bridged into the solver's canonical deduction union by
 * `deductionBridge.ts`.
 */
export interface Deduction {
  cell: CellId;
  type: DeductionType;
}

/** At most / exactly N stars in a 2x2 block, addressed by its top-left cell. */
export interface BlockDeduction {
  kind: 'block';
  topLeft: CellId;
  starsRequired?: number;
  minStars?: number;
  maxStars?: number;
}

/** A row, column or region bound over a candidate set. */
export interface AreaDeduction {
  kind: 'area';
  areaType: 'row' | 'column' | 'region';
  areaId: number;
  candidates: CellId[];
  starsRequired?: number;
  minStars?: number;
  maxStars?: number;
}

/** Exactly N of these cells are stars. */
export interface ExclusiveSetDeduction {
  kind: 'exclusive-set';
  cells: CellId[];
  starsRequired: number;
}

/** The listed areas together hold exactly `totalStars` stars. */
export interface AreaRelationDeduction {
  kind: 'area-relation';
  areas: Array<{
    areaType: 'row' | 'column' | 'region';
    areaId: number;
    candidates: CellId[];
  }>;
  totalStars: number;
}

/** Everything a schema may emit. Cell deductions are the un-discriminated case. */
export type SchemaDeduction =
  | Deduction
  | BlockDeduction
  | AreaDeduction
  | ExclusiveSetDeduction
  | AreaRelationDeduction;

/**
 * Explanation step kind
 */
export type ExplanationStepKind =
  | 'countStarsInBand'
  | 'countRegionQuota'
  | 'partialRegionBandQuota'
  | 'countRemainingStars'
  | 'identifyCandidateBlocks'
  | 'applyPigeonhole'
  | 'fixRegionBandQuota'
  | 'assignCageStars'
  | 'eliminateOtherRegionCells';

/**
 * Explanation step
 */
export interface ExplanationStep {
  kind: ExplanationStepKind;
  entities: Record<string, any>; // References to groups, bands, regions, blocks, cells
}

/**
 * Explanation instance
 */
export interface ExplanationInstance {
  schemaId: string;
  steps: ExplanationStep[];
}

/**
 * Schema application: result of applying a schema
 */
export interface SchemaApplication {
  schemaId: string;
  params: Record<string, any>; // concrete parameter values
  deductions: SchemaDeduction[];
  explanation: ExplanationInstance;
}

/**
 * Schema context
 */
export interface SchemaContext {
  state: BoardState;
  // Additional indexes and precomputed maps can go here
}

/**
 * Schema kind
 */
export type SchemaKind =
  | 'bandBudget'
  | 'exclusiveArea'
  | 'cage2x2'
  | 'mixed'
  | 'core'
  | 'multiRegion';

/**
 * Schema interface
 */
export interface Schema {
  id: string;
  kind: SchemaKind;
  priority: number; // lower = higher priority
  /**
   * Guide tier, 1..5, matching the sections of TECHNIQUES.md. Ordering is tier
   * first, then priority, so a cheap tier-1 rule always runs before a tier-3 one
   * regardless of its numeric priority.
   */
  tier: number;
  apply(ctx: SchemaContext): Promise<SchemaApplication[]>;
}

