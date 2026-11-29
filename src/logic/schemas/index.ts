/**
 * Schema system entry point
 */

export * from './types';
export * from './model/types';
export * from './model/state';
export * from './registry';
export * from './schemas/E1_candidateDeficit';
export * from './schemas/E2_partitionedCandidates';
export * from './schemas/A1_rowBandRegionBudget';
export * from './schemas/A2_colBandRegionBudget';
export * from './schemas/A3_regionRowBandPartition';
export * from './schemas/A4_regionColBandPartition';
export * from './schemas/C1_bandExactCages';
export * from './schemas/C2_cagesRegionQuota';
export * from './schemas/C3_internalCagePlacement';
export * from './schemas/C3_regionLocalCages';
export * from './schemas/C4_cageExclusion';
export * from './schemas/D1_rowColIntersection';
export * from './schemas/D2_regionBandIntersection';
export * from './schemas/D3_regionBandSqueeze';
export * from './schemas/F1_regionPairExclusion';
export * from './schemas/F2_exclusivityChains';
export * from './schemas/B1_exclusiveRegionsRowBand';
export * from './schemas/B2_exclusiveRegionsColBand';
export * from './schemas/B3_exclusiveRowsInRegion';
export * from './schemas/B4_exclusiveColsInRegion';
export * from './schemas/G1_blockSingleStar';
export * from './schemas/G2_unitExactFill';
export * from './schemas/G3_lockedLine';
export * from './schemas/G4_adjacentUnits';
export * from './schemas/G5_undercount';
export * from './schemas/G6_overcount';
export * from './schemas/G7_exclusion';
export * from './schemas/G8_pressuredExclusion';
export * from './schemas/G9_crossPressure';
export * from './schemas/G10_squeeze';
export * from './schemas/G11_setDifferentials';
export * from './schemas/G12_squareCounting';
export * from './schemas/G13_simpleShapes';
export * from './schemas/G14_compositeShapes';
export * from './schemas/G15_lockedOutsideFootprint';
export * from './schemas/G16_byAThread';
export * from './schemas/G22_kissingLs';
export * from './schemas/G23_theM';
export * from './schemas/G24_pressuredTs';
export * from './schemas/G25_fish';
export * from './schemas/G26_nRooks';
export * from './schemas/G29_entanglementPatterns';
export * from './schemas/G30_entanglement';
export * from './schemas/G27_forcingChains';
export * from './schemas/G28_lineCaseSplit';
export * from './schemas/G17_adjacentExclusion';
export * from './schemas/G18_sharedRowColumn';
export * from './schemas/G19_regionCandidates';
export * from './schemas/G20_partialUndercount';
export * from './schemas/G21_bandBlockDeficit';
export * from './schemas/G31_atSea';
export * from './schemas/G32_byAThreadAtSea';
export * from './schemas/G33_crossEmptyPatterns';
export * from './schemas/G34_trivialMarks';
export * from './schemas/G35_forcedPlacement';

// Register schemas
import { registerSchema } from './registry';
import { E1Schema } from './schemas/E1_candidateDeficit';
import { E2Schema } from './schemas/E2_partitionedCandidates';
import { A1Schema } from './schemas/A1_rowBandRegionBudget';
import { A2Schema } from './schemas/A2_colBandRegionBudget';
import { A3Schema } from './schemas/A3_regionRowBandPartition';
import { A4Schema } from './schemas/A4_regionColBandPartition';
import { B1Schema } from './schemas/B1_exclusiveRegionsRowBand';
import { B2Schema } from './schemas/B2_exclusiveRegionsColBand';
import { B3Schema } from './schemas/B3_exclusiveRowsInRegion';
import { B4Schema } from './schemas/B4_exclusiveColsInRegion';
import { C1Schema } from './schemas/C1_bandExactCages';
import { C2Schema } from './schemas/C2_cagesRegionQuota';
import { C3Schema } from './schemas/C3_internalCagePlacement';
import { C3RegionLocalCagesSchema } from './schemas/C3_regionLocalCages';
import { C4Schema } from './schemas/C4_cageExclusion';
import { D1Schema } from './schemas/D1_rowColIntersection';
import { D2Schema } from './schemas/D2_regionBandIntersection';
import { D3RegionBandSqueezeSchema } from './schemas/D3_regionBandSqueeze';
import { F1Schema } from './schemas/F1_regionPairExclusion';
import { F2Schema } from './schemas/F2_exclusivityChains';
import { G1Schema } from './schemas/G1_blockSingleStar';
import { G2Schema } from './schemas/G2_unitExactFill';
import { G3Schema } from './schemas/G3_lockedLine';
import { G4Schema } from './schemas/G4_adjacentUnits';
import { G5Schema } from './schemas/G5_undercount';
import { G6Schema } from './schemas/G6_overcount';
import { G7Schema } from './schemas/G7_exclusion';
import { G8Schema } from './schemas/G8_pressuredExclusion';
import { G9Schema } from './schemas/G9_crossPressure';
import { G10Schema } from './schemas/G10_squeeze';
import { G11Schema } from './schemas/G11_setDifferentials';
import { G12Schema } from './schemas/G12_squareCounting';
import { G13Schema } from './schemas/G13_simpleShapes';
import { G14Schema } from './schemas/G14_compositeShapes';
import { G15Schema } from './schemas/G15_lockedOutsideFootprint';
import { G16Schema } from './schemas/G16_byAThread';
import { G22Schema } from './schemas/G22_kissingLs';
import { G23Schema } from './schemas/G23_theM';
import { G24Schema } from './schemas/G24_pressuredTs';
import { G25Schema } from './schemas/G25_fish';
import { G26Schema } from './schemas/G26_nRooks';
import { G29Schema } from './schemas/G29_entanglementPatterns';
import { G30Schema } from './schemas/G30_entanglement';
import { G27Schema } from './schemas/G27_forcingChains';
import { G28Schema } from './schemas/G28_lineCaseSplit';
import { G17Schema } from './schemas/G17_adjacentExclusion';
import { G18Schema } from './schemas/G18_sharedRowColumn';
import { G19Schema } from './schemas/G19_regionCandidates';
import { G20Schema } from './schemas/G20_partialUndercount';
import { G21Schema } from './schemas/G21_bandBlockDeficit';
import { G31Schema } from './schemas/G31_atSea';
import { G32Schema } from './schemas/G32_byAThreadAtSea';
import { G33Schema } from './schemas/G33_crossEmptyPatterns';
import { G34Schema } from './schemas/G34_trivialMarks';
import { G35Schema } from './schemas/G35_forcedPlacement';
import { prewarmShapeCatalog } from '../techniques/shapePatternCatalog';


let initialized = false;

export function initSchemas() {
  if (initialized) return;
  initialized = true;

  // Registration order does not matter: the registry sorts by (tier, priority).
  for (const schema of [
    E1Schema,
    E2Schema,
    A1Schema,
    A2Schema,
    A3Schema,
    A4Schema,
    B1Schema,
    B2Schema,
    B3Schema,
    B4Schema,
    C1Schema,
    D3RegionBandSqueezeSchema,
    C2Schema,
    C3Schema,
    C3RegionLocalCagesSchema,
    C4Schema,
    D1Schema,
    D2Schema,
    F1Schema,
    F2Schema,
    G1Schema,
    G2Schema,
    G3Schema,
    G4Schema,
    G5Schema,
    G6Schema,
    G7Schema,
    G8Schema,
    G9Schema,
    G10Schema,
    G11Schema,
    G12Schema,
    G13Schema,
    G14Schema,
    G15Schema,
    G16Schema,
    G22Schema,
    G23Schema,
    G24Schema,
    G25Schema,
    G26Schema,
    G27Schema,
    G29Schema,
    G30Schema,
    G28Schema,
    G17Schema,
    G18Schema,
    G19Schema,
    G20Schema,
    G21Schema,
    G31Schema,
    G32Schema,
    G33Schema,
    G34Schema,
    G35Schema,
  ]) {
    registerSchema(schema);
  }

  // One-time shape-pattern catalog, moved off the first hint that reaches the
  // shape rule. See `prewarmShapeCatalog`.
  prewarmShapeCatalog();
}
