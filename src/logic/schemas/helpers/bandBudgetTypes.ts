import type { ColumnBand, Region, RowBand } from '../model/types';

/**
 * Keep in sync with `getRegionBandQuota()` cutoff in `bandHelpers.ts`.
 * If a region has more than this many candidates, quota computation bails out
 * to the trivial lower bound (stars already in the band).
 */
export const MAX_CANDIDATES_FOR_QUOTA = 16;

/**
 * Maximum time budget (in milliseconds) for one band-budget schema application.
 *
 * A wall-clock cap makes the schema list it stops producing depend on machine
 * speed, so it must sit far above the real cost or a loaded machine reads a
 * different board than a quiet one. Measured on the example board, the four band
 * budget schemas take 17-47 ms each on an idle machine and 68-190 ms under a
 * 12-fork test run, so 100 ms was binding and truncating there. 400 ms leaves
 * that margin while still bounding one schema against the technique's own
 * deadline (`SCHEMA_ATTEMPT_BUDGET_MS` in `techniques/schemaBased.ts`).
 */
export const MAX_TIME_MS = 400;

/**
 * Maximum number of expensive quota calls allowed per schema application.
 * Used to prevent excessive computation that could lock the UI.
 */
export const MAX_QUOTA_CALLS = 50;

export type RowBandRange = {
  band: RowBand;
  startRow: number;
  endRow: number;
};

export type ColBandRange = {
  band: ColumnBand;
  startCol: number;
  endCol: number;
};

export type BaseRegionBandInfo = {
  region: Region;
  isFullInside: boolean;
  starsInBand: number;
  candidatesInBandCount: number;
  allCandidatesCount: number;
  starsInRegion: number;
  remainingInRegion: number;
  quota: number;
};

export type RegionBandInfo<TExtra extends object = Record<string, never>> =
  BaseRegionBandInfo & TExtra;

