/**
 * One renderer per reason shape.
 *
 * Twelve functions instead of ninety branches: the wording cannot drift per
 * schema because there is one function per kind of argument, and each one is fed
 * the numbers the schema decided with rather than recomputing them from prose
 * fields.
 */
import type { BoardState } from '../model/types';
import type { Area, Band, BandBudget, BoundSource, CellClaim, LinePattern, Reason } from './claims';
import type { AssumptionChain } from '../helpers/bandCapacity';
import { describeChain, renderContradiction } from './chain';
import {
  bandLabel,
  blockLabel,
  cellLabel,
  cellListLabel,
  cellWord,
  fishName,
  joinWithAnd,
  regionListLabel,
  starWord,
  unitLabel,
} from './labels';

function bandText(band: Band): string {
  return band.kind === 'rowBand' ? bandLabel(band.indices, 'row') : bandLabel(band.indices, 'column');
}

/** `in rows 3–4`, `in the 2×2 block at R1C1 to R2C2`, `outside rows 3–4`, `in region B`. */
function areaText(area: Area, size: number): string {
  switch (area.kind) {
    case 'band':
      return `in ${bandText(area.band)}`;
    case 'outsideBand':
      return `outside ${bandText(area.band)}`;
    case 'block':
      return `in the 2×2 block at ${blockLabel(area.cells, size)}`;
    case 'region':
      return `in ${regionListLabel([area.region])}`;
  }
}

/** `it is a star` / `R1C1 and R1C2 must be stars`, reading the claim's own value. */
function cellsVerdict(claim: CellClaim, cells: number[], size: number): string {
  // A verdict list names the cells it is about, so it is never summarised: the
  // hint panel marks one of them and the reader has to be able to find it.
  const list = cellListLabel(cells, size, cells.length);
  if (cells.length === 1) {
    return claim.value === 'star' ? `${list} must be a star` : `${list} must be a cross`;
  }
  return claim.value === 'star'
    ? `${list} must ${cells.length === 2 ? 'both' : 'all'} be stars`
    : `${list} must ${cells.length === 2 ? 'both' : 'all'} be crosses`;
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
      // A unit with nothing left to place cannot take another star: D1's
      // "quota already satisfied" case and G30's over-quota contradiction.
      if (reason.need === 0) {
        const held = reason.placed > 0
          ? `already has all ${reason.placed} of its ${starWord(reason.placed)}`
          : 'has no stars left to place';
        return `${unit} ${held}, so ${cellsVerdict(claim, reason.cells, size)}.`;
      }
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
      const assumed = reason.assumed === 'cross' ? 'cross' : 'star';
      const conclusion = claim.value === 'star' ? 'a star' : 'a cross';
      // With an area the count is a share of the unit's stars, not the whole
      // remaining count, so the sentence names where those stars must go.
      const where = reason.area ? ` ${areaText(reason.area, size)}` : '';
      const there = reason.area ? ' there' : '';
      return `A ${assumed} at ${label} would leave ${unit} with ${reason.viable.length} ${cellWord(reason.viable.length)}${where} for the ${reason.needed} ${starWord(reason.needed)} it still needs${there}${reason.viable.length > 0 ? ` (${viable})` : ''}, so ${label} must be ${conclusion}.`;
    }

    case 'lastSharedCandidate': {
      const units = reason.units.map(unitLabel).join(' and ');
      const cells = cellListLabel(reason.cells, size, 8);
      return `${units} can both only use ${cells}, so ${label} must be a star.`;
    }

    case 'exhaustedCase': {
      // A case that kept its propagation trace (G27/G28) is rendered by the
      // chain renderer: it names the hypothesis, the forced marks with the rule
      // behind each, the contradiction and the conclusion. A case whose reason
      // is a rule of its own, or a counted verdict, gets the assumption and the
      // contradiction alone.
      if (reason.steps) {
        return describeChain({
          assumption: reason.assumption,
          placement: reason.placement,
          contradiction: reason.contradiction,
          steps: reason.steps,
          size,
        });
      }
      const assumed = `${cellLabel(reason.assumption.cell, size)} were ${reason.assumption.value === 'star' ? 'a star' : 'a cross'}`;
      return `If ${assumed}, the position dies: ${renderContradiction(reason.contradiction, size)}. So ${label} must be ${claim.value === 'star' ? 'a star' : 'a cross'}.`;
    }

    case 'pattern': {
      const proved = cellListLabel(reason.proved, size, 8);
      const verdict = `so ${label} must be ${claim.value === 'star' ? 'a star' : 'a cross'}`;
      const source = reason.source;
      switch (source.kind) {
        case 'mined': {
          // The rule's id, the boards it was mined from and the features it holds
          // under are what the miner matched; the id stays inside `[...]` because
          // `HintPanel.vue` renders it as a link into the viewer.
          const family = source.pair ? 'Mined pair pattern' : 'Mined pattern';
          const boards = `from ${source.occurrences} board${source.occurrences === 1 ? '' : 's'}`;
          const features = source.features.length > 0 ? ` (${source.features.join(', ')})` : '';
          return `${family} [${source.patternId}] ${boards}${features} rules out ${proved}, ${verdict}.`;
        }
        case 'placements':
          return `${regionListLabel([source.region])} still needs ${source.need} ${starWord(source.need)} in its ${source.cells.length} remaining ${cellWord(source.cells.length)}, and every valid arrangement of them rules out ${proved}, ${verdict}.`;
        case 'stripInLine':
          return `${regionListLabel([source.region])} is a four-cell strip whose stars all fall in ${unitLabel(source.line)}, which rules out ${proved}, ${verdict}.`;
      }
    }

    case 'areaQuota': {
      const unit = unitLabel(reason.unit);
      const area = areaText(reason.area, size);
      const cells = cellListLabel(reason.cells, size, 8);
      if (reason.quota === 0) {
        return `${unit} cannot place a star ${area}, so ${cellsVerdict(claim, reason.cells, size)}.`;
      }
      if (reason.cells.length === reason.quota) {
        return `${unit} must place ${reason.quota} ${starWord(reason.quota)} ${area}, and it has exactly ${reason.cells.length} ${cellWord(reason.cells.length)} there that can hold one, so ${cellsVerdict(claim, reason.cells, size)}.`;
      }
      return `${unit} must place ${reason.quota} ${starWord(reason.quota)} ${area}, among the ${reason.cells.length} ${cellWord(reason.cells.length)} it has there (${cells}), so ${label} must be ${claim.value === 'star' ? 'a star' : 'a cross'}.`;
    }

    case 'cageQuota': {
      const unit = unitLabel(reason.unit);
      const band = bandText(reason.band);
      const blocks = joinWithAnd(reason.blocks.map((cells) => blockLabel(cells, size)));
      const quota = reason.quota;
      // The band needs one star per block of its packing, so the block count is
      // the number of stars it still has to place.
      const bandStars = reason.bandBlocks.length;
      // Two steps, in this order. First the band: its remaining stars can only
      // sit in its empty cells, those all lie in its disjoint blocks, and a
      // block holds at most one star, so each block holds exactly one. Then the
      // region: the blocks wholly inside it are as many as the stars it has
      // left, so they account for all of them.
      const cover = bandStars === 1
        ? 'a single 2×2 block, which therefore holds it'
        : `one of ${bandStars} disjoint 2×2 blocks, so each block holds exactly one of them`;
      const bandVerb = reason.band.indices.length === 1 ? 'needs' : 'need';
      const bandNeed = `still ${bandVerb} ${bandStars} ${starWord(bandStars)}`;
      const holds = reason.blocks.length === 1
        ? bandStars === 1
          ? `The block ${blocks} lies wholly inside ${unit}, so it holds that star`
          : `The block ${blocks} lies wholly inside ${unit}, so it holds one of those stars`
        : `The blocks ${blocks} lie wholly inside ${unit}, so they hold ${quota} of those stars`;
      return `${unit} still needs ${quota} ${starWord(quota)} in ${band}, and ${band} ${bandNeed}; every empty cell there lies inside ${cover}. ${holds}, and that is every star ${unit} still needs: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'lockedLine': {
      const stars = reason.need === 1
        ? 'its last star'
        : `all ${reason.need} of its remaining stars`;
      return `${regionListLabel([reason.region])} must place ${stars} inside ${unitLabel(reason.line)}, so every other cell in ${unitLabel(reason.line)} cannot hold one: ${cellsVerdict(claim, reason.outside, size)}.`;
    }

    case 'intersectionCap': {
      const unit = unitLabel(reason.unit);
      const regions = regionListLabel(reason.regions);
      const regionVerb = reason.regions.length === 1 ? 'needs' : 'together need';
      return `${unit} still needs ${reason.unitNeed} ${starWord(reason.unitNeed)} and ${regions} ${regionVerb} ${reason.regionsNeed} ${starWord(reason.regionsNeed)}. At most ${reason.unitOutsideCap} ${starWord(reason.unitOutsideCap)} of the first fit outside the ${reason.cells.length} ${cellWord(reason.cells.length)} they share, and at most ${reason.regionsOutsideCap} of the second, so every shared cell holds a star: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'bandFill': {
      const notes = reason.contributions.map((entry) => {
        const region = regionListLabel([entry.region]);
        if (entry.minIn === entry.need) {
          return entry.need === 1
            ? `${region} has no candidate outside ${bandText(reason.band)}, so its star falls there`
            : `${region} has no candidate outside ${bandText(reason.band)}, so all ${entry.need} of its stars fall there`;
        }
        return `${region} needs ${entry.need} ${starWord(entry.need)} but can place at most ${entry.maxOut} outside, so at least ${entry.minIn} must fall there`;
      });
      const zero = regionListLabel(reason.zeroRegions);
      return `${bandText(reason.band)} must contain ${reason.needInBand} ${starWord(reason.needInBand)}. ${notes.join('; ')}, which fills it exactly, so ${zero} must place every star outside it: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'linePattern':
      return linePatternText(reason, claim, size);

    case 'windows': {
      const kind = reason.units[0]?.kind === 'column' ? 'column' : 'row';
      const label = bandLabel(reason.units.map((unit) => unit.index), kind);
      const head = label.charAt(0).toUpperCase() + label.slice(1);
      const windows = reason.blocks
        .map((cells) => `${cellLabel(cells[0], size)} to ${cellLabel(cells[cells.length - 1], size)}`)
        .join('; ');
      return `${head} need ${reason.remaining} more ${starWord(reason.remaining)}, and every packing of them uses the same ${reason.blocks.length} non-overlapping 2×2 window${reason.blocks.length === 1 ? '' : 's'}, at ${windows}, so each of those windows holds exactly one star.`;
    }

    case 'runCells': {
      const unit = unitLabel(reason.unit);
      const first = cellLabel(reason.run[0], size);
      const last = cellLabel(reason.run[reason.run.length - 1], size);
      const direction = reason.unit.kind === 'row' ? 'above and below' : 'to the left and right of';
      const verb = reason.need === 1 ? 'holds' : 'hold';
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and its ${reason.run.length} empty ${cellWord(reason.run.length)} form one contiguous run, ${first} to ${last}. Whichever ${reason.need} of them ${verb} the ${starWord(reason.need)}, every cell ${direction} the run touches one of them, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'adjacency': {
      // One star or several: the rule is the same, and a run of three that forces
      // two stars rules out its neighbourhood from both of them at once.
      const stars = cellListLabel(reason.stars, size, 8);
      const which = reason.stars.length === 1 ? 'the star' : 'the stars';
      return `Stars cannot touch, not even diagonally, so every empty cell next to ${which} at ${stars} must be a cross: ${cellListLabel(reason.cells, size, 8)}.`;
    }

    case 'projection': {
      const region = regionListLabel([reason.region]);
      if (reason.area.kind === 'region') {
        return `${region} needs ${reason.minStars} ${starWord(reason.minStars)} but has only ${reason.candidates.length} candidate ${cellWord(reason.candidates.length)} left after filtering out placements that break a quota: ${cellListLabel(reason.candidates, size, 8)}.`;
      }
      return `Every quota-respecting placement of ${region}'s stars puts at least ${reason.minStars} of them ${areaText(reason.area, size)}, among ${cellListLabel(reason.candidates, size, 8)}.`;
    }

    case 'sharedQuota': {
      const unit = unitLabel(reason.unit);
      const regions = regionListLabel(reason.regions);
      const shared = `the ${reason.cells.length} ${cellWord(reason.cells.length)} it shares with ${regions}`;
      return `${unit} still needs ${reason.need} ${starWord(reason.need)}, but at most ${reason.outsideCount} of them fit outside ${shared}, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'differential': {
      const unit = unitLabel(reason.unit);
      const regionA = regionListLabel([reason.regionA]);
      const regionB = regionListLabel([reason.regionB]);
      const shared = `the cells ${unit.toLowerCase()} shares with ${regionListLabel([reason.regionA, reason.regionB])}`;
      if (claim.value === 'cross') {
        return `${unit} needs ${reason.unitNeed} ${starWord(reason.unitNeed)} more, and ${shared} can hold at most ${reason.capB} of them. ${regionA} needs at least ${reason.lowA} of those, so ${regionB} can hold none there: ${cellsVerdict(claim, reason.cells, size)}.`;
      }
      const lowB = reason.lowB ?? 0;
      const capA = reason.capA === 0 ? 'can hold none of them' : `can hold at most ${reason.capA ?? 0}`;
      return `${unit} needs ${reason.unitNeed} ${starWord(reason.unitNeed)} more, and at least ${lowB} of them must fall in ${shared}. ${regionA} ${capA}, so ${regionB} must hold the remaining ${reason.cells.length}: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'composite': {
      const unit = unitLabel(reason.unit);
      const regions = regionListLabel(reason.regions);
      const quotas = `${unit} needs ${reason.unitNeed} ${starWord(reason.unitNeed)} more and ${regions} together need ${reason.regionsNeed}`;
      if (claim.value === 'star') {
        return `${quotas}, while ${unit.toLowerCase()} meets them in ${reason.empties.length} empty ${cellWord(reason.empties.length)} that all fit a star: ${cellsVerdict(claim, reason.cells, size)}.`;
      }
      return `${quotas}, but the ${cellWord(reason.empties.length)} where ${unit.toLowerCase()} meets them ${reason.empties.length === 1 ? 'holds' : 'hold'} none of them under the 2×2 rule: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'seaIsolation': {
      const unit = unitLabel(reason.unit);
      const claimants = reason.claimants.map(unitLabel).join(' and ');
      const verb = reason.claimants.length === 1 ? 'has' : 'have';
      const pronoun = reason.claimants.length === 1 ? 'it has' : 'they have';
      return `${unit} needs ${reason.need} more ${starWord(reason.need)}. ${claimants} ${verb} only as many empty cells left as ${pronoun} stars to place, so every one of those cells is a star. That accounts for exactly the ${reason.need} ${starWord(reason.need)} ${unit} still needs, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'lineSaturation': {
      const unit = unitLabel(reason.unit);
      const subsets = reason.subsets
        .map((subset) => `at least ${subset.minStars} in {${cellListLabel(subset.cells, size, 8)}} (${boundSourceText(subset.source)})`)
        .join('; ');
      return `${unit} still needs ${reason.need} ${starWord(reason.need)}, and disjoint subsets of it account for all of them: ${subsets}. So every other empty cell in ${unit} must be a cross: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'caseCommon': {
      return `All ${reason.cases} cases of the split that survive force ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'allCompletions': {
      // Not "a rule proves": the count is the whole argument, so the sentence
      // states it and nothing else. The reader is told that the board was
      // enumerated and how many boards there were, which is stronger than any
      // named rule and is also exactly what the emitter checked.
      const count = reason.completions;
      if (claim.value === 'star') {
        return count === 1
          ? `The single completion of this board places a star at ${label}.`
          : `All ${count} completions of this board place a star at ${label}.`;
      }
      return count === 1
        ? `The single completion of this board leaves ${label} without a star, so it is a cross.`
        : `All ${count} completions of this board leave ${label} without a star, so it is a cross.`;
    }

    case 'otherUnitStars': {
      const other = unitLabel(reason.other);
      const otherCells = cellListLabel(reason.otherCells, size, 8);
      const verdict = reason.otherNeed === 1 ? 'it is a star' : 'they must all be stars';
      return `${other} still needs ${reason.otherNeed} ${starWord(reason.otherNeed)} and has only ${otherCells} left, so ${verdict}. Those cells are already spoken for, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'twoOfThreeInUnit': {
      // The quota alone does not force a cell here: two stars in three cells is
      // three ways to place them. What forces the ends is that no two stars can
      // touch, so the sentence has to name the run it read.
      const unit = unitLabel(reason.unit);
      const run = cellListLabel(reason.run, size, 8);
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${run} left, and no two of those ${cellWord(reason.run.length)} can both hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'oneOfTwoInUnit': {
      const unit = unitLabel(reason.unit);
      const pair = cellListLabel(reason.pair, size, 8);
      const direction = reason.unit.kind === 'row' ? 'above and below' : 'to the left and right of';
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${pair} left, so one of the pair holds it. Whichever one does, every cell ${direction} the pair touches one of them, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'blockStar': {
      const window = blockLabel(reason.window, size);
      const held = reason.placedStars === 1 ? 'its star' : `${reason.placedStars} stars`;
      return `The 2×2 window ${window} already holds ${held}, and a window holds at most one star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'fish': {
      // A fish is named by its size, not by an id: `X-Wing`, `Swordfish`,
      // `4-Fish`. The base and cover units are the list the rule enumerated.
      const baseKind = reason.baseUnits[0]?.kind === 'column' ? 'column' : 'row';
      const coverKind = baseKind === 'row' ? 'column' : 'row';
      const base = bandLabel(reason.baseUnits.map((unit) => unit.index), baseKind);
      const cover = bandLabel(reason.coverUnits.map((unit) => unit.index), coverKind);
      return `${fishName(reason.size)} on ${base}: its ${reason.remaining} remaining ${starWord(reason.remaining)} fit only in ${cover}. No other cell of ${cover} can then hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'nRooks': {
      const block = blockLabel(reason.block, size);
      return `Block row ${reason.blockRow + 1} and block column ${reason.blockCol + 1} each hold exactly one empty 2×2 block, and the block at ${block} is the only candidate left for both, so it is empty: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'bandOutside': {
      // The bound is the argument, so it is stated with the band it was computed
      // for; the cells are the region's out-of-band candidates, and the sentence
      // says why the marked cell cannot be a star rather than naming a rule.
      const unit = unitLabel(reason.unit);
      const reach = cellListLabel(reason.outside, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return `${unit} can place at most ${reason.inBandCap} ${starWord(reason.inBandCap)} in ${bandText(reason.band)}, so it needs ${needs} outside it, and ${reason.outside.length === 1 ? 'its only cell there is' : 'its cells there are'} ${reach}. A star at ${label} would touch ${reason.outside.length === 1 ? 'it' : 'all of them'}, so ${label} must be a cross.`;
    }

    case 'maxPacking': {
      const unit = unitLabel(reason.unit);
      const cells = cellListLabel(reason.cells, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return claim.value === 'star'
        ? `${unit} has to place ${needs} among ${cells}, and every way of fitting them uses ${label}, so ${label} must be a star.`
        : `${unit} has to place ${needs} among ${cells}, and no way of fitting them uses ${label}, so ${label} must be a cross.`;
    }

    case 'setAssumption': {
      // The argument is a cascade, so it is rendered as one: the bound, the
      // hypothesis, the links the hypothesis forces (lettered), and the mark. A
      // single sentence could only state the bound and the corpse — measured on
      // Maho Yokota hint 2, where the contradiction is six links away.
      const band = bandText(reason.band);
      const plural = reason.regions.length > 1;
      const regions = regionListLabel(reason.regions);
      const assumed = cellListLabel(reason.assumed, size, 8);
      const outsideCells = reason.assumed.length === 1 ? 'cell' : 'cells';
      const bound =
        `${regions} ${plural ? 'hold' : 'holds'} ${reason.groupRem} ${starWord(reason.groupRem)} ` +
        `${plural ? 'between them' : ''}, and ${plural ? 'their' : 'its'} only ${outsideCells} outside ${band} ` +
        `${reason.assumed.length === 1 ? 'is' : 'are'} ${assumed}, which can take at most ${reason.outsideCap}, ` +
        `so at least ${reason.groupLower} of the band's ${reason.need} must be inside it`;
      const witness = reason.witness;
      const witnessName = witness ? regionListLabel([witness.region]) : 'a region';
      const witnessCells = witness ? cellListLabel(witness.cells, size, 6) : '';
      const cost = witness
        ? `${witnessName} is left with ${witness.cells.length} ${cellWord(witness.cells.length)} ` +
          `(${witnessCells}) that can hold only ${witness.capacity} ${starWord(witness.capacity)}, ` +
          `for the ${witness.needed} ${starWord(witness.needed)} it needs`
        : 'the position becomes unplaceable';
      const touches =
        reason.assumed.length === 2
          ? 'both'
          : reason.assumed.length === 3
            ? 'all three'
            : `all ${reason.assumed.length}`;

      // The steps: what the hypothesis forces, in the order it forces it. The
      // engine's chain runs to dozens of marks, so the links are chosen rather than
      // truncated: keep the ones about the witness's own cells, the ones about the
      // band the assumption started from, and every forced star (those are what
      // take cells away). The rest is the same bound applied elsewhere, and printing
      // it would bury the argument.
      // Which links to show: the ones that emptied the witness's cells. That is
      // (a) the first link, which is what the assumption immediately costs, (b) any
      // link about the witness's own region, (c) any link about a cell of the
      // witness's remaining set, and (d) the forced stars whose stars touch those
      // cells — those are the marks that take a cell away with no mark of its own.
      const witnessCellSet = new Set(witness?.cells ?? []);
      const witnessRegionCells = new Set(
        witness ? state.regions.find((entry) => entry.id === witness.region)?.cells ?? [] : [],
      );
      const adjacency = (a: number, b: number): boolean => {
        const rowA = Math.floor(a / size);
        const colA = a % size;
        const rowB = Math.floor(b / size);
        const colB = b % size;
        return Math.abs(rowA - rowB) <= 1 && Math.abs(colA - colB) <= 1;
      };
      const touchesWitness = (cell: number): boolean =>
        [...witnessCellSet].some((target) => target !== cell && adjacency(cell, target));
      const chain = reason.chain ?? [];
      // A round's links share one snapshot, so a later link can state a count that
      // the links above it have already changed ("region G needs 1 star outside
      // rows 1-7" when an earlier link already put G's outside star at R8C4).
      // Replay the chain against the board and keep only the links whose stated
      // remaining count still matches: the steps then read monotonically, and every
      // number in them is true of the state the steps above it describe.
      const starsPerRegion = state.starsPerRegion;
      const regionOfCell = (cell: number): number | undefined =>
        state.regions.find((entry) => entry.cells.includes(cell))?.id;
      // Stars already on the board, per region: the replay starts from those.
      const starsByRegion = new Map<number, number>();
      for (let cell = 0; cell < size * size; cell += 1) {
        if (state.cellStates[cell] !== 1) continue; // CellState.Star
        const region = regionOfCell(cell);
        if (region === undefined) continue;
        starsByRegion.set(region, (starsByRegion.get(region) ?? 0) + 1);
      }
      const consistent: typeof chain = [];
      for (const link of chain) {
        if (link.kind === 'forced' || link.kind === 'capZero') {
          const placed = starsByRegion.get(link.region) ?? 0;
          if (starsPerRegion - placed !== link.rem) {
            // The link was derived from an earlier snapshot than the links above
            // it: its count no longer holds, so it cannot be a step in the story.
            continue;
          }
        }
        if (link.kind === 'forced' && link.value === 'star') {
          starsByRegion.set(link.region, (starsByRegion.get(link.region) ?? 0) + 1);
        }
        consistent.push(link);
      }
      // Every link is shown, in order. The run stops at the first contradiction, so
      // the chain is a derivation rather than a list of consequences; a step that
      // looks redundant is a cheaper price than a conclusion whose premise is
      // missing. Links that share one argument were merged when the chain was built;
      // beyond a dozen the list says how many were folded away instead of dropping
      // them silently.
      const kept = consistent;
      const MAX_STEPS = 12;

      // Keep the order the run produced, and cap it: five links is already a long
      // hint, and the remaining ones are the same bound applied elsewhere.
      // Each step states its own premise. "region I can place no stars in row 9" is
      // a conclusion; what makes it true is that row 9 needs k stars and the other
      // regions must place k of them there. Same for a packing ("it has to fit
      // exactly k in these cells") and for an outside bound ("its cap in the band is
      // 0, so the star it needs cannot go there"). The reader asked for exactly
      // this: after step 1, show that C must use R5C1, that R5C1's star crosses two
      // of G's cells, and how many stars G still needs before calling R8C4 its only
      // option.
      const steps: string[] = [];
      const neighbourCells = (cell: number, size2: number): number[] => {
        const row = Math.floor(cell / size2);
        const col = cell % size2;
        const out: number[] = [];
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            if (dr === 0 && dc === 0) continue;
            const r = row + dr;
            const c = col + dc;
            if (r < 0 || r >= size2 || c < 0 || c >= size2) continue;
            out.push(r * size2 + c);
          }
        }
        return out;
      };
      const witnessRegion = witness?.region ?? -1;
      // "Row 9 needs" vs "rows 9-10 need": the verb follows the band, not the count.
      const bandNeedText = (band2: Band, need: number): string =>
        `${bandText(band2).replace(/^\./, (letter) => letter.toUpperCase())} ` +
        `${band2.indices.length === 1 ? 'needs' : 'need'} ${need} ${starWord(need)}`;
      /** Why the band's stars are spoken for: the others' need and their capacity. */
      const premiseFor = (need: number, others: number[], othersRem: number, othersCap: number, committed: number, band2: Band): string => {
        if (othersRem <= 0) return `${bandNeedText(band2, need)}`;
        return (
          `${bandNeedText(band2, need)}: ${regionListLabel(others)} still need${othersRem === 1 ? 's' : ''} ` +
          `${othersRem} ${starWord(othersRem)} and their cells outside ${bandText(band2)} can hold at most ` +
          `${othersCap} of them, so at least ${committed} of the band's ${need} must be theirs`
        );
      };

      for (const link of kept) {
        // The loop builds every step; the head/tail selection below decides what is
        // shown. Breaking here would silently drop the tail — the part that empties
        // the witness's region — which is exactly the omission this list exists to
        // avoid.
        if (steps.length >= MAX_STEPS * 4) break;
        if (link.kind === 'capZero') {
          // A region that can place nothing in the band: state why, then the marks.
          const cells = cellListLabel(link.cells, size, 5);
          steps.push(
            `${premiseFor(link.need, link.others, link.othersRem, link.othersOutsideCap, link.committed, link.band)} ` +
              `— so ${regionListLabel([link.region])} can place none there, and ` +
              `${link.cells.length === 1 ? 'its cell there is a cross' : `its ${link.cells.length} cells there are crosses`} (${cells})`,
          );
          continue;
        }
        if (link.kind !== 'forced') continue;
        const cells = cellListLabel(link.cells, size, 4);
        const many = link.cells.length > 1;
        if (link.touched) {
          // Why this region's stars have to go outside the band, where they can go,
          // and which cells the mark therefore rules out.
          const touched = cellListLabel(link.touched, size, 4);
          const marks = cellListLabel(link.cells, size, link.cells.length);
          const premise = premiseFor(
            link.need ?? 0,
            link.others ?? [],
            link.othersRem ?? 0,
            link.othersOutsideCap ?? 0,
            link.committed ?? 0,
            link.band,
          );
          const cap =
            link.inBandCap === 0
              ? `nothing inside ${bandText(link.band)}`
              : `at most ${link.inBandCap} inside ${bandText(link.band)}`;
          const target =
            link.touched.length === 1
              ? 'it'
              : link.touched.length === 2
                ? 'both of them'
                : `all ${link.touched.length} of them`;
          steps.push(
            `${premise} — so ${regionListLabel([link.region])} can place ${cap}; it still needs ${link.rem} ` +
              `${starWord(link.rem)}, so ${link.touched.length === 1 ? `its only cell outside is ${touched}` : `its cells outside are ${touched}`} ` +
              `— and ${many ? `${marks} each` : marks} touch${many ? '' : 'es'} ${target}, so ${many ? 'they are crosses' : 'it is a cross'}`,
          );
          continue;
        }
        // An exact packing: the region has to fit `needed` stars in `outside`, so a
        // cell that appears in no packing is a cross and one in every packing a star.
        const outside = cellListLabel(link.outside ?? [], size, 5);
        steps.push(
          `${regionListLabel([link.region])} has to fit exactly ${link.needed} ${starWord(link.needed ?? 1)} in ${outside}, ` +
            `and ${link.value === 'star' ? `every way of doing it uses ${cells}` : `no way of doing it uses ${cells}`}, ` +
            `so ${cells} ${many ? (link.value === 'star' ? 'are stars' : 'are crosses') : link.value === 'star' ? 'is a star' : 'is a cross'}`,
        );
        // A star also takes cells by adjacency; those are consequences rather than
        // deductions, so they are not links. Say them when they land in the
        // witness's region, which is what the conclusion counts on.
        if (link.value === 'star' && witnessRegion >= 0) {
          const hit = link.cells
            .flatMap((cell) => neighbourCells(cell, size))
            .filter((cell) => state.regions.find((entry) => entry.id === witnessRegion)?.cells.includes(cell))
            .filter((cell) => !link.cells.includes(cell));
          const unique = [...new Set(hit)];
          if (unique.length > 0) {
            steps.push(
              `the star at ${cells} touches ${cellListLabel(unique, size, 4)} of ` +
                `${regionListLabel([witnessRegion])}, so ${unique.length === 1 ? 'that cell is a cross' : 'those cells are crosses'}`,
            );
          }
        }
      }
      // The explanation is a short numbered argument, with the hypothesis's
      // consequences as lettered sub-steps (separated by a blank line, because each
      // is a consequence of the one before it, not a continuation of a sentence):
      //
      //   1. the bound the rule computed
      //   2. the hypothesis, and what it forces
      //      a) …   b) …   c) …
      //   3. the contradiction and the mark
      //
      // The numbering is written here rather than left to the panel's sentence list:
      // that list splits prose on ". " and renumbers, which is why the steps lost
      // their letters and their line breaks in the first place.
      const hypothesis = `Assume ${reason.assumed.length === 1 ? assumed : 'none of ' + assumed} ${reason.assumed.length === 1 ? 'is a cross' : 'is a star'}.`;
      const opening = `${band.charAt(0).toUpperCase()}${band.slice(1)} ${reason.band.indices.length === 1 ? 'needs' : 'need'} ${reason.need} ${starWord(reason.need)}: ${bound}.`;
      // Both ends of the chain matter: the top shows what the assumption costs
      // immediately, the bottom is what empties the witness's region. If the chain is
      // longer than the cap, keep the head and the tail and say how much of the middle
      // was left out — never drop the tail, which is where the contradiction is.
      const HEAD = 4;
      const shown =
        steps.length > MAX_STEPS ? [...steps.slice(0, HEAD), ...steps.slice(steps.length - (MAX_STEPS - HEAD))] : steps;
      const folded = steps.length - shown.length;
      const lettered = shown.map((step, index) => {
        const text = step.charAt(0).toUpperCase() + step.slice(1);
        return `${String.fromCharCode(97 + index)}) ${text}.`;
      });
      if (folded > 0) lettered.splice(HEAD, 0, `(${folded} steps omitted: the same bounds applied to other bands.)`);
      const subSteps = lettered.join('\n\n');
      // Step 3 states the shortfall on its own: reusing the `cost` phrase here would
      // read "That leaves region I is left with …".
      const shortfall = witness
        ? `${regionListLabel([witness.region])} with ${witness.cells.length} ` +
          `${cellWord(witness.cells.length)} (${cellListLabel(witness.cells, size, 6)}) that can hold only ` +
          `${witness.capacity} ${starWord(witness.capacity)}, for the ${witness.needed} ${starWord(witness.needed)} it needs`
        : 'the position impossible to complete';
      const closing = `That leaves ${shortfall} — impossible.`;
      const body = subSteps.length > 0
        ? `1. ${opening}\n\n2. ${hypothesis}\n\n${subSteps}\n\n3. ${closing}`
        : `1. ${opening}\n\n2. ${closing}`;
      return `${body}\n\nSo ${label} touches ${touches} of ${assumed} and must be a cross.`;
    }

    case 'caseCommon': {
      return `All ${reason.cases} cases of the split that survive force ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'allCompletions': {
      // Not "a rule proves": the count is the whole argument, so the sentence
      // states it and nothing else. The reader is told that the board was
      // enumerated and how many boards there were, which is stronger than any
      // named rule and is also exactly what the emitter checked.
      const count = reason.completions;
      if (claim.value === 'star') {
        return count === 1
          ? `The single completion of this board places a star at ${label}.`
          : `All ${count} completions of this board place a star at ${label}.`;
      }
      return count === 1
        ? `The single completion of this board leaves ${label} without a star, so it is a cross.`
        : `All ${count} completions of this board leave ${label} without a star, so it is a cross.`;
    }

    case 'otherUnitStars': {
      const other = unitLabel(reason.other);
      const otherCells = cellListLabel(reason.otherCells, size, 8);
      const verdict = reason.otherNeed === 1 ? 'it is a star' : 'they must all be stars';
      return `${other} still needs ${reason.otherNeed} ${starWord(reason.otherNeed)} and has only ${otherCells} left, so ${verdict}. Those cells are already spoken for, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'twoOfThreeInUnit': {
      // The quota alone does not force a cell here: two stars in three cells is
      // three ways to place them. What forces the ends is that no two stars can
      // touch, so the sentence has to name the run it read.
      const unit = unitLabel(reason.unit);
      const run = cellListLabel(reason.run, size, 8);
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${run} left, and no two of those ${cellWord(reason.run.length)} can both hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'oneOfTwoInUnit': {
      const unit = unitLabel(reason.unit);
      const pair = cellListLabel(reason.pair, size, 8);
      const direction = reason.unit.kind === 'row' ? 'above and below' : 'to the left and right of';
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${pair} left, so one of the pair holds it. Whichever one does, every cell ${direction} the pair touches one of them, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'blockStar': {
      const window = blockLabel(reason.window, size);
      const held = reason.placedStars === 1 ? 'its star' : `${reason.placedStars} stars`;
      return `The 2×2 window ${window} already holds ${held}, and a window holds at most one star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'fish': {
      // A fish is named by its size, not by an id: `X-Wing`, `Swordfish`,
      // `4-Fish`. The base and cover units are the list the rule enumerated.
      const baseKind = reason.baseUnits[0]?.kind === 'column' ? 'column' : 'row';
      const coverKind = baseKind === 'row' ? 'column' : 'row';
      const base = bandLabel(reason.baseUnits.map((unit) => unit.index), baseKind);
      const cover = bandLabel(reason.coverUnits.map((unit) => unit.index), coverKind);
      return `${fishName(reason.size)} on ${base}: its ${reason.remaining} remaining ${starWord(reason.remaining)} fit only in ${cover}. No other cell of ${cover} can then hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'nRooks': {
      const block = blockLabel(reason.block, size);
      return `Block row ${reason.blockRow + 1} and block column ${reason.blockCol + 1} each hold exactly one empty 2×2 block, and the block at ${block} is the only candidate left for both, so it is empty: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'bandOutside': {
      // The bound is the argument, so it is stated with the band it was computed
      // for; the cells are the region's out-of-band candidates, and the sentence
      // says why the marked cell cannot be a star rather than naming a rule.
      const unit = unitLabel(reason.unit);
      const reach = cellListLabel(reason.outside, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return `${unit} can place at most ${reason.inBandCap} ${starWord(reason.inBandCap)} in ${bandText(reason.band)}, so it needs ${needs} outside it, and ${reason.outside.length === 1 ? 'its only cell there is' : 'its cells there are'} ${reach}. A star at ${label} would touch ${reason.outside.length === 1 ? 'it' : 'all of them'}, so ${label} must be a cross.`;
    }

    case 'maxPacking': {
      const unit = unitLabel(reason.unit);
      const cells = cellListLabel(reason.cells, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return claim.value === 'star'
        ? `${unit} has to place ${needs} among ${cells}, and every way of fitting them uses ${label}, so ${label} must be a star.`
        : `${unit} has to place ${needs} among ${cells}, and no way of fitting them uses ${label}, so ${label} must be a cross.`;
    }

    case 'setAssumption': {
      // Three steps in the order a person would say them: what the band needs, what
      // that forces this group of regions to place inside it, and what the
      // assumption then costs. Without the middle step the sentence is a non
      // sequitur — it would name a stranded region without saying why the group's
      // stars are involved at all. Measured on Maho Yokota hint 2, where the bound
      // is the whole argument: region A holds both its stars inside rows 1–2, region
      // B can keep only one outside them, so the two must supply three of the four.
      const band = bandText(reason.band);
      const plural = reason.regions.length > 1;
      const regions = regionListLabel(reason.regions);
      const assumed = cellListLabel(reason.assumed, size, 8);
      const outsideCells = reason.assumed.length === 1 ? 'cell' : 'cells';
      const bound =
        `${regions} ${plural ? 'hold' : 'holds'} ${reason.groupRem} ${starWord(reason.groupRem)} ` +
        `${plural ? 'between them' : ''}, and ${plural ? 'their' : 'its'} only ${outsideCells} outside ${band} ` +
        `${reason.assumed.length === 1 ? 'is' : 'are'} ${assumed}, which can take at most ${reason.outsideCap}, ` +
        `so at least ${reason.groupLower} of the band's ${reason.need} must be inside it`;
      const witness = reason.witness;
      const cost = witness
        ? `assuming none of them is a star leaves ${regionListLabel([witness.region])} with ` +
          `${witness.cells.length} ${cellWord(witness.cells.length)} ` +
          `(${cellListLabel(witness.cells, size, 6)}) that can hold only ${witness.capacity} ` +
          `${starWord(witness.capacity)}, for the ${witness.needed} ${starWord(witness.needed)} it needs`
        : 'assuming none of them is a star leaves the position unplaceable';
      const touches =
        reason.assumed.length === 2
          ? 'both'
          : reason.assumed.length === 3
            ? 'all three'
            : `all ${reason.assumed.length}`;
      return `${band.charAt(0).toUpperCase()}${band.slice(1)} need${reason.need === 1 ? 's' : ''} ${reason.need} ${starWord(reason.need)}: ${bound}. But ${cost}. ${label} touches ${touches}, so ${label} must be a cross.`;
    }

    case 'caseCommon': {
      return `All ${reason.cases} cases of the split that survive force ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'allCompletions': {
      // Not "a rule proves": the count is the whole argument, so the sentence
      // states it and nothing else. The reader is told that the board was
      // enumerated and how many boards there were, which is stronger than any
      // named rule and is also exactly what the emitter checked.
      const count = reason.completions;
      if (claim.value === 'star') {
        return count === 1
          ? `The single completion of this board places a star at ${label}.`
          : `All ${count} completions of this board place a star at ${label}.`;
      }
      return count === 1
        ? `The single completion of this board leaves ${label} without a star, so it is a cross.`
        : `All ${count} completions of this board leave ${label} without a star, so it is a cross.`;
    }

    case 'otherUnitStars': {
      const other = unitLabel(reason.other);
      const otherCells = cellListLabel(reason.otherCells, size, 8);
      const verdict = reason.otherNeed === 1 ? 'it is a star' : 'they must all be stars';
      return `${other} still needs ${reason.otherNeed} ${starWord(reason.otherNeed)} and has only ${otherCells} left, so ${verdict}. Those cells are already spoken for, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'twoOfThreeInUnit': {
      // The quota alone does not force a cell here: two stars in three cells is
      // three ways to place them. What forces the ends is that no two stars can
      // touch, so the sentence has to name the run it read.
      const unit = unitLabel(reason.unit);
      const run = cellListLabel(reason.run, size, 8);
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${run} left, and no two of those ${cellWord(reason.run.length)} can both hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'oneOfTwoInUnit': {
      const unit = unitLabel(reason.unit);
      const pair = cellListLabel(reason.pair, size, 8);
      const direction = reason.unit.kind === 'row' ? 'above and below' : 'to the left and right of';
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${pair} left, so one of the pair holds it. Whichever one does, every cell ${direction} the pair touches one of them, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'blockStar': {
      const window = blockLabel(reason.window, size);
      const held = reason.placedStars === 1 ? 'its star' : `${reason.placedStars} stars`;
      return `The 2×2 window ${window} already holds ${held}, and a window holds at most one star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'fish': {
      // A fish is named by its size, not by an id: `X-Wing`, `Swordfish`,
      // `4-Fish`. The base and cover units are the list the rule enumerated.
      const baseKind = reason.baseUnits[0]?.kind === 'column' ? 'column' : 'row';
      const coverKind = baseKind === 'row' ? 'column' : 'row';
      const base = bandLabel(reason.baseUnits.map((unit) => unit.index), baseKind);
      const cover = bandLabel(reason.coverUnits.map((unit) => unit.index), coverKind);
      return `${fishName(reason.size)} on ${base}: its ${reason.remaining} remaining ${starWord(reason.remaining)} fit only in ${cover}. No other cell of ${cover} can then hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'nRooks': {
      const block = blockLabel(reason.block, size);
      return `Block row ${reason.blockRow + 1} and block column ${reason.blockCol + 1} each hold exactly one empty 2×2 block, and the block at ${block} is the only candidate left for both, so it is empty: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'bandOutside': {
      // The bound is the argument, so it is stated with the band it was computed
      // for; the cells are the region's out-of-band candidates, and the sentence
      // says why the marked cell cannot be a star rather than naming a rule.
      const unit = unitLabel(reason.unit);
      const reach = cellListLabel(reason.outside, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return `${unit} can place at most ${reason.inBandCap} ${starWord(reason.inBandCap)} in ${bandText(reason.band)}, so it needs ${needs} outside it, and ${reason.outside.length === 1 ? 'its only cell there is' : 'its cells there are'} ${reach}. A star at ${label} would touch ${reason.outside.length === 1 ? 'it' : 'all of them'}, so ${label} must be a cross.`;
    }

    case 'maxPacking': {
      const unit = unitLabel(reason.unit);
      const cells = cellListLabel(reason.cells, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return claim.value === 'star'
        ? `${unit} has to place ${needs} among ${cells}, and every way of fitting them uses ${label}, so ${label} must be a star.`
        : `${unit} has to place ${needs} among ${cells}, and no way of fitting them uses ${label}, so ${label} must be a cross.`;
    }

    case 'setAssumption': {
      // Three steps in the order a person would say them: what the band needs, what
      // that forces this group of regions to place inside it, and what the
      // assumption then costs. Without the middle step the sentence is a non
      // sequitur — it would name a stranded region without saying why the group's
      // stars are involved at all. (Measured on Maho Yokota hint 2, where the bound
      // is the whole argument: A holds both its stars inside rows 1-2, B can keep
      // only one outside, so A+B must supply three of the band's four.)
      const band = bandText(reason.band);
      const plural = reason.regions.length > 1;
      const regions = regionListLabel(reason.regions);
      const assumed = cellListLabel(reason.assumed, size, 8);
      const outsideCap = reason.outsideCap;
      const bound =
        `${plural ? 'regions' : 'region'} ${regions} hold${plural ? '' : 's'} ${reason.groupRem} ` +
        `${starWord(reason.groupRem)} between ${plural ? 'them' : 'its cells outside ' + band}, and ` +
        `${plural ? 'their' : 'its'} only ${plural ? 'cells' : 'cell'} outside ${band} ` +
        `${reason.assumed.length === 1 ? 'is' : 'are'} ${assumed}, which can take at most ${outsideCap}; ` +
        `so at least ${reason.groupLower} of the ${reason.need} must be inside ${band}`;
      const witness = reason.witness;
      const cost = witness
        ? `assuming none of ${assumed} is a star leaves ${regionListLabel([witness.region])} with ` +
          `${witness.cells.length} ${cellWord(witness.cells.length)} ` +
          `(${cellListLabel(witness.cells, size, 6)}) that can hold only ${witness.capacity} ` +
          `${starWord(witness.capacity)}, for the ${witness.needed} ${starWord(witness.needed)} it needs`
        : `assuming none of ${assumed} is a star leaves the position unplaceable`;
      const touches =
        reason.assumed.length === 2 ? 'both' : `all ${['zero', 'one', 'two', 'three', 'four'][reason.assumed.length] ?? reason.assumed.length}`;
      return `${band.charAt(0).toUpperCase()}${band.slice(1)} need${reason.need === 1 ? 's' : ''} ${reason.need} ${starWord(reason.need)}, and ${bound}. But ${cost}. ${label} touches ${touches}, so ${label} must be a cross.`;
    }

    case 'caseCommon': {
      return `All ${reason.cases} cases of the split that survive force ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'allCompletions': {
      // Not "a rule proves": the count is the whole argument, so the sentence
      // states it and nothing else. The reader is told that the board was
      // enumerated and how many boards there were, which is stronger than any
      // named rule and is also exactly what the emitter checked.
      const count = reason.completions;
      if (claim.value === 'star') {
        return count === 1
          ? `The single completion of this board places a star at ${label}.`
          : `All ${count} completions of this board place a star at ${label}.`;
      }
      return count === 1
        ? `The single completion of this board leaves ${label} without a star, so it is a cross.`
        : `All ${count} completions of this board leave ${label} without a star, so it is a cross.`;
    }

    case 'otherUnitStars': {
      const other = unitLabel(reason.other);
      const otherCells = cellListLabel(reason.otherCells, size, 8);
      const verdict = reason.otherNeed === 1 ? 'it is a star' : 'they must all be stars';
      return `${other} still needs ${reason.otherNeed} ${starWord(reason.otherNeed)} and has only ${otherCells} left, so ${verdict}. Those cells are already spoken for, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'twoOfThreeInUnit': {
      // The quota alone does not force a cell here: two stars in three cells is
      // three ways to place them. What forces the ends is that no two stars can
      // touch, so the sentence has to name the run it read.
      const unit = unitLabel(reason.unit);
      const run = cellListLabel(reason.run, size, 8);
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${run} left, and no two of those ${cellWord(reason.run.length)} can both hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'oneOfTwoInUnit': {
      const unit = unitLabel(reason.unit);
      const pair = cellListLabel(reason.pair, size, 8);
      const direction = reason.unit.kind === 'row' ? 'above and below' : 'to the left and right of';
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${pair} left, so one of the pair holds it. Whichever one does, every cell ${direction} the pair touches one of them, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'blockStar': {
      const window = blockLabel(reason.window, size);
      const held = reason.placedStars === 1 ? 'its star' : `${reason.placedStars} stars`;
      return `The 2×2 window ${window} already holds ${held}, and a window holds at most one star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'fish': {
      // A fish is named by its size, not by an id: `X-Wing`, `Swordfish`,
      // `4-Fish`. The base and cover units are the list the rule enumerated.
      const baseKind = reason.baseUnits[0]?.kind === 'column' ? 'column' : 'row';
      const coverKind = baseKind === 'row' ? 'column' : 'row';
      const base = bandLabel(reason.baseUnits.map((unit) => unit.index), baseKind);
      const cover = bandLabel(reason.coverUnits.map((unit) => unit.index), coverKind);
      return `${fishName(reason.size)} on ${base}: its ${reason.remaining} remaining ${starWord(reason.remaining)} fit only in ${cover}. No other cell of ${cover} can then hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'nRooks': {
      const block = blockLabel(reason.block, size);
      return `Block row ${reason.blockRow + 1} and block column ${reason.blockCol + 1} each hold exactly one empty 2×2 block, and the block at ${block} is the only candidate left for both, so it is empty: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'bandOutside': {
      // The bound is the argument, so it is stated with the band it was computed
      // for; the cells are the region's out-of-band candidates, and the sentence
      // says why the marked cell cannot be a star rather than naming a rule.
      const unit = unitLabel(reason.unit);
      const reach = cellListLabel(reason.outside, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return `${unit} can place at most ${reason.inBandCap} ${starWord(reason.inBandCap)} in ${bandText(reason.band)}, so it needs ${needs} outside it, and ${reason.outside.length === 1 ? 'its only cell there is' : 'its cells there are'} ${reach}. A star at ${label} would touch ${reason.outside.length === 1 ? 'it' : 'all of them'}, so ${label} must be a cross.`;
    }

    case 'maxPacking': {
      const unit = unitLabel(reason.unit);
      const cells = cellListLabel(reason.cells, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return claim.value === 'star'
        ? `${unit} has to place ${needs} among ${cells}, and every way of fitting them uses ${label}, so ${label} must be a star.`
        : `${unit} has to place ${needs} among ${cells}, and no way of fitting them uses ${label}, so ${label} must be a cross.`;
    }

    case 'setAssumption': {
      // Three steps, in the order a person would say them: what the band needs,
      // what that forces the group to place in it, and what the assumption costs.
      // Without the middle step the sentence is a non sequitur — it would say the
      // assumption strands a region without saying why the group's stars matter.
      const regions = regionListLabel(reason.regions);
      const assumed = cellListLabel(reason.assumed, size, 8);
      const band = bandText(reason.band);
      const witness = reason.witness;
      const outsideNote =
        reason.groupRem > reason.outsideCap
          ? ` (its cells outside ${band.includes('rows') || band.includes('columns') ? band : 'the band'} hold at most ${reason.outsideCap})`
          : '';
      const forced = `${regions} still needs ${reason.groupRem} ${starWord(reason.groupRem)}${outsideNote}, so at least ${reason.groupLower} of the ${reason.need} ${starWord(reason.need)} ${band} must be ${reason.regions.length === 1 ? 'its' : 'theirs'}`;
      const why = witness
        ? `assuming none of ${assumed} is a star leaves ${regionListLabel([witness.region])} with ${witness.cells.length} ${cellWord(witness.cells.length)} (${cellListLabel(witness.cells, size, 6)}) that can hold only ${witness.capacity} ${starWord(witness.capacity)}, for the ${witness.needed} ${starWord(witness.needed)} it needs`
        : `assuming none of ${assumed} is a star leaves the position unplaceable`;
      const touches = reason.assumed.length === 2 ? 'both' : 'all';
      return `${band.charAt(0).toUpperCase()}${band.slice(1)} need ${reason.need} ${starWord(reason.need)}, and ${forced}. But ${why}. ${label} touches ${touches} of ${assumed}, so ${label} must be a cross.`;
    }

    case 'caseCommon': {
      return `All ${reason.cases} cases of the split that survive force ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'allCompletions': {
      // Not "a rule proves": the count is the whole argument, so the sentence
      // states it and nothing else. The reader is told that the board was
      // enumerated and how many boards there were, which is stronger than any
      // named rule and is also exactly what the emitter checked.
      const count = reason.completions;
      if (claim.value === 'star') {
        return count === 1
          ? `The single completion of this board places a star at ${label}.`
          : `All ${count} completions of this board place a star at ${label}.`;
      }
      return count === 1
        ? `The single completion of this board leaves ${label} without a star, so it is a cross.`
        : `All ${count} completions of this board leave ${label} without a star, so it is a cross.`;
    }

    case 'otherUnitStars': {
      const other = unitLabel(reason.other);
      const otherCells = cellListLabel(reason.otherCells, size, 8);
      const verdict = reason.otherNeed === 1 ? 'it is a star' : 'they must all be stars';
      return `${other} still needs ${reason.otherNeed} ${starWord(reason.otherNeed)} and has only ${otherCells} left, so ${verdict}. Those cells are already spoken for, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'twoOfThreeInUnit': {
      // The quota alone does not force a cell here: two stars in three cells is
      // three ways to place them. What forces the ends is that no two stars can
      // touch, so the sentence has to name the run it read.
      const unit = unitLabel(reason.unit);
      const run = cellListLabel(reason.run, size, 8);
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${run} left, and no two of those ${cellWord(reason.run.length)} can both hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'oneOfTwoInUnit': {
      const unit = unitLabel(reason.unit);
      const pair = cellListLabel(reason.pair, size, 8);
      const direction = reason.unit.kind === 'row' ? 'above and below' : 'to the left and right of';
      return `${unit} still needs ${reason.need} ${starWord(reason.need)} and has only ${pair} left, so one of the pair holds it. Whichever one does, every cell ${direction} the pair touches one of them, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'blockStar': {
      const window = blockLabel(reason.window, size);
      const held = reason.placedStars === 1 ? 'its star' : `${reason.placedStars} stars`;
      return `The 2×2 window ${window} already holds ${held}, and a window holds at most one star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'fish': {
      // A fish is named by its size, not by an id: `X-Wing`, `Swordfish`,
      // `4-Fish`. The base and cover units are the list the rule enumerated.
      const baseKind = reason.baseUnits[0]?.kind === 'column' ? 'column' : 'row';
      const coverKind = baseKind === 'row' ? 'column' : 'row';
      const base = bandLabel(reason.baseUnits.map((unit) => unit.index), baseKind);
      const cover = bandLabel(reason.coverUnits.map((unit) => unit.index), coverKind);
      return `${fishName(reason.size)} on ${base}: its ${reason.remaining} remaining ${starWord(reason.remaining)} fit only in ${cover}. No other cell of ${cover} can then hold a star, so ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'nRooks': {
      const block = blockLabel(reason.block, size);
      return `Block row ${reason.blockRow + 1} and block column ${reason.blockCol + 1} each hold exactly one empty 2×2 block, and the block at ${block} is the only candidate left for both, so it is empty: ${cellsVerdict(claim, reason.cells, size)}.`;
    }

    case 'bandOutside': {
      // The bound is the argument, so it is stated with the band it was computed
      // for; the cells are the region's out-of-band candidates, and the sentence
      // says why the marked cell cannot be a star rather than naming a rule.
      const unit = unitLabel(reason.unit);
      const reach = cellListLabel(reason.outside, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return `${unit} can place at most ${reason.inBandCap} ${starWord(reason.inBandCap)} in ${bandText(reason.band)}, so it needs ${needs} outside it, and ${reason.outside.length === 1 ? 'its only cell there is' : 'its cells there are'} ${reach}. A star at ${label} would touch ${reason.outside.length === 1 ? 'it' : 'all of them'}, so ${label} must be a cross.`;
    }

    case 'maxPacking': {
      const unit = unitLabel(reason.unit);
      const cells = cellListLabel(reason.cells, size, 8);
      const needs = `${reason.needed} ${starWord(reason.needed)}`;
      return claim.value === 'star'
        ? `${unit} has to place ${needs} among ${cells}, and every way of fitting them uses ${label}, so ${label} must be a star.`
        : `${unit} has to place ${needs} among ${cells}, and no way of fitting them uses ${label}, so ${label} must be a cross.`;
    }

    case 'setAssumption': {
      const assumed = cellListLabel(reason.assumed, size, 8);
      const regions = reason.regions.length > 0 ? ` (${regionListLabel(reason.regions)})` : '';
      // With a witness the sentence says which region breaks and by how much;
      // without one it can only say that the assumption fails. The witness is the
      // difference between a verdict and an argument, so it is preferred whenever
      // the run found it.
      const witness = reason.witness;
      const why = witness
        ? `assuming none of them is a star would leave ${regionListLabel([witness.region])} with ${witness.capacity} ${cellWord(witness.capacity)} for the ${witness.needed} ${starWord(witness.needed)} it still needs`
        : 'assuming none of them is a star leaves the position unplaceable';
      const touches = reason.assumed.length === 2 ? 'both' : 'all';
      return `At least one of ${assumed} is a star${regions}: ${why}. ${label} touches ${touches} of them, so ${label} must be a cross.`;
    }
  }
}

/** Where a lower bound came from, in the words the hint uses. */
function boundSourceText(source: BoundSource): string {
  switch (source.kind) {
    case 'caseSplit':
      return `each of the ${source.placements} possible placements of ${unitLabel(source.line)} forces one there`;
    case 'regionPlacement':
      return `every quota-respecting placement of ${regionListLabel([source.region])}'s stars puts one there`;
  }
}

/** The six line configurations G33 reads, one sentence each. */
function linePatternText(reason: Extract<Reason, { kind: 'linePattern' }>, claim: CellClaim, size: number): string {
  const unit = unitLabel(reason.unit);
  const empties = cellListLabel(reason.emptyCells, size, 8);
  const focus = cellListLabel(reason.focus, size, 8);
  const direction = reason.unit.kind === 'row' ? 'vertically' : 'horizontally';
  const verdict = cellsVerdict(claim, reason.verdict, size);
  const pattern: LinePattern = reason.pattern;
  const crosses = reason.crosses;
  const stars = reason.stars;
  const placedStars = reason.placedStars;

  switch (pattern) {
    case 'fiveAdjacent':
      return `${unit} has ${crosses} crosses and ${reason.emptyCells.length} adjacent empty cells (${empties}), so its ${stars} stars sit at the 2nd and 4th of them (${focus}) and the cells ${direction} adjacent to those two are crosses: ${verdict}.`;
    case 'fiveSplit':
      return `${unit} has ${crosses} crosses and ${reason.emptyCells.length} empty cells split 2+3 (${empties}), so its ${stars} stars include the middle of the group of 3, ${focus}, and the cells ${direction} adjacent to it are crosses: ${verdict}.`;
    case 'fourPairs':
      return `${unit} has ${crosses} crosses and ${reason.emptyCells.length} empty cells split 2+2 (${empties}), so each pair holds one star and the cells ${direction} adjacent to either pair are crosses: ${verdict}.`;
    case 'oneThenTwoStar':
      return `${unit} has ${crosses} crosses and ${reason.emptyCells.length} empty cells split 1+2 (${empties}), so its ${stars} stars include the lone empty cell and ${focus} must be a star.`;
    case 'oneThenTwoCross':
      return `${unit} has ${crosses} crosses and ${reason.emptyCells.length} empty cells split 1+2 (${empties}), so one star is the lone empty cell and the other is in the pair (${focus}), and the cells ${direction} adjacent to the pair are crosses: ${verdict}.`;
    case 'threeWithStar':
      return `${unit} has ${placedStars} star, ${crosses} crosses and ${reason.emptyCells.length} contiguous empty cells (${empties}); its last star must be at ${focus}, so the cells ${direction} adjacent to it are crosses: ${verdict}.`;
  }
}

/** Render a claim list as hint prose: context first, then the marks. */
export function renderClaims(claims: CellClaim[], state: BoardState): string {
  const seen = new Set<string>();
  const sentences: string[] = [];
  const ordered = [...claims].sort((a, b) => Number(a.context === true) - Number(b.context === true));
  for (const claim of ordered) {
    const text = renderReason(claim.reason, claim, state).trim();
    // Dedupe by sentence, not by cell: a reason that states one fact about a
    // set ("those three cells are stars", "every neighbour of this star is a
    // cross") renders the same sentence for each of its claims, and the reader
    // needs it once.
    if (!text || seen.has(text)) continue;
    seen.add(text);
    sentences.push(text);
  }
  return sentences.join(' ');
}
