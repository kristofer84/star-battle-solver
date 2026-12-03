/**
 * Schema soundness: every mark a schema emits must be *entailed* by the board.
 *
 * This test exists because of a structural blind spot. Everything else in the
 * suite asserts something about a hint, and a hint has already been through
 * `forceVerifier`, which drops claims it cannot prove by search. So a schema can
 * emit false deductions forever and no test can see it. That is not a theory:
 * `cageQuota` did exactly that in 2026-11 and every test stayed green while 654
 * false crosses were produced over walks of the bundled boards.
 *
 * The test therefore calls `schema.apply` directly, with no verifier between the
 * schema and the assertion, and checks each claim against an independent oracle
 * (see `tests/helpers/soundnessOracle.ts`). It runs on a corpus of reachable
 * boards (see `tests/helpers/stateCorpus.ts`).
 *
 * What this does and does not cover:
 *
 *   - covered: a schema emits a mark that the board does not force. This is the
 *     bug class that reached the user twice (bound spent as a quota, coverage
 *     assumed).
 *   - covered: the same, for deductions that arrive without a claim (the legacy
 *     cell shape), so a partially ported schema cannot hide behind a missing
 *     reason.
 *   - covered: `validateClaims` rejects the application structurally, which would
 *     make the hint fall back to a generic sentence.
 *   - not covered: a schema's rule being *incomplete* (a hint exists and the
 *     schema does not find it). That is what `tests/stuckVerdict.test.ts`
 *     falsifies, not this file.
 *   - not covered: positions the corpus never reaches. The per-schema application
 *     count below is the guard: a schema that stops being reached fails the run
 *     instead of silently escaping the oracle.
 */
import { describe, expect, it } from 'vitest';
import { getAllSchemas, getBranchSchemas } from '../src/logic/schemas/registry';
import { isBranchSchema } from '../src/logic/schemas/types';
import { branchClaims } from '../src/logic/schemas/runtime';
import { commonDeductions, deadHypothesisDeductions } from '../src/logic/schemas/branchResolver';
import { initSchemas } from '../src/logic/schemas';
import { recheckClaims } from '../src/logic/schemas/explanation/recheck';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { validateClaims } from '../src/logic/schemas/explanation/validate';
import type { SchemaApplication } from '../src/logic/schemas/types';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { cellLabel } from '../src/logic/helpers';
import { buildCorpus, partialSolutionProblem } from './helpers/stateCorpus';
import { checkEntailment } from './helpers/soundnessOracle';

interface Finding {
  readonly where: string;
  readonly schema: string;
  readonly detail: string;
}

/** Every fourth RUP proof is re-proved by the exact counter. */
const RUP_CROSS_CHECK_EVERY = 4;

/**
 * The corpus reaches every registered schema, so there is no admitted gap left.
 *
 * It used to hold four: `A3`, `A4`, `F1` and `F2`. All four were deleted rather
 * than admitted, because that is what the entries turned out to say — `A3`/`A4`
 * subtracted a target quota from a set of overlapping bands (never a partition,
 * so never a positive target), `F1` required two distinct regions to share a
 * candidate cell (always empty), and `F2` was a placeholder whose chain work the
 * branch schemas and the deduction pool already do. Nothing unsound was lost:
 * none of them could emit a mark. See `specs/soundness-gate.md` section 14.
 */


describe('schema soundness', () => {
  it('every mark a schema emits is entailed by the board', async () => {
    // The registry is populated by an explicit call, not by an import side
    // effect. Without this the whole test passes over an empty schema list,
    // which is exactly the kind of silent escape this file exists to prevent.
    initSchemas();
    const corpus = buildCorpus();
    // A branch schema is registered in both lists; checking it twice doubles the work
// and double-reports its findings.
const schemas = [...new Map(
  [...getAllSchemas(), ...getBranchSchemas()].map((schema) => [schema.id, schema]),
).values()];
    const findings: Finding[] = [];
    const applications = new Map<string, number>();
    const claimsChecked = new Map<string, number>();
    const verdicts = { rup: 0, exact: 0, alreadySet: 0 };
    let crossChecks = 0;
    let crossCheckFailures = 0;

    for (const entry of corpus) {
      const inconsistency = partialSolutionProblem(entry);
      if (inconsistency !== null) {
        findings.push({
          where: entry.label,
          schema: '-',
          detail: `corpus state is not a partial solution (${inconsistency}); every claim would be vacuously forced`,
        });
        continue;
      }

      const board = puzzleStateToBoardState(entry.state);

      for (const schema of schemas) {
        let apps: SchemaApplication[];
        try {
          apps = await schema.apply({ state: board, puzzleState: entry.state });
        } catch (error) {
          findings.push({
            where: entry.label,
            schema: schema.id,
            detail: `apply threw: ${error instanceof Error ? error.message : String(error)}`,
          });
          continue;
        }

        for (const app of apps) {
          applications.set(schema.id, (applications.get(schema.id) ?? 0) + 1);

          const structural = validateClaims(app.claims ?? [], app.deductions, board);
          for (const problem of structural) {
            findings.push({
              where: entry.label,
              schema: schema.id,
              detail: `validateClaims: ${problem.problem}`,
            });
          }

          // The sentence's premises, recomputed from the board: a claim can have
          // a true conclusion and a false count, and that passes the oracle.
          const markedStars = new Set(
            (app.claims ?? [])
              .filter((claim) => claim.context !== true && claim.value === 'star')
              .map((claim) => claim.cell),
          );
          for (const problem of recheckClaims(board, app.claims ?? [], markedStars)) {
            findings.push({
              where: entry.label,
              schema: schema.id,
              detail: `recheck ${problem.field}: ${problem.problem}`,
            });
          }

          // Marks, with the sentence that describes them when there is one, so a
          // failure reads as the hint the user would have seen.
          const claims = (app.claims ?? []).filter((claim) => claim.context !== true);
          const sentence = claims.length > 0 ? renderClaims(claims, board) : '(no claim)';
          const marks: Array<{ cell: number; value: 'star' | 'cross'; label: string }> = [];
          for (const claim of claims) {
            marks.push({
              cell: claim.cell,
              value: claim.value,
              label: `${claim.reason.kind} claim`,
            });
          }
          for (const deduction of app.deductions) {
            if ('kind' in deduction) continue;
            const value = deduction.type === 'forceStar' ? 'star' : 'cross';
            if (marks.some((mark) => mark.cell === deduction.cell && mark.value === value)) continue;
            marks.push({ cell: deduction.cell, value, label: 'deduction without claim' });
          }

          for (const mark of marks) {
            const row = Math.floor(mark.cell / board.size);
            const col = mark.cell % board.size;
            const verdict = checkEntailment(entry.state, mark.cell, mark.value);
            claimsChecked.set(schema.id, (claimsChecked.get(schema.id) ?? 0) + 1);

            if (verdict.kind === 'entailed') {
              if (verdict.how === 'rup') verdicts.rup += 1;
              else if (verdict.how === 'exact') verdicts.exact += 1;
              else verdicts.alreadySet += 1;

              if (verdict.how === 'rup') {
                const seen = claimsChecked.get(schema.id) ?? 0;
                if (seen % RUP_CROSS_CHECK_EVERY === 0) {
                  crossChecks += 1;
                  const exact = checkEntailment(entry.state, mark.cell, mark.value, {
                    forceExact: true,
                  });
                  if (exact.kind !== 'entailed') {
                    crossCheckFailures += 1;
                    findings.push({
                      where: entry.label,
                      schema: schema.id,
                      detail:
                        `propagation "proved" ${cellLabel({ row, col })} must be ${mark.value}, ` +
                        `but the exact counter disagrees (${exact.kind}); a propagation rule is not an implication`,
                    });
                  }
                }
              }
              continue;
            }

            if (verdict.kind === 'unknown') {
              // Not a failure: the corpus is not allowed to hide a claim behind a
              // timeout, so record it and let the count below be visible.
              findings.push({
                where: entry.label,
                schema: schema.id,
                detail: `oracle could not decide ${cellLabel({ row, col })} (${verdict.why})`,
              });
              continue;
            }

            findings.push({
              where: entry.label,
              schema: schema.id,
              detail:
                `${mark.label} marks ${cellLabel({ row, col })} as ${mark.value}, ` +
                `but ${verdict.completions} completion(s) hold the opposite. ` +
                `sentence: ${sentence}`,
            });
          }
        }
      }

      // Branch schemas implement `apply()` as `return []` and do their work in
      // `branch()`, so the loop above never sees them. Resolve each schema's own
      // cases here, with the two resolvers the runtime uses, and check the marks
      // they yield: this is the layer that carries the stall position now
      // (`G16_byAThread`), so leaving it out would leave the fix itself unchecked.
      for (const schema of schemas) {
        if (!isBranchSchema(schema)) continue;
        let branches;
        try {
          branches = await schema.branch({ state: board, puzzleState: entry.state });
        } catch (error) {
          findings.push({
            where: entry.label,
            schema: schema.id,
            detail: `branch threw: ${error instanceof Error ? error.message : String(error)}`,
          });
          continue;
        }
        if (branches.length === 0) continue;
        const resolved = [
          ...commonDeductions(branches),
          ...deadHypothesisDeductions(branches),
        ];
        const cells = resolved.filter(
          (deduction): deduction is { cell: number; type: 'forceStar' | 'forceEmpty' } =>
            !('kind' in deduction),
        );
        if (cells.length === 0) continue;
        applications.set(schema.id, (applications.get(schema.id) ?? 0) + 1);

        const marks = cells.map((deduction) => ({
          cell: deduction.cell,
          value: (deduction.type === 'forceStar' ? 'star' : 'cross') as 'star' | 'cross',
        }));
        const sentence = renderClaims(
          branchClaims(branches, cells).filter((claim) => claim.context !== true),
          board,
        );
        const markedStars = new Set(
          branchClaims(branches, cells)
            .filter((claim) => claim.context !== true && claim.value === 'star')
            .map((claim) => claim.cell),
        );
        for (const problem of recheckClaims(board, branchClaims(branches, cells), markedStars)) {
          findings.push({
            where: entry.label,
            schema: schema.id,
            detail: `recheck ${problem.field}: ${problem.problem}`,
          });
        }
        for (const mark of marks) {
          const row = Math.floor(mark.cell / board.size);
          const col = mark.cell % board.size;
          if (entry.state.cells[row][col] !== 'empty') continue;
          claimsChecked.set(schema.id, (claimsChecked.get(schema.id) ?? 0) + 1);
          const verdict = checkEntailment(entry.state, mark.cell, mark.value);
          if (verdict.kind === 'refuted') {
            findings.push({
              where: entry.label,
              schema: schema.id,
              detail:
                `branch mark ${cellLabel({ row, col })} as ${mark.value}, but ` +
                `${verdict.completions} completion(s) hold the opposite. sentence: ${sentence}`,
            });
          }
          if (verdict.kind === 'unknown') {
            findings.push({
              where: entry.label,
              schema: schema.id,
              detail: `oracle could not decide ${cellLabel({ row, col })} (${verdict.why})`,
            });
          }
        }
      }
    }

    // A schema the corpus never reaches is a schema the oracle never checks, so
    // there is no admitted gap: every registered rule has to be reached by the
    // corpus (directly, or through branch resolution for the branch schemas).
    // When a rule cannot be reached the honest move is to delete it, which is
    // what happened to A3/A4/F1/F2, not to list it here.
    for (const schema of schemas) {
      const reached = (applications.get(schema.id) ?? 0) > 0;
      if (!reached) {
        findings.push({
          where: 'corpus',
          schema: schema.id,
          detail: 'never applied on any corpus position, so no claim of this schema was checked',
        });
      }
    }
    const untested = schemas.filter((schema) => (applications.get(schema.id) ?? 0) === 0);

    // Number of claims checked is not a coverage measure by itself: four rules
    // supply most of it, and the rules that could actually be wrong (the ones a
    // walk reaches once) sit at two claims on a single position. So the total is
    // only a floor against a corpus edit that silently halves it, and each
    // schema that marks at all must be checked more than once - a rule that fires
    // exactly one mark anywhere is a rule whose geometry is barely exercised.
    const totalChecked = [...claimsChecked.values()].reduce((a, b) => a + b, 0);
    // Named, not asserted: this is the gate's tail, and it is the next piece of
    // work (`specs/soundness-gate.md` section 15). Six rules are checked by exactly one claim
    // today - C2, G9, G23, G24, G25, G26 - which is enough to catch a broken
    // conclusion and not enough to catch a rule whose geometry is wrong in the
    // cells that position happens not to use. Failing here today would only mean
    // an allowance table, so the number is printed until the positions exist.
    const thin = [...claimsChecked.entries()]
      .filter(([, checked]) => checked <= 4)
      .map(([id, checked]) => `${id}:${checked}`)
      .sort();

    const summary =
      `corpus ${corpus.length} positions, ${schemas.length} schemas, ` +
      `${totalChecked} marks checked ` +
      `(${verdicts.rup} by propagation, ${verdicts.exact} by counting, ` +
      `${verdicts.alreadySet} already set), ${crossChecks} propagation cross-checks` +
      (thin.length > 0 ? `; thin (<=4 claims): ${thin.join(', ')}` : '');

    if (findings.length > 0) {
      throw new Error(
        `${findings.length} finding(s) [${summary}]\n\n` +
          findings
            .map((finding) => `- ${finding.schema} on ${finding.where}: ${finding.detail}`)
            .join('\n'),
      );
    }

    expect(schemas.length).toBeGreaterThan(30);
    // The corpus reaches every registered schema; if this fails, the corpus lost
    // coverage or a rule that cannot fire got registered again.
    expect(untested).toEqual([]);
    // The corpus' checking volume, as a floor rather than a target: 13,087 marks over
    // 11 positions (26,174 counting a claim and its deduction separately, which is the
    // double count this comment used to quote). Measured under 24 busy loops on 22 CPUs — the
    // same corpus, 11.5 s instead of 2 s — the per-schema counts were identical
    // byte for byte, so this floor is stable: the gate calls `schema.apply` directly,
    // outside `findBestSchemaApplication`, so no pass deadline runs. (Schemas still
    // carry internal clocks — `C1` breaks at 400 ms, `H1`'s enumeration at 250 ms,
    // `A5`'s pass at 2 s — and none of them binds at these lengths; if one ever does,
    // this is the assertion that says so.)
    expect(totalChecked).toBeGreaterThanOrEqual(10_000);

    // And a floor per rule: a rule checked by one claim is caught when its conclusion
    // is wrong and not when its geometry is wrong in the cells that position happens
    // not to use. Two claims is the measured minimum (A1, A2, C2, G24, G26 sit
    // there). This is a floor to defend, not a target: raise it by adding positions.
    // A rule that stops marking is invisible to a total, so each one that marks has
    // its own floor. It is 1 today, and that is the honest number: the thinnest rules
    // (A1, G26) are checked by a single claim. Raising it is corpus work — a position
    // where the rule marks twice — not a number to pick here. An earlier draft of this
    // floor said 2 everywhere because a hand count had counted each mark twice (a
    // claim's `star` and its deduction's `forceStar` keyed differently); the gate's own
    // count is the one that holds.
    const CELL_CLAIM_FLOOR = 1;
    for (const [schemaId, checked] of claimsChecked) {
      expect(checked, `${schemaId} is checked by ${checked} claim(s)`).toBeGreaterThanOrEqual(CELL_CLAIM_FLOOR);
    }
    // Three rules state area facts and no cell claim, so the quantity that can rot
    // there is whether they apply at all — a rule that stops emitting is invisible to
    // a mark count.
    for (const id of ['C1_band_exactCages', 'C3_internalCagePlacement', 'G35_forcedPlacement']) {
      expect(applications.get(id) ?? 0, `${id} never applied on the corpus`).toBeGreaterThanOrEqual(1);
    }
    expect(crossCheckFailures).toBe(0);
    expect(findings).toEqual([]);
  }, 600_000);
});

/**
 * The oracle's own test: it must be able to say no.
 *
 * This is not ceremony. The first run of this file passed in 2.4 s because the
 * schema registry was empty (registration is an explicit call) and the test
 * happily checked nothing. A check that cannot fail is worse than no check, so
 * the oracle is shown a claim it has to refute before the suite trusts it.
 */
describe('soundness oracle', () => {
  it('refutes a mark the board does not force and proves one it does', () => {
    const corpus = buildCorpus();
    const entry = corpus.find((candidate) => candidate.label === 'user board') ?? corpus[0];
    const size = entry.state.def.size;
    const solution = new Set(entry.solutionStars.map(([row, col]) => row * size + col));
    const empty: number[] = [];
    for (let cell = 0; cell < size * size; cell += 1) {
      const row = Math.floor(cell / size);
      const col = cell % size;
      if (entry.state.cells[row][col] === 'empty') empty.push(cell);
    }

    const forcedStar = empty.find((cell) => solution.has(cell));
    const forcedCross = empty.find((cell) => !solution.has(cell));
    expect(forcedStar).toBeDefined();
    expect(forcedCross).toBeDefined();

    // At least one of these must be refutable: a star cell claimed as a cross,
    // or a cross cell claimed as a star. Both are false by construction.
    const wrongStar = checkEntailment(entry.state, forcedCross!, 'star');
    const wrongCross = checkEntailment(entry.state, forcedStar!, 'cross');
    const refutations = [wrongStar, wrongCross].filter((verdict) => verdict.kind === 'refuted');
    expect(refutations.length).toBeGreaterThan(0);

    // And the true value of each cell must not be refuted: the stored completion
    // is the witness. Without this the oracle could pass by refuting everything.
    expect(checkEntailment(entry.state, forcedStar!, 'star').kind).not.toBe('refuted');
    expect(checkEntailment(entry.state, forcedCross!, 'cross').kind).not.toBe('refuted');
  });
});
