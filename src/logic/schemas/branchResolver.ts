/**
 * Resolution of a case split into plain deductions.
 *
 * A {@link BranchSchema} enumerates cases and reports, per case, the assumed
 * hypothesis plus what that case forces. Two facts can be read off that list:
 *
 * 1. **Cross-case intersection** — a deduction that holds in every *surviving*
 *    case does not depend on which case is true, so it is a plain deduction.
 * 2. **Dead-case elimination** — a hypothesis that appears in no surviving case
 *    cannot be the case, so its negation holds. Only cell hypotheses have a
 *    negation that fits the vocabulary (see `deadHypothesisDeductions`).
 *
 * The resolvers are pure and total: they never look at the board, they only
 * combine branch results. Nothing here decides soundness — a wrong `forced`
 * list stays wrong. They run on schema output in `runtime.ts`, which does not
 * call them yet.
 */

import type { CellId } from './model/types';
import type { Deduction, SchemaBranch, SchemaDeduction } from './types';

/**
 * Stable identity key for one deduction. Two deductions with the same key are
 * the same fact, however they were constructed, and a set of keys is a set of
 * facts. Keys are documented per kind and are prefixed by the kind, so a cell
 * key can never equal a block, area, exclusive-set or area-relation key.
 *
 * | kind              | key                                                            |
 * |-------------------|----------------------------------------------------------------|
 * | cell              | `cell\|<cellId>\|<forceStar\|forceEmpty>`                        |
 * | block             | `block\|<topLeft>\|s=<starsRequired>\|min=<minStars>\|max=<maxStars>` |
 * | area              | `area\|<areaType>\|<areaId>\|<sorted candidates>`               |
 * | exclusive-set     | `exclusive-set\|<starsRequired>\|<sorted cells>`                 |
 * | area-relation     | `area-relation\|<totalStars>\|<sorted areas>`                   |
 *
 * Normalisation decisions:
 * - Candidate and cell lists are sorted ascending and joined with `,`, so the
 *   same set expressed in a different order has the same key.
 * - Absent optional numbers render as `-`, distinct from any number including
 *   `0` (an explicit `0` is a different fact from "unbounded").
 * - Area-relation areas are sorted by `areaType`, then `areaId`, each area
 *   carrying its own sorted candidate list, so the area order is irrelevant.
 */
export function deductionKey(deduction: SchemaDeduction): string {
  if (!('kind' in deduction)) {
    // Cell deductions are the un-discriminated case in this vocabulary.
    return `cell|${deduction.cell}|${deduction.type}`;
  }

  switch (deduction.kind) {
    case 'block':
      return [
        'block',
        deduction.topLeft,
        `s=${deduction.starsRequired ?? '-'}`,
        `min=${deduction.minStars ?? '-'}`,
        `max=${deduction.maxStars ?? '-'}`,
      ].join('|');
    case 'area':
      return [
        'area',
        deduction.areaType,
        deduction.areaId,
        sortedIds(deduction.candidates),
      ].join('|');
    case 'exclusive-set':
      return ['exclusive-set', deduction.starsRequired, sortedIds(deduction.cells)].join('|');
    case 'area-relation':
      return ['area-relation', deduction.totalStars, sortedAreas(deduction.areas)].join('|');
  }
}

function sortedIds(cells: CellId[]): string {
  return [...cells].sort((a, b) => a - b).join(',');
}

function sortedAreas(
  areas: Array<{ areaType: string; areaId: number; candidates: CellId[] }>,
): string {
  return [...areas]
    .sort((a, b) => a.areaType.localeCompare(b.areaType) || a.areaId - b.areaId)
    .map((area) => `${area.areaType}:${area.areaId}[${sortedIds(area.candidates)}]`)
    .join(',');
}

/**
 * A case survives when it carries no contradiction. An empty string counts as
 * surviving: a dead case has a reason, and a missing reason is not a reason.
 */
function survives(branch: SchemaBranch): boolean {
  return !branch.contradiction;
}

/**
 * Deductions that hold in every surviving case.
 *
 * Returns `[]` when fewer than two cases survive: one surviving case is just an
 * assumption, not an intersection, and zero leaves nothing to intersect. Dead
 * cases are ignored entirely, since their `forced` list is a consequence of a
 * hypothesis that cannot be true.
 *
 * Result order follows the first surviving case; the returned object for a
 * shared fact is that first case's object.
 */
export function commonDeductions(branches: SchemaBranch[]): SchemaDeduction[] {
  const surviving = branches.filter(survives);
  if (surviving.length < 2) return [];

  const [first, ...others] = surviving;
  const otherKeys = others.map((branch) => new Set(branch.forced.map(deductionKey)));

  const result: SchemaDeduction[] = [];
  const emitted = new Set<string>();

  for (const deduction of first.forced) {
    const key = deductionKey(deduction);
    if (emitted.has(key)) continue;
    if (!otherKeys.every((keys) => keys.has(key))) continue;
    emitted.add(key);
    result.push(deduction);
  }

  return result;
}

/**
 * Negations of hypotheses that no surviving case allows.
 *
 * A hypothesis is dead when it appears in at least one branch and in no
 * surviving branch. For a cell hypothesis the negation is the opposite mark on
 * the same cell (`forceStar` ↔ `forceEmpty`).
 *
 * Every other hypothesis kind is skipped: the vocabulary has no negation for
 * them. The negation of "at least N stars among these candidates" is a
 * disjunction ("at most N-1"), the negation of a block or area-relation bound is
 * not a single deduction either, and emitting a weaker fact in the shape of a
 * stronger one is how unsound hints get made. Adding those needs new deduction
 * kinds, not a translation here.
 *
 * Negations are deduplicated by `deductionKey`, so the same dead hypothesis in
 * three cases yields one deduction. If both marks of one cell end up dead the
 * state is contradictory; both negations are returned rather than picking one.
 */
export function deadHypothesisDeductions(branches: SchemaBranch[]): Deduction[] {
  const survivingHypothesisKeys = new Set<string>();
  for (const branch of branches) {
    if (!survives(branch)) continue;
    for (const hypothesis of branch.hypothesis) {
      survivingHypothesisKeys.add(deductionKey(hypothesis));
    }
  }

  const result: Deduction[] = [];
  const emitted = new Set<string>();
  const seenDead = new Set<string>();

  for (const branch of branches) {
    if (survives(branch)) continue;
    for (const hypothesis of branch.hypothesis) {
      const key = deductionKey(hypothesis);
      if (survivingHypothesisKeys.has(key)) continue;
      if (seenDead.has(key)) continue;
      seenDead.add(key);

      if ('kind' in hypothesis) continue; // no negation in this vocabulary

      const negation: Deduction = {
        cell: hypothesis.cell,
        type: hypothesis.type === 'forceStar' ? 'forceEmpty' : 'forceStar',
      };
      const negationKey = deductionKey(negation);
      if (emitted.has(negationKey)) continue;
      emitted.add(negationKey);
      result.push(negation);
    }
  }

  return result;
}
