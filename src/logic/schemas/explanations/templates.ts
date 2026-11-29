/**
 * Explanation templates for rendering schema explanations
 */

import type { ExplanationInstance, SchemaContext } from '../types';
import {
  formatCell,
  formatRowBand,
  formatColumnBand,
  idToLetterQuota,
  formatBlock,
  formatGroup,
  groupLabel,
} from './phrasing';
import { idToLetter } from '../../helpers';

/** "A1", "A1 and B2", "A1, B2 and C3" — cells in schema coordinate style. */
function formatCellList(cells: number[], size: number): string {
  const labels = cells.map((cellId) => formatCell(cellId, size));
  if (labels.length <= 1) return labels.join('');
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/**
 * A band of rows or columns. Contiguous bands read as "rows 3–5"; a band picked
 * as an arbitrary subset (G5/G6 enumerate those) has to name each unit.
 */
function formatBand(indices: number[], kind: 'row' | 'column'): string {
  if (indices.length === 0) return 'this band';
  const contiguous = indices.every((value, i) => i === 0 || value === indices[i - 1] + 1);
  if (contiguous) return kind === 'row' ? formatRowBand(indices) : formatColumnBand(indices);
  const labels = indices.map((index) => `${kind} ${index + 1}`);
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/** "region G", "regions G and H", "regions G, H and I". */
function formatRegionList(regionIds: number[]): string {
  if (regionIds.length === 0) return 'no region';
  const letters = regionIds.map((id) => idToLetter(id));
  if (letters.length === 1) return `region ${letters[0]}`;
  const head = `${letters.slice(0, -1).join(', ')} and ${letters[letters.length - 1]}`;
  return `regions ${head}`;
}

/** "G3, G4, H3 and H4" — the cells of a 2×2 block, or its id when unknown. */
function blockCellList(blockId: number, ctx: SchemaContext): string {
  const block = ctx.state.blocks2x2?.[blockId];
  if (!block) return formatBlock(blockId);
  return formatCellList(block.cells, ctx.state.size);
}

/**
 * Render explanation instance to human-readable text
 */
export function renderExplanation(
  instance: ExplanationInstance,
  ctx: SchemaContext
): string[] {
  const { state } = ctx;
  const size = state.size;
  const lines: string[] = [];

  for (const step of instance.steps) {
    // Some schemas may include optional steps that are omitted when not applicable.
    // Skip any missing steps to avoid crashing while rendering explanations.
    if (!step) continue;

    switch (step.kind) {
      case 'countStarsInBand': {
        // D1: row × column intersection squeeze
        if (step.entities.row && step.entities.col) {
          const row = step.entities.row as { kind: string; id: string };
          const col = step.entities.col as { kind: string; id: string };
          const caseType: string = step.entities.case ?? '';
          const rowName = groupLabel(row.kind, row.id);
          const colName = groupLabel(col.kind, col.id);
          if (caseType === 'forcedEmpty') {
            lines.push(`${rowName} or ${colName} already has its full quota of stars, so this intersection cell must be empty.`);
          } else {
            lines.push(`${rowName} and ${colName} both need this intersection cell; removing it would leave one of them short.`);
          }
          break;
        }
        // G2: a unit whose remaining stars equal its remaining empty cells
        if (step.entities.unit) {
          const unit = step.entities.unit as { kind: string; id: string };
          const remaining: number = step.entities.remainingStars ?? 0;
          const emptyCells = (step.entities.emptyCells ?? []) as number[];
          const unitName = groupLabel(unit.kind, unit.id);
          if (remaining === 0) {
            lines.push(
              `${unitName} already has all its stars, so ${formatCellList(emptyCells, size)} must be ${emptyCells.length === 1 ? 'a cross' : 'crosses'}.`
            );
          } else {
            lines.push(
              `${unitName} needs ${remaining} more star${remaining !== 1 ? 's' : ''} and has exactly ${emptyCells.length} empty cell${emptyCells.length !== 1 ? 's' : ''} left, so ${formatCellList(emptyCells, size)} must be ${remaining !== 1 ? 'stars' : 'a star'}.`
            );
          }
          break;
        }
        // E1/E2: group with exactly as many candidates as needed (candidate deficit)
        if (step.entities.group) {
          const group = step.entities.group as { kind: string; id: string };
          const remaining: number = step.entities.remainingStars ?? 0;
          const candidateCount: number = step.entities.candidates
            ?? ((Array.isArray(step.entities.partitions)
              ? (step.entities.partitions as any[]).reduce((s, p) => s + (p.candidateCount ?? 0), 0)
              : 0));
          const gName = groupLabel(group.kind, group.id);
          if (remaining === 0) {
            lines.push(`${gName} already has all its stars placed; the remaining candidate cells must be empty.`);
          } else {
            lines.push(`${gName} needs ${remaining} more star${remaining !== 1 ? 's' : ''} and has exactly ${candidateCount} candidate${candidateCount !== 1 ? 's' : ''} left — all must be stars.`);
          }
          break;
        }
        // Standard band budget
        const band = step.entities.band;
        const starsNeeded = step.entities.starsNeeded;
        if (starsNeeded === undefined) break;
        if (band?.kind === 'rowBand') {
          lines.push(`${formatRowBand(band.rows)} together must contain ${starsNeeded} star${starsNeeded !== 1 ? 's' : ''}.`);
        } else if (band?.kind === 'colBand') {
          lines.push(`${formatColumnBand(band.cols)} together must contain ${starsNeeded} star${starsNeeded !== 1 ? 's' : ''}.`);
        } else {
          lines.push(`This band must contain ${starsNeeded} star${starsNeeded !== 1 ? 's' : ''}.`);
        }
        break;
      }

      case 'partialRegionBandQuota': {
        const regionName = formatGroup('region', `region_${step.entities.regionId}`);
        const quota: number = step.entities.quota;
        const starsInBand: number = step.entities.starsInBand ?? 0;
        const moreNeeded = quota - starsInBand;
        const reason: string = step.entities.quotaReason ?? 'computed';
        const alreadyClause = starsInBand > 0
          ? ` (${starsInBand} already placed)`
          : '';
        if (reason === 'singleCandidate') {
          lines.push(`${regionName} has only 1 candidate cell in this band, so it contributes exactly 1 star here.`);
        } else if (reason === 'allCandidatesInBand') {
          lines.push(`${regionName} has no candidates outside this band, so it must contribute all ${moreNeeded} remaining star${moreNeeded !== 1 ? 's' : ''} here${alreadyClause}.`);
        } else if (reason === 'allGlobalCandidatesForced') {
          lines.push(`All remaining candidates in ${regionName} must be stars; ${moreNeeded} of them are in this band${alreadyClause}.`);
        } else {
          lines.push(`${regionName} must contribute exactly ${quota} star${quota !== 1 ? 's' : ''} to this band${alreadyClause}.`);
        }
        break;
      }

      case 'countRegionQuota': {
        const regions = step.entities.regions;
        if (Array.isArray(regions)) {
          const regionNames = regions.map((r: any) => {
            if (r.name) return `region ${r.name} (${idToLetter(r.regionId)})`;
            return formatGroup('region', `region_${r.regionId}`);
          }).join(' and ');
          const totalStars = step.entities.totalStars;
          const partial = step.entities.partial;
          if (totalStars !== undefined) {
            if (partial) {
              lines.push(`${regionNames} together account for ${totalStars} star${totalStars !== 1 ? 's' : ''} in this band.`);
            } else {
              lines.push(`${regionNames} lie entirely within this band, so together they must contain ${totalStars} star${totalStars !== 1 ? 's' : ''}.`);
            }
          } else {
            lines.push(`Count quotas for ${regionNames}.`);
          }
        } else if (step.entities.region) {
          const region = step.entities.region;
          const quota = step.entities.quota || step.entities.remainingStars;
          lines.push(idToLetterQuota(region.regionId, quota));
        } else if (step.entities.group) {
          // C4: group quota within a 2×2 block
          const group = step.entities.group as { kind: string; id: string };
          const quota: number = step.entities.quota;
          const groupCase: string = step.entities.case;
          const gName = groupLabel(group.kind, group.id);
          if (groupCase === 'exclude' || quota === 0) {
            lines.push(`${gName} cannot place any stars in this 2×2 block, so all its cells here must be empty.`);
          } else if (groupCase === 'forceIn' || quota === 1) {
            lines.push(
              `${gName} must place exactly 1 star in the 2×2 block at ${
                step.entities.block?.blockId !== undefined
                  ? blockCellList(step.entities.block.blockId as number, ctx)
                  : 'the current 2×2 window'
              }, and this is the only valid position.`
            );
          } else {
            lines.push(`${gName} has quota ${quota} in this 2×2 block.`);
          }
        } else if (step.entities.regionA && step.entities.regionB) {
          // F1: region-pair exclusion
          const regionA = step.entities.regionA as { regionId: number };
          const regionB = step.entities.regionB as { regionId: number };
          const zone = step.entities.zone;
          const quotaA: number = step.entities.quotaA ?? 0;
          const nameA = `Region ${idToLetter(regionA.regionId)}`;
          const nameB = `Region ${idToLetter(regionB.regionId)}`;
          let zoneDesc = 'this zone';
          if (zone?.kind === 'rowBand' && Array.isArray(zone.rows)) {
            zoneDesc = formatRowBand(zone.rows);
          } else if (zone?.kind === 'colBand' && Array.isArray(zone.cols)) {
            zoneDesc = formatColumnBand(zone.cols);
          }
          lines.push(`${nameA} must place all ${quotaA} of its star${quotaA !== 1 ? 's' : ''} in ${zoneDesc}, filling its quota there and forcing ${nameB} out.`);
        }
        break;
      }

      case 'countRemainingStars': {
        const remaining = step.entities.remainingStars;
        const targetRegion = step.entities.targetRegion;
        if (targetRegion) {
          const regionName = targetRegion.name
            ? `region ${targetRegion.name}`
            : formatGroup('region', `region_${targetRegion.regionId}`);
          if (remaining === 0) {
            lines.push(`So ${regionName} must place 0 stars in this band — all its candidate cells here are empty.`);
          } else {
            lines.push(`So ${regionName} must place exactly ${remaining} star${remaining !== 1 ? 's' : ''} in this band.`);
          }
        } else {
          lines.push(`Compute remaining stars: ${remaining}.`);
        }
        break;
      }

      case 'identifyCandidateBlocks': {
        if (step.entities.note) {
          const note: string = step.entities.note;
          lines.push(note.endsWith('.') ? note : `${note}.`);
          break;
        }
        // G1: a 2×2 window that already holds its one star
        if (step.entities.block?.cells) {
          const blockCells = step.entities.block.cells as number[];
          const forcedEmpty = (step.entities.forcedEmpty ?? []) as number[];
          const from = formatCell(blockCells[0], size);
          const to = formatCell(blockCells[blockCells.length - 1], size);
          lines.push(
            `A 2×2 block holds at most one star. ${from} to ${to} already has one, so ${formatCellList(forcedEmpty, size)} cannot be ${forcedEmpty.length === 1 ? 'a star' : 'stars'}.`
          );
          break;
        }
        const blocks = step.entities.blocks;
        const blockCount = step.entities.blockCount || (Array.isArray(blocks) ? blocks.length : 0);
        if (Array.isArray(blocks) && blocks.length > 0) {
          const cellLists = blocks
            .map((entry: any) => blockCellList(entry.blockId as number, ctx))
            .join('; ');
          lines.push(
            `Only ${blockCount} non-overlapping 2×2 block${blockCount !== 1 ? 's' : ''} remain for the remaining stars, at ${cellLists}.`
          );
        } else {
          lines.push(`Only ${blockCount} valid 2×2 block${blockCount !== 1 ? 's' : ''} remain${blockCount === 1 ? 's' : ''} for the remaining stars.`);
        }
        break;
      }

      case 'applyPigeonhole': {
        // G1: the window must hold the region's star and only one cell is open
        if (step.entities.block?.cells && step.entities.region && step.entities.cell !== undefined) {
          const blockCells = step.entities.block.cells as number[];
          const region = step.entities.region as { regionId: number };
          const cellId = step.entities.cell as number;
          const from = formatCell(blockCells[0], size);
          const to = formatCell(blockCells[blockCells.length - 1], size);
          const regionName = formatGroup('region', `region_${region.regionId}`);
          const cell = formatCell(cellId, size);
          lines.push(
            `A 2×2 block holds at most one star. ${regionName} must place a star in ${from} to ${to}, and ${cell} is the only cell still open there, so ${cell} is a star.`
          );
          break;
        }
        const note = step.entities.note;
        if (note) {
          lines.push(note);
        } else if (Array.isArray(step.entities.forcedCells) && step.entities.forcedCells.length > 0) {
          lines.push(
            `Each 2×2 block holds exactly one star, so ${formatCellList(step.entities.forcedCells as number[], size)} must be stars.`
          );
        } else {
          lines.push(`Because there are exactly as many stars as blocks, each 2×2 must contain exactly 1 star.`);
        }
        break;
      }

      case 'fixRegionBandQuota': {
        const region = step.entities.region;
        const band = step.entities.band;
        const quota = step.entities.quota;
        const regionName = formatGroup('region', `region_${region.regionId}`);
        if (band?.kind === 'rowBand') {
          lines.push(`${regionName} must place ${quota} star${quota !== 1 ? 's' : ''} in ${formatRowBand(band.rows)}.`);
        } else if (band?.kind === 'colBand') {
          lines.push(`${regionName} must place ${quota} star${quota !== 1 ? 's' : ''} in ${formatColumnBand(band.cols)}.`);
        } else {
          lines.push(`${regionName} has quota ${quota} in this band.`);
        }
        break;
      }

      case 'assignCageStars': {
        const region = step.entities.region;
        const blocks = step.entities.blocks;
        const regionName = formatGroup('region', `region_${region.regionId}`);
        const blockCount = Array.isArray(blocks) ? blocks.length : 0;
        lines.push(`${regionName} fully covers ${blockCount} of these block${blockCount !== 1 ? 's' : ''}, so ${blockCount === 1 ? 'it' : 'they'} must contain ${regionName}'s star${blockCount !== 1 ? 's' : ''}.`);
        break;
      }

      case 'projectRegionOntoLine': {
        // G3: a region's remaining stars all fall inside one line
        const region = step.entities.region as { regionId: number };
        const unit = step.entities.unit as { kind: string; id: string };
        const remaining: number = step.entities.remainingStars ?? 0;
        const forcedEmpty = (step.entities.forcedEmpty ?? []) as number[];
        const regionName = groupLabel('region', `region_${region.regionId}`);
        const unitName = formatGroup(unit.kind, unit.id);
        const starsText = remaining === 1
          ? 'its last star'
          : `all ${remaining} of its remaining stars`;
        lines.push(
          `${regionName} must place ${starsText} inside ${unitName}, so every other cell in ${unitName} must be a cross: ${formatCellList(forcedEmpty, size)}.`
        );
        break;
      }

      case 'runInUnit': {
        // G4: a unit packing its stars into one contiguous run of empty cells
        const unit = step.entities.unit as { kind: string; id: string };
        const unitName = groupLabel(unit.kind, unit.id);
        const remaining: number = step.entities.remainingStars ?? 0;
        const runCells = (step.entities.runCells ?? []) as number[];
        const forced = (step.entities.forced ?? []) as number[];
        const starWord = remaining === 1 ? 'star' : 'stars';

        if (step.entities.case === 'allStars') {
          const cell = formatCell(runCells[0], size);
          lines.push(
            `${unitName} needs ${remaining} more ${starWord} and has exactly one empty cell left, ${cell}, so it must be a star.`
          );
          break;
        }

        const direction = unit.kind === 'row' ? 'above and below' : 'to the left and right of';
        const from = formatCell(runCells[0], size);
        const to = formatCell(runCells[runCells.length - 1], size);
        const verb = remaining === 1 ? 'holds' : 'hold';
        lines.push(
          `${unitName} needs ${remaining} ${starWord} and its ${runCells.length} empty cells form one contiguous run, ${from} to ${to}. Whichever ${remaining} of them ${verb} the ${starWord}, every cell ${direction} the run touches one of them, so ${formatCellList(forced, size)} must be ${forced.length === 1 ? 'a cross' : 'crosses'}.`
        );
        break;
      }

      case 'countIntersectionStars': {
        // G5: a unit and a group of regions cannot spend their quotas apart
        const unit = step.entities.unit as { kind: 'row' | 'column'; id: string };
        const regions = (step.entities.regions ?? []) as Array<{ regionId: number }>;
        const unitRemaining: number = step.entities.unitRemaining ?? 0;
        const regionsRemaining: number = step.entities.regionsRemaining ?? 0;
        const unitOutsideCap: number = step.entities.unitOutsideCap ?? 0;
        const regionsOutsideCap: number = step.entities.regionsOutsideCap ?? 0;
        const candidates = (step.entities.candidates ?? []) as number[];
        const forced = (step.entities.forced ?? []) as number[];

        const unitName = groupLabel(unit.kind, unit.id);
        const regionPhrase = formatRegionList(regions.map((region) => region.regionId));
        const regionVerb = regions.length === 1 ? 'needs' : 'together need';
        const unitNoun = unit.kind === 'row' ? 'row' : 'column';

        lines.push(
          `${unitName} needs ${unitRemaining} more star${unitRemaining !== 1 ? 's' : ''} and ${regionPhrase} ${regionVerb} ${regionsRemaining} more star${regionsRemaining !== 1 ? 's' : ''}.`
        );
        lines.push(
          `Outside the ${candidates.length} cell${candidates.length !== 1 ? 's' : ''} they share, at most ${unitOutsideCap} star${unitOutsideCap !== 1 ? 's' : ''} fit in the ${unitNoun} and ${regionsOutsideCap} in ${regions.length === 1 ? 'the region' : 'the regions'}, so every shared cell must be a star: ${formatCellList(forced, size)}.`
        );
        break;
      }

      case 'saturateBand': {
        // G6: a band whose list of mandatory contributions already fills it
        const band = step.entities.band as { kind: 'rowBand' | 'colBand'; rows?: number[]; cols?: number[] };
        const bandStars: number = step.entities.bandStars ?? 0;
        const contributions = (step.entities.contributions ?? []) as Array<{
          regionId: number;
          remaining: number;
          minIn: number;
          maxOut: number;
        }>;
        const zeroRegions = (step.entities.zeroRegions ?? []) as number[];
        const forced = (step.entities.forcedEmpty ?? []) as number[];

        const bandLabel = formatBand(
          band.kind === 'rowBand' ? (band.rows ?? []) : (band.cols ?? []),
          band.kind === 'rowBand' ? 'row' : 'column'
        );
        lines.push(`${bandLabel} together must contain ${bandStars} star${bandStars !== 1 ? 's' : ''}.`);

        const notes = contributions.map((contribution) => {
          const regionName = formatGroup('region', `region_${contribution.regionId}`);
          if (contribution.minIn === contribution.remaining) {
            return `${regionName} has no candidate outside the band, so all ${contribution.remaining} of its stars fall there`;
          }
          return `${regionName} needs ${contribution.remaining} star${contribution.remaining !== 1 ? 's' : ''} but can place at most ${contribution.maxOut} outside, so at least ${contribution.minIn} must fall there`;
        });
        if (notes.length > 0) lines.push(`${notes.join('; ')}.`);

        if (forced.length > 0) {
          lines.push(
            `Those contributions already fill the band, so ${formatRegionList(zeroRegions)} must place every star outside it: ${formatCellList(forced, size)} ${forced.length === 1 ? 'is a cross' : 'are crosses'}.`
          );
        }
        break;
      }

      case 'exclusionStar': {
        // G7: a hypothetical star that a unit's quota cannot take
        const cellId = step.entities.cell as number;
        const units = (step.entities.units ?? []) as Array<{
          kind: string;
          id: string;
          breaks: 'full' | 'short';
          starsPlaced: number;
          starsRequired: number;
          empties: number;
        }>;
        const cellName = formatCell(cellId, size);

        const clauses = units.map((unit) => {
          const unitName = groupLabel(unit.kind, unit.id);
          if (unit.breaks === 'full') {
            return `${unitName} is already full at ${unit.starsRequired} star${unit.starsRequired !== 1 ? 's' : ''}`;
          }
          const needed = unit.starsRequired - unit.starsPlaced;
          return `${unitName} needs ${needed} more star${needed !== 1 ? 's' : ''} but has only ${unit.empties} empty cell${unit.empties !== 1 ? 's' : ''} left`;
        });

        const clauseList =
          clauses.length === 1
            ? clauses[0]
            : `${clauses.slice(0, -1).join(', ')} and ${clauses[clauses.length - 1]}`;
        lines.push(`${clauseList}, so ${cellName} must be a cross.`);
        break;
      }

      case 'pressuredStar': {
        // G8: a hypothetical star that would leave a unit short of cells
        const cellId = step.entities.cell as number;
        const unit = step.entities.unit as { kind: string; id: string };
        const needed = (step.entities.neededStars ?? 0) as number;
        const candidateCells = (step.entities.candidateCells ?? []) as number[];
        const blockedCount = ((step.entities.blockedCells ?? []) as number[]).length;
        const cellName = formatCell(cellId, size);
        const unitName = groupLabel(unit.kind, unit.id);

        if (blockedCount > 0) {
          lines.push(
            `A star at ${cellName} would rule out the ${blockedCount} cell${blockedCount !== 1 ? 's' : ''} touching it.`
          );
        }
        lines.push(
          `${unitName} would then have ${candidateCells.length} cell${candidateCells.length !== 1 ? 's' : ''} left for the ${needed} star${needed !== 1 ? 's' : ''} it still needs, so ${cellName} must be a cross.`
        );
        break;
      }

      case 'twoOfThreeInUnit': {
        // G9: a unit that needs two stars in exactly three cells
        const unit = step.entities.unit as { kind: string; id: string };
        const unitName = groupLabel(unit.kind, unit.id);
        const cells = (step.entities.unitCells ?? []) as number[];
        const stars = (step.entities.forcedStars ?? []) as number[];
        const crosses = (step.entities.forcedEmpty ?? []) as number[];
        const pair = (step.entities.pair ?? []) as number[];

        if (step.entities.case === 'ends') {
          lines.push(
            `${unitName} needs 2 stars and its 3 empty cells are consecutive, ${formatCellList(cells, size)}. Two stars cannot touch, so only the two ends are far enough apart: ${formatCellList(stars, size)} must be stars.`
          );
        } else {
          lines.push(
            `${unitName} needs 2 stars and has 3 empty cells, ${formatCellList(cells, size)}. ${formatCellList(pair, size)} touch each other, so at most one of them can be a star and ${formatCellList(stars, size)} must be the other.`
          );
        }
        if (crosses.length > 0) {
          lines.push(
            `That also rules out the cells next to the star${stars.length !== 1 ? 's' : ''}: ${formatCellList(crosses, size)} must be crosses.`
          );
        }
        break;
      }

      case 'oneOfTwoInUnit': {
        // G9: a unit that needs one star in exactly two touching cells
        const unit = step.entities.unit as { kind: string; id: string };
        const unitName = groupLabel(unit.kind, unit.id);
        const cells = (step.entities.unitCells ?? []) as number[];
        const crosses = (step.entities.forcedEmpty ?? []) as number[];
        const direction = unit.kind === 'row' ? 'above and below' : 'to the left and right of';
        lines.push(
          `${unitName} needs 1 more star and its only 2 empty cells are next to each other, ${formatCellList(cells, size)}. Whichever of them holds it, every cell ${direction} the pair touches one of them, so ${formatCellList(crosses, size)} must be ${crosses.length === 1 ? 'a cross' : 'crosses'}.`
        );
        break;
      }

      case 'squeezeInUnit': {
        // G10: a unit and a region that cannot spend their quotas apart
        const unit = step.entities.unit as { kind: string; id: string };
        const unitName = groupLabel(unit.kind, unit.id);
        const cells = (step.entities.unitCells ?? []) as number[];
        const forced = (step.entities.forced ?? []) as number[];
        const unitRemaining = (step.entities.unitRemaining ?? 0) as number;
        const regionIds = ((step.entities.regions ?? []) as Array<{ regionId: number }>).map(
          (region) => region.regionId,
        );
        const regionRemaining = (step.entities.regionRemaining ?? 0) as number;
        lines.push(
          `${unitName} needs ${unitRemaining} more star${unitRemaining !== 1 ? 's' : ''} and ${formatRegionList(regionIds)} needs ${regionRemaining}, but only ${cells.length} of the cells they share can still hold a star, so ${formatCellList(forced, size)} must be ${forced.length === 1 ? 'a star' : 'stars'}.`
        );
        break;
      }

      case 'setDifferential': {
        // G11: two composites of one unit and the difference between them
        const unit = step.entities.unit as { kind: string; id: string };
        const unitName = groupLabel(unit.kind, unit.id);
        const regionIds = ((step.entities.regions ?? []) as Array<{ regionId: number }>).map(
          (region) => region.regionId,
        );
        const regionA = groupLabel('region', `region_${regionIds[0]}`);
        const regionB = groupLabel('region', `region_${regionIds[1]}`);
        const unitRemaining = (step.entities.unitRemaining ?? 0) as number;
        const capB = (step.entities.capB ?? 0) as number;
        const lowA = (step.entities.lowA ?? 0) as number;
        const lowB = (step.entities.lowB ?? 0) as number;
        const capA = (step.entities.capA ?? 0) as number;
        const forced = (step.entities.forced ?? []) as number[];
        const shared = `the cells ${unitName.toLowerCase()} shares with ${formatRegionList(regionIds)}`;

        if (step.entities.case === 'crosses') {
          lines.push(
            `${unitName} needs ${unitRemaining} more star${unitRemaining !== 1 ? 's' : ''}, and ${shared} can hold at most ${capB} of them. ${regionA} needs at least ${lowA} of those, so ${regionB} can hold none there: ${formatCellList(forced, size)} must be ${forced.length === 1 ? 'a cross' : 'crosses'}.`
          );
          break;
        }

        const regionACap = capA === 0 ? 'can hold none of them' : `can hold at most ${capA}`;
        lines.push(
          `${unitName} needs ${unitRemaining} more star${unitRemaining !== 1 ? 's' : ''}, and at least ${lowB} of them must fall in ${shared}. ${regionA} ${regionACap}, so ${regionB} must hold the remaining ${forced.length}: ${formatCellList(forced, size)} must be ${forced.length === 1 ? 'a star' : 'stars'}.`
        );
        break;
      }

      case 'lockedFootprint': {
        // G15: a saturated band, and the outside cells a region must spend its
        // stars on. Two conclusions: the set is exactly the quota (all stars),
        // or the set is locked (cells touching all of it are crosses).
        const band = step.entities.band as {
          kind: 'rowBand' | 'colBand';
          rows?: number[];
          cols?: number[];
        };
        const bandStars = (step.entities.bandStars ?? 0) as number;
        const outside = ((step.entities.outside ?? []) as Array<{
          regionId: number;
          required: number;
          candidates: number[];
        }>).filter((entry) => entry.required > 0);
        const starRegions = ((step.entities.starRegions ?? []) as number[]).map((regionId) => ({
          regionId,
        }));
        const lockedRegions = ((step.entities.lockedRegions ?? []) as number[]).map((regionId) => ({
          regionId,
        }));
        const forcedStars = (step.entities.forcedStars ?? []) as number[];
        const forcedEmpty = (step.entities.forcedEmpty ?? []) as number[];

        const bandLabel = formatBand(
          band.kind === 'rowBand' ? (band.rows ?? []) : (band.cols ?? []),
          band.kind === 'rowBand' ? 'row' : 'column',
        );
        lines.push(
          `${bandLabel} must contain exactly ${bandStars} star${bandStars !== 1 ? 's' : ''}, and the regions reaching into it have no way to spend fewer there.`,
        );

        const outsideNotes = outside.map(
          (entry) =>
            `${formatGroup('region', `region_${entry.regionId}`)} must place exactly ${entry.required} star${entry.required !== 1 ? 's' : ''} outside the band, in ${formatCellList(entry.candidates, size)}`,
        );
        if (outsideNotes.length > 0) lines.push(`${outsideNotes.join('; ')}.`);

        if (forcedStars.length > 0) {
          const verbs = starRegions.length === 1 ? 'has' : 'have';
          lines.push(
            `${formatRegionList(starRegions.map((region) => region.regionId))} ${verbs} exactly as many outside candidates as stars to spend there, so ${formatCellList(forcedStars, size)} must be ${forcedStars.length === 1 ? 'a star' : 'stars'}.`,
          );
          break;
        }

        if (forcedEmpty.length > 0) {
          lines.push(
            `Any star outside those cells would touch enough of them to leave ${formatRegionList(lockedRegions.map((region) => region.regionId))} short, so ${formatCellList(forcedEmpty, size)} must be ${forcedEmpty.length === 1 ? 'a cross' : 'crosses'}.`,
          );
        }
        break;
      }

      case 'squareCountingBand': {
        // G12: two units, their remaining stars packed into 2×2 windows
        const unitKind = step.entities.unitKind as 'row' | 'column';
        const units = (step.entities.units ?? []) as number[];
        const remaining = (step.entities.remaining ?? 0) as number;
        const bandText = formatBand(units, unitKind);
        const bandStart = bandText.charAt(0).toUpperCase() + bandText.slice(1);
        const starsText = `${remaining} more star${remaining !== 1 ? 's' : ''}`;

        if (step.entities.case === 'blocks') {
          const blocks = (step.entities.blocks ?? []) as number[];
          const windows = blocks
            .map((topLeft) => `${formatCell(topLeft, size)} to ${formatCell(topLeft + size + 1, size)}`)
            .join('; ');
          lines.push(
            `${bandStart} need ${starsText}, and every packing of them uses the same ${blocks.length} non-overlapping 2×2 window${blocks.length !== 1 ? 's' : ''}, at ${windows}, so each of those windows holds exactly one star.`
          );
          break;
        }

        const forced = (step.entities.forced ?? []) as number[];
        lines.push(
          `${bandStart} need ${starsText}, and every packing of them into non-overlapping 2×2 windows puts a star in ${formatCellList(forced, size)}, so ${forced.length !== 1 ? 'those cells are stars' : 'it is a star'}.`
        );
        break;
      }

      case 'smallShape': {
        // G13: a region whose live shape is small enough to enumerate
        const region = step.entities.region as { regionId: number };
        const regionName = groupLabel('region', `region_${region.regionId}`);
        const need = (step.entities.need ?? 0) as number;
        const emptyCount = (step.entities.emptyCells ?? 0) as number;
        const needsText = `${need} more star${need !== 1 ? 's' : ''} in its ${emptyCount} remaining cell${emptyCount !== 1 ? 's' : ''}`;
        const stars = (step.entities.stars ?? []) as number[];
        const crosses = (step.entities.crosses ?? []) as number[];
        const lineCrosses = (step.entities.lineCrosses ?? []) as number[];
        const unit = step.entities.unit as { kind: 'row' | 'column'; index: number } | undefined;

        if (unit) {
          const lineName = formatGroup(
            unit.kind === 'row' ? 'row' : 'column',
            `${unit.kind === 'row' ? 'row' : 'col'}_${unit.index}`,
          );
          lines.push(
            `${regionName} is a four-cell strip and must place both of its stars in ${lineName}, so the rest of that ${unit.kind} is empty: ${formatCellList(lineCrosses, size)} must be ${lineCrosses.length !== 1 ? 'crosses' : 'a cross'}.`
          );
          break;
        }

        if (stars.length > 0) {
          lines.push(
            `${regionName} needs ${needsText}, and ${formatCellList(stars, size)} appear${stars.length !== 1 ? '' : 's'} in every valid arrangement of them, so ${stars.length !== 1 ? 'those cells are stars' : 'it is a star'}.`
          );
        }
        if (crosses.length > 0) {
          lines.push(
            `${regionName} needs ${needsText}, and every valid arrangement of them either puts a star next to ${formatCellList(crosses, size)} or fills a row or column they sit in, so ${crosses.length !== 1 ? 'those cells are crosses' : 'it is a cross'}.`
          );
        }
        break;
      }

      case 'compositeShape': {
        // G14: a row meeting the union of three regions
        const unit = step.entities.unit as { kind: string; id: string };
        const unitName = groupLabel(unit.kind, unit.id);
        const regionIds = (step.entities.regionIds ?? []) as number[];
        const empties = (step.entities.empties ?? []) as number[];
        const rowRemaining = (step.entities.rowRemaining ?? 0) as number;
        const totalRemaining = (step.entities.totalRemaining ?? 0) as number;
        const forced = (step.entities.forced ?? []) as number[];
        const quotaText = `${unitName} needs ${rowRemaining} more star${rowRemaining !== 1 ? 's' : ''} and ${formatRegionList(regionIds)} together need ${totalRemaining}`;

        if (step.entities.case === 'stars') {
          lines.push(
            `${quotaText}, while ${unitName.toLowerCase()} meets them in ${empties.length} empty cell${empties.length !== 1 ? 's' : ''} that all fit a star: ${formatCellList(forced, size)} must be ${forced.length !== 1 ? 'stars' : 'a star'}.`
          );
          break;
        }

        lines.push(
          `${quotaText}, but the cell${empties.length !== 1 ? 's' : ''} where ${unitName.toLowerCase()} meets them ${empties.length !== 1 ? 'hold' : 'holds'} none of them under the 2×2 rule: ${formatCellList(forced, size)} must be ${forced.length !== 1 ? 'crosses' : 'a cross'}.`
        );
        break;
      }

      case 'branchCase': {
        // G16: one case of a cell split, and the contradiction that kills it
        const hypothesis = (step.entities.hypothesis ?? []) as Array<{
          cell?: number;
          type?: 'forceStar' | 'forceEmpty';
        }>;
        const contradiction = (step.entities.contradiction ?? '') as string;
        const cells = hypothesis
          .map((entry) => entry.cell)
          .filter((cell): cell is number => cell !== undefined);
        const assumedStar = hypothesis.every((entry) => entry.type === 'forceStar');
        const assumed = assumedStar ? 'a star' : 'a cross';
        const opposite = assumedStar ? 'a cross' : 'a star';
        const subject = cells.length === 1 ? formatCell(cells[0], size) : formatCellList(cells, size);
        lines.push(
          `Assuming ${subject} is ${assumed} is impossible: ${contradiction}. So ${subject} must be ${opposite}.`,
        );
        break;
      }

      case 'eliminateOtherRegionCells': {
        if (step.entities.note) {
          const note: string = step.entities.note;
          lines.push(note.endsWith('.') ? note : `${note}.`);
          break;
        }
        const region = step.entities.region;
        if (!region) {
          if (Array.isArray(step.entities.cells) && step.entities.cells.length > 0) {
            lines.push(
              `The remaining cells here must be empty: ${formatCellList(step.entities.cells as number[], size)}.`
            );
          }
          break;
        }
        const regionName = formatGroup('region', `region_${region.regionId}`);
        lines.push(`Therefore all other ${regionName} cells in this band are empty.`);
        break;
      }

      default:
        lines.push(`[${step.kind}]`);
    }
  }

  return lines;
}

