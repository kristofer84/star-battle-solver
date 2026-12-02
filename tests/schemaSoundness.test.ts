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
 * Schemas the corpus cannot reach yet, with what each needs. An entry here is an
 * admitted gap, not a pass: the oracle does not check that rule today.
 */
const NOT_REACHED: Record<string, string> = {
  A1_rowBand_regionBudget: 'a row band whose regions contribute an exact budget with nothing left over for a partially covered region; the corpus lost the position that reached it',
  A3_region_rowBandPartition: 'one region split across two row bands with the other bands quota exact; no sampled position has it',
  A4_region_colBandPartition: 'the column-band twin of A3; no sampled position has it',
  F1_regionPairExclusion: 'two regions competing for one saturated area; no sampled position has it',
  F2_exclusivityChains: 'a chain A forces B forces C across areas; no sampled position has it',
  C2_cages_regionQuota: 'a band whose empty cells are exactly its 2x2 block packing, rare in sampled positions',
  G22_kissingLs: 'two L-shaped regions that touch; needs a board layout the sampled positions do not produce',
  G24_pressuredTs: 'a T-shaped region under pressure; needs a board layout the sampled positions do not produce',
};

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

    // A schema the corpus never reaches is a schema the oracle never checks.
    // The list below is the admitted gap: an entry is a rule this file does not
    // test, and it has to be removed when a position that reaches the rule is
    // added to the corpus (the generator prints the coverage it achieved).
    // Listing an entry that is reached also fails, so the table cannot rot.
    for (const schema of schemas) {
      const reached = (applications.get(schema.id) ?? 0) > 0;
      const admitted = NOT_REACHED[schema.id];
      if (!reached && admitted === undefined) {
        findings.push({
          where: 'corpus',
          schema: schema.id,
          detail: 'never applied on any corpus position, so no claim of this schema was checked',
        });
      }
      if (reached && admitted !== undefined) {
        findings.push({
          where: 'corpus',
          schema: schema.id,
          detail: 'listed in NOT_REACHED but the corpus reaches it; remove the entry',
        });
      }
    }
    const untested = schemas.filter((schema) => NOT_REACHED[schema.id] !== undefined);

    const summary =
      `corpus ${corpus.length} positions, ${schemas.length} schemas, ` +
      `${[...claimsChecked.values()].reduce((a, b) => a + b, 0)} marks checked ` +
      `(${verdicts.rup} by propagation, ${verdicts.exact} by counting, ` +
      `${verdicts.alreadySet} already set), ${crossChecks} propagation cross-checks`;

    if (findings.length > 0) {
      throw new Error(
        `${findings.length} finding(s) [${summary}]\n\n` +
          findings
            .map((finding) => `- ${finding.schema} on ${finding.where}: ${finding.detail}`)
            .join('\n'),
      );
    }

    expect(schemas.length).toBeGreaterThan(30);
    // The admitted gap is allowed to shrink, not to grow silently: if this fails,
    // the corpus lost coverage and the new entry has to be justified here.
    expect(untested.length).toBeLessThanOrEqual(8);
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
