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


let initialized = false;

export function initSchemas() {
    if (initialized) return;
    initialized = true;

    const start = performance.now();
    // Register all schemas in priority order
    registerSchema(E1Schema);
    console.log('[DEBUG] E1Schema registered', performance.now() - start)
    registerSchema(E2Schema);
    console.log('[DEBUG] E2Schema registered', performance.now() - start)
    registerSchema(A1Schema);
    console.log('[DEBUG] A1Schema registered', performance.now() - start)
    registerSchema(A2Schema);
    console.log('[DEBUG] A2Schema registered', performance.now() - start)
    registerSchema(A3Schema);
    console.log('[DEBUG] A3Schema registered', performance.now() - start)
    registerSchema(A4Schema);
    console.log('[DEBUG] A4Schema registered', performance.now() - start)
    registerSchema(B1Schema);
    console.log('[DEBUG] B1Schema registered', performance.now() - start)
    registerSchema(B2Schema);
    console.log('[DEBUG] B2Schema registered', performance.now() - start)
    registerSchema(B3Schema);
    console.log('[DEBUG] B3Schema registered', performance.now() - start)
    registerSchema(B4Schema);
    console.log('[DEBUG] B4Schema registered', performance.now() - start)
    registerSchema(C1Schema);
    console.log('[DEBUG] C1Schema registered', performance.now() - start)
    registerSchema(D3RegionBandSqueezeSchema);
    console.log('[DEBUG] D3RegionBandSqueezeSchema registered', performance.now() - start)
    registerSchema(C2Schema);
    console.log('[DEBUG] C2Schema registered', performance.now() - start)
    registerSchema(C3Schema);
    console.log('[DEBUG] C3Schema registered', performance.now() - start)
    registerSchema(C3RegionLocalCagesSchema);
    console.log('[DEBUG] C3RegionLocalCagesSchema registered', performance.now() - start)
    registerSchema(C4Schema);
    console.log('[DEBUG] C4Schema registered', performance.now() - start)
    registerSchema(D1Schema);
    console.log('[DEBUG] D1Schema registered', performance.now() - start)
    registerSchema(D2Schema);
    console.log('[DEBUG] D2Schema registered', performance.now() - start)
    registerSchema(F1Schema);
    console.log('[DEBUG] F1Schema registered', performance.now() - start)
    registerSchema(F2Schema);
    console.log('[DEBUG] F2Schema registered', performance.now() - start)
    registerSchema(G1Schema);
    console.log('[DEBUG] G1Schema registered', performance.now() - start)
    registerSchema(G2Schema);
    console.log('[DEBUG] G2Schema registered', performance.now() - start)
    registerSchema(G3Schema);
    console.log('[DEBUG] G3Schema registered', performance.now() - start)
    registerSchema(G4Schema);
    console.log('[DEBUG] G4Schema registered', performance.now() - start)
    registerSchema(G5Schema);
    console.log('[DEBUG] G5Schema registered', performance.now() - start)
    registerSchema(G6Schema);
    console.log('[DEBUG] G6Schema registered', performance.now() - start)
    registerSchema(G7Schema);
    console.log('[DEBUG] G7Schema registered', performance.now() - start)
    registerSchema(G8Schema);
    console.log('[DEBUG] G8Schema registered', performance.now() - start)
    registerSchema(G9Schema);
    console.log('[DEBUG] G9Schema registered', performance.now() - start)
    registerSchema(G10Schema);
    console.log('[DEBUG] G10Schema registered', performance.now() - start)
    registerSchema(G11Schema);
    console.log('[DEBUG] G11Schema registered', performance.now() - start)
}