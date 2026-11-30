/**
 * Shared arithmetic for the three shape schemas G22–G24.
 *
 * The three rules the deleted `techniques/kissingLs.ts`, `theM.ts` and
 * `pressuredTs.ts` carried are one count, gated by three shape detectors:
 *
 *   A star at X rules out every viable cell of a target region that is an
 *   8-neighbour of X. If the target keeps fewer cells than the stars it still
 *   needs, X cannot be a star.
 *
 * The three files each restated that count in their own loop (kissing Ls with
 * the target being the other region, the M and the T with the target being the
 * same region), so the arithmetic lives here once and each schema supplies the
 * shape gate and the claim. The rule only has to be sound in one direction:
 * the survivor count is an upper bound on the cells that could still take a
 * star, because viability (`isViableStarCandidate`) already drops every cell
 * that cannot, and blocking only removes more. Over-counting survivors loses a
 * deduction; it never invents one.
 *
 * What is deliberately not here: `canPlaceAllStarsSimultaneously` as a filter
 * on the star arm. Each old body called it before concluding "all of these are
 * stars", and it answers exactly "can these cells hold stars at the same time",
 * which is `canPackTogether` in `packingCapacity.ts`. The schemas call that
 * directly.
 *
 * The step builder that used to sit here (`shapePressureStep`, and the
 * `shapePressureExplanation` wrapper) went with `explanations/templates.ts`:
 * the schemas state the same count as a `wouldStarve` claim, so there is no
 * second place for the wording to live.
 */

import type { CellId } from '../model/types';
import { areAdjacent } from './cellHelpers';

/** Shape letters the three detectors produce. */
export type ShapeLetter = 'L' | 'M' | 'T';

/**
 * Viable cells of `target` that a star at `cell` would not rule out.
 */
export function survivorsAfterStar(cell: CellId, target: CellId[], size: number): CellId[] {
  // The star cell itself is not a survivor, and `areAdjacent` is false for a
  // cell compared with itself, so self has to be filtered out by identity.
  return target.filter((other) => other !== cell && !areAdjacent(cell, other, size));
}

/**
 * The cells of `pool` whose star would leave `target` too few cells for the
 * stars it still requires. Ineligible cells (the ones already adjacent to a
 * placed star) have no say: `target` is expected to be viable cells only.
 *
 * `starFromPoolIsInTarget` is the difference between the two gates that use this
 * count, and it is one star, not a rounding detail:
 *
 *   - G22's kissing Ls: the cell is in the *other* region, so the target still
 *     needs `need` stars after it (`false`).
 *   - G23/G24: the cell is in the target region, so a star there is one of the
 *     `need`, and the target needs `need − 1` more (`true`). The old bodies wrote
 *     the same comparison as `viable − 1 − blocked < need − 1`, which is this
 *     one with the ±1 moved; leaving it out would cross cells that still leave
 *     exactly enough room.
 */
export function pressuredCrosses(
  pool: CellId[],
  target: CellId[],
  need: number,
  size: number,
  starFromPoolIsInTarget = false,
): CellId[] {
  const required = need - (starFromPoolIsInTarget ? 1 : 0);
  if (required <= 0 || target.length === 0) return [];
  const crosses: CellId[] = [];
  for (const cell of pool) {
    if (survivorsAfterStar(cell, target, size).length < required) crosses.push(cell);
  }
  return crosses;
}
