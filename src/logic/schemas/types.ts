/**
 * Schema framework types
 */

import type { BoardState, CellId } from './model/types';
import type { PuzzleState } from '../../types/puzzle';
import type { ChainStep } from '../propagation';
import type { CaseFailure, LinePlacement } from './explanation/claims';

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
 * Schema application: result of applying a schema
 */
export interface SchemaApplication {
  schemaId: string;
  params: Record<string, any>; // concrete parameter values
  deductions: SchemaDeduction[];
  /**
   * Typed reasons for the deductions, one per mark. These are the source of the
   * hint text: the renderer reads the numbers the schema decided with, and
   * `validateClaims` refuses an application whose claims and deductions
   * disagree. See `explanation/claims.ts` for why.
   */
  claims?: import('./explanation/claims').CellClaim[];
}

/**
 * Schema context
 */
export interface SchemaContext {
  state: BoardState;
  /**
   * The puzzle state this board was converted from, when the caller has one.
   * Schemas that delegate to `src/logic/*` helpers predating the schema board
   * model (e.g. `regionCandidatesCache`) read it instead of rebuilding a
   * throwaway `PuzzleDef`; the helper caches are keyed by that def, so passing
   * the real one keeps them warm across hints.
   */
  puzzleState?: PuzzleState;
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
  /**
   * Registered and gate-checked, but not run by the plain or collection passes.
   *
   * One rule needs this: `H1_allCompletions`, the capped exhaustive tier. It
   * would answer almost every position (a unique puzzle has one completion, so
   * all of its undecided cells are decided), so running it in the plain pass
   * would shadow the branch pass and every rule below it and turn a step-by-step
   * solve into a dump of proved cells. It is in the registry so the soundness
   * gate reaches it through `apply`; the runtime runs it from its own pass, after
   * the branch pass has declined the position.
   */
  exhaustiveOnly?: boolean;
  apply(ctx: SchemaContext): Promise<SchemaApplication[]>;
}

/**
 * One case of a case split: what is assumed, what follows, and whether it dies.
 */
export interface SchemaBranch {
  /** The case being assumed, expressed in the schema deduction vocabulary. */
  hypothesis: SchemaDeduction[];
  /** Deductions that hold in this case. Empty when the case dies at once. */
  forced: SchemaDeduction[];
  /** Why this case is impossible, when it is. */
  contradiction?: CaseFailure;
  /**
   * The propagation trace the case died with, when the rule kept one (G27/G28).
   *
   * A case that carries it has its sentence written by
   * `explanation/chain.ts`: hypothesis, the forced marks with the rule behind
   * each, the contradiction and the conclusion. A case without it (G16/G32,
   * the counted verdict) falls back to the shorter `exhaustedCase` sentence in
   * `explanation/render.ts`, which reads the contradiction alone.
   */
  steps?: ChainStep[];
  /** The whole line placement the case assumed, when it was more than one cell (G28). */
  placement?: LinePlacement;
}

/**
 * A schema that reasons by cases instead of by counting: it enumerates the
 * placements of a unit and reports what every one of them forces.
 *
 * Two consumers read the result (`branchResolver.ts`): cross-case intersection
 * (a deduction in every surviving case becomes a plain deduction) and dead-case
 * elimination (a hypothesis that only appears in dead cases yields its
 * negation).
 */
export interface BranchSchema extends Schema {
  branch(ctx: SchemaContext): Promise<SchemaBranch[]>;
}

/**
 * Narrow a schema to the branch-capable shape.
 */
export function isBranchSchema(schema: Schema): schema is BranchSchema {
  return typeof (schema as Partial<BranchSchema>).branch === 'function';
}

