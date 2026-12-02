/**
 * The cells and units a claim's reason is about, as board highlights.
 *
 * The hint panel highlights what a sentence names. With prose rendered from a
 * `Reason`, the named things are the reason's own fields, so they are read from
 * there instead of from a parallel `entities` bag: a unit the reason mentions is
 * highlighted, and a reason that mentions none leaves the panel to the marked
 * cells. Nothing here decides a deduction.
 */
import type { HintHighlight } from '../../../types/hints';
import type { BoardState } from '../model/types';
import type { Area, Band, CellClaim, Reason, UnitRef } from './claims';

function pushUnit(highlights: HintHighlight, unit: UnitRef): void {
  if (unit.kind === 'row') highlights.rows?.push(unit.index);
  else if (unit.kind === 'column') highlights.cols?.push(unit.index);
  else highlights.regions?.push(unit.index);
}

function pushCells(highlights: HintHighlight, cells: number[], state: BoardState): void {
  for (const cellId of cells) {
    highlights.cells?.push({
      row: Math.floor(cellId / state.size),
      col: cellId % state.size,
    });
  }
}

function pushBand(highlights: HintHighlight, band: Band): void {
  if (band.kind === 'rowBand') highlights.rows?.push(...band.indices);
  else highlights.cols?.push(...band.indices);
}

function pushArea(highlights: HintHighlight, area: Area, state: BoardState): void {
  switch (area.kind) {
    case 'band':
    case 'outsideBand':
      pushBand(highlights, area.band);
      break;
    case 'block':
      pushCells(highlights, area.cells, state);
      break;
    case 'region':
      highlights.regions?.push(area.region);
      break;
  }
}

function pushReason(highlights: HintHighlight, reason: Reason, state: BoardState): void {
  // The marked cells are added from the claim itself (`claimHighlights`), so the
  // cell lists here are the sets a reason *read* (a unit's candidates, a
  // region's viable cells). Highlighting those would flood the panel with cells
  // the hint does not act on; what is added here is the unit, band or block the
  // sentence names. The exceptions are the sets a reason states rather than
  // reads: a pattern's proved cells, a projection's candidates, the run a
  // `runCells` claim is about, and the windows of a `windows` claim.
  switch (reason.kind) {
    case 'unitQuota':
      pushUnit(highlights, reason.unit);
      break;
    case 'confinement':
      pushBand(highlights, reason.budget.band);
      highlights.regions?.push(reason.region);
      break;
    case 'saturation':
      pushBand(highlights, reason.budget.band);
      highlights.regions?.push(...reason.budget.contributions.map((entry) => entry.region));
      break;
    case 'wouldStarve':
      pushUnit(highlights, reason.unit);
      break;
    case 'lastSharedCandidate':
      for (const unit of reason.units) pushUnit(highlights, unit);
      break;
    case 'exhaustedCase':
      pushCells(highlights, [reason.assumption.cell], state);
      break;
    case 'pattern':
      pushCells(highlights, reason.proved, state);
      break;
    case 'areaQuota':
      pushUnit(highlights, reason.unit);
      pushArea(highlights, reason.area, state);
      break;
    case 'cageQuota':
      pushUnit(highlights, reason.unit);
      pushBand(highlights, reason.band);
      for (const block of reason.blocks) pushCells(highlights, block, state);
      break;
    case 'lockedLine':
      pushUnit(highlights, reason.line);
      highlights.regions?.push(reason.region);
      break;
    case 'intersectionCap':
      pushUnit(highlights, reason.unit);
      highlights.regions?.push(...reason.regions);
      break;
    case 'bandFill':
      pushBand(highlights, reason.band);
      highlights.regions?.push(...reason.contributions.map((entry) => entry.region));
      break;
    case 'linePattern':
      pushUnit(highlights, reason.unit);
      pushCells(highlights, [...reason.emptyCells, ...reason.verdict], state);
      break;
    case 'windows':
      for (const unit of reason.units) pushUnit(highlights, unit);
      for (const block of reason.blocks) pushCells(highlights, block, state);
      break;
    case 'runCells':
      pushUnit(highlights, reason.unit);
      pushCells(highlights, reason.run, state);
      break;
    case 'adjacency':
      pushCells(highlights, reason.stars, state);
      break;
    case 'projection':
      highlights.regions?.push(reason.region);
      pushArea(highlights, reason.area, state);
      pushCells(highlights, reason.candidates, state);
      break;
    case 'sharedQuota':
      pushUnit(highlights, reason.unit);
      highlights.regions?.push(...reason.regions);
      break;
    case 'differential':
      pushUnit(highlights, reason.unit);
      highlights.regions?.push(reason.regionA, reason.regionB);
      break;
    case 'composite':
      pushUnit(highlights, reason.unit);
      highlights.regions?.push(...reason.regions);
      pushCells(highlights, reason.empties, state);
      break;
    case 'seaIsolation':
      pushUnit(highlights, reason.unit);
      for (const claimant of reason.claimants) pushUnit(highlights, claimant);
      break;
    case 'lineSaturation':
      pushUnit(highlights, reason.unit);
      for (const subset of reason.subsets) pushCells(highlights, subset.cells, state);
      break;
    case 'caseCommon':
    case 'allCompletions':
      break;
    // The band and the region are named in the sentence; the cells it reasons
    // about are the ones the hint already acts on, plus the set the argument
    // turns on. Highlighting the band would paint half the board.
    case 'bandOutside':
      pushUnit(highlights, reason.unit);
      break;
    case 'maxPacking':
      pushUnit(highlights, reason.unit);
      break;
    case 'setAssumption':
      pushCells(highlights, reason.assumed, state);
      break;
    case 'otherUnitStars':
      pushUnit(highlights, reason.other);
      break;
    // These state a rule about the cells the claim already marks (the window, the
    // run, the pair, the fish's units, the empty block). The instance is named in
    // the sentence, but the panel is there for the marks, and they are added from
    // the claim itself; adding the instance too would highlight cells the hint
    // does not act on (the star inside the window, the pair a cross sits beside).
    case 'twoOfThreeInUnit':
    case 'oneOfTwoInUnit':
    case 'blockStar':
    case 'fish':
    case 'nRooks':
      break;
  }
}

/** Keep the first occurrence of each entry, in order. */
function unique<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const id = key(item);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

/** Everything the claims of one application highlight, in claim order. */
export function claimHighlights(claims: CellClaim[], state: BoardState): HintHighlight | undefined {
  const raw: HintHighlight = { cells: [], rows: [], cols: [], regions: [] };
  for (const claim of claims) {
    pushCells(raw, [claim.cell], state);
    pushReason(raw, claim.reason, state);
  }
  // A reason names the same unit for each of its marks, so the merged list has
  // to be deduplicated or the panel highlights row 4 three times.
  const highlights: HintHighlight = {
    cells: unique(raw.cells ?? [], (cell) => `${cell.row},${cell.col}`),
    rows: unique(raw.rows ?? [], String),
    cols: unique(raw.cols ?? [], String),
    regions: unique(raw.regions ?? [], String),
  };
  const any = highlights.cells?.length || highlights.rows?.length
    || highlights.cols?.length || highlights.regions?.length;
  return any ? highlights : undefined;
}
