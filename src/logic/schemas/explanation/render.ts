/**
 * One renderer per reason shape.
 *
 * Twelve functions instead of ninety branches: the wording cannot drift per
 * schema because there is one function per kind of argument, and each one is fed
 * the numbers the schema decided with rather than recomputing them from prose
 * fields.
 */
import type { BoardState } from '../model/types';
import type { Band, BandBudget, CellClaim, Reason, UnitRef } from './claims';
import {
  bandLabel,
  cellLabel,
  cellListLabel,
  cellWord,
  crossWord,
  regionListLabel,
  starWord,
} from './labels';

function unitLabel(unit: UnitRef): string {
  if (unit.kind === 'region') return regionListLabel([unit.index]);
  return `${unit.kind} ${unit.index + 1}`;
}

function bandText(band: Band): string {
  return band.kind === 'rowBand' ? bandLabel(band.indices, 'row') : bandLabel(band.indices, 'column');
}

/** The contribution sentence for one region in a band budget. */
function contributionText(budget: BandBudget, size: number, regionId: number): string | null {
  const contribution = budget.contributions.find((c) => c.region === regionId);
  if (!contribution || contribution.stars === 0) return null;
  const placed = contribution.placed > 0 ? `, ${contribution.placed} already placed` : '';
  return `${regionListLabel([regionId])} still needs ${contribution.stars} ${starWord(contribution.stars)} in ${bandText(budget.band)}${placed}`;
}

export function renderReason(reason: Reason, claim: CellClaim, state: BoardState): string {
  const { size } = state;
  const label = cellLabel(claim.cell, size);

  switch (reason.kind) {
    case 'unitQuota': {
      const unit = unitLabel(reason.unit);
      const options = cellListLabel(reason.cells, size, 8);
      const filled = reason.cells.length === reason.need;
      const verdict = claim.value === 'star' ? 'a star' : 'a cross';
      if (!filled) {
        return `${unit} still needs ${reason.need} ${starWord(reason.need)} among ${reason.cells.length} ${cellWord(reason.cells.length)}, so ${label} must be ${verdict}.`;
      }
      if (reason.cells.length === 1) {
        return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${options} left, so ${label} must be ${verdict}.`;
      }
      const verdictAll = claim.value === 'star'
        ? `${options} must ${reason.cells.length === 2 ? 'both' : 'all'} be stars`
        : `${options} cannot be stars`;
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${reason.cells.length} ${cellWord(reason.cells.length)} left, so ${verdictAll}.`;
    }

    case 'confinement': {
      const sentences = [contributionText(reason.budget, size, reason.region)].filter(Boolean);
      const cells = cellListLabel(reason.cells, size, 8);
      const cellVerdict = reason.cells.length === 1
        ? 'must be a star'
        : `must ${reason.cells.length === 2 ? 'both' : 'all'} be stars`;
      sentences.push(
        `everything that region can still place sits in ${bandText(reason.budget.band)}, so ${cells} ${cellVerdict}.`,
      );
      return sentences.join('; ');
    }

    case 'saturation': {
      const bandVerb = reason.budget.band.indices.length === 1 ? 'still needs' : 'still need';
      const parts: string[] = [
        `${bandText(reason.budget.band)} ${bandVerb} ${reason.budget.needInBand} ${starWord(reason.budget.needInBand)}${reason.budget.placedInBand > 0 ? ` (${reason.budget.placedInBand} already placed there)` : ''}`,
      ];
      for (const contribution of reason.budget.contributions) {
        const text = contributionText(reason.budget, size, contribution.region);
        if (text) parts.push(text);
      }
      const cells = cellListLabel(reason.cells, size, 8);
      if (reason.cells.length === 0) {
        parts.push('so no cell here can be a star');
      } else if (reason.cells.length === reason.budget.needInBand) {
        parts.push(`so ${cells} must ${reason.cells.length === 1 ? 'be a star' : 'all be stars'}`);
      } else {
        parts.push(`so ${label} must be ${claim.value === 'star' ? 'a star' : 'a cross'}`);
      }
      return `${parts.join('; ')}.`;
    }

    case 'wouldStarve': {
      const unit = unitLabel(reason.unit);
      const viable = cellListLabel(reason.viable, size, 8);
      return `A star at ${label} would leave ${unit} with ${reason.viable.length} ${cellWord(reason.viable.length)} for the ${reason.needed} ${starWord(reason.needed)} it still needs${reason.viable.length > 0 ? ` (${viable})` : ''}, so ${label} must be a cross.`;
    }

    case 'lastSharedCandidate': {
      const units = reason.units.map(unitLabel).join(' and ');
      const cells = cellListLabel(reason.cells, size, 8);
      return `${units} can both only use ${cells}, so ${label} must be a star.`;
    }

    case 'exhaustedCase': {
      const assumed = `${cellLabel(reason.assumption.cell, size)} as ${reason.assumption.value === 'star' ? 'a star' : 'a cross'}`;
      const chain = reason.steps && reason.steps.length > 0 ? ` ${reason.steps.join(' ')}` : '';
      return `Assuming ${assumed} fails: ${reason.contradiction}${chain} So ${label} must be ${claim.value === 'star' ? 'a star' : 'a cross'}.`;
    }

    case 'pattern': {
      const proved = cellListLabel(reason.proved, size, 8);
      const verdict = `so ${label} must be ${claim.value === 'star' ? 'a star' : 'a cross'}`;
      const source = reason.source;
      switch (source.kind) {
        case 'catalogue':
          return `${source.label} rules out ${proved}, ${verdict}.`;
        case 'mined':
          return `Mined pattern [${source.patternId}] rules out ${proved}, ${verdict}.`;
        case 'placements':
          return `${regionListLabel([source.region])} still needs ${source.need} ${starWord(source.need)} in its ${source.cells.length} remaining ${cellWord(source.cells.length)}, and every valid arrangement of them rules out ${proved}, ${verdict}.`;
        case 'stripInLine':
          return `${regionListLabel([source.region])} is a four-cell strip whose stars all fall in ${unitLabel(source.line)}, which rules out ${proved}, ${verdict}.`;
      }
    }
  }
}

/** Render a claim list as hint prose: context first, then the marks. */
export function renderClaims(claims: CellClaim[], state: BoardState): string {
  const seen = new Set<string>();
  const sentences: string[] = [];
  const ordered = [...claims].sort((a, b) => Number(a.context === true) - Number(b.context === true));
  for (const claim of ordered) {
    const key = `${claim.cell}:${claim.value}:${claim.reason.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const text = renderReason(claim.reason, claim, state).trim();
    if (text) sentences.push(text);
  }
  return sentences.join(' ');
}
