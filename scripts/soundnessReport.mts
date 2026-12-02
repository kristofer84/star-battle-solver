/**
 * Soundness report: which schema marks are not entailed by the board.
 *
 * The test (`tests/schemaSoundness.test.ts`) asserts that the count is zero; this
 * script is the same check with the detail a person needs while fixing a rule: a
 * per-schema count and a couple of examples carrying the rendered sentence.
 *
 *   npx tsx scripts/soundnessReport.mts            # every schema
 *   npx tsx scripts/soundnessReport.mts C3         # schemas whose id matches
 *
 * Exit code 1 when anything is refuted, so it can gate a shell loop.
 */
import { initSchemas } from '../src/logic/schemas';
import { getAllSchemas, getBranchSchemas } from '../src/logic/schemas/registry';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { renderClaims } from '../src/logic/schemas/explanation/render';
import { cellLabel } from '../src/logic/helpers';
import { buildCorpus } from '../tests/helpers/stateCorpus';
import { checkEntailment } from '../tests/helpers/soundnessOracle';

initSchemas();

const filter = process.argv[2] ?? '';
const schemas = [...new Map(
  [...getAllSchemas(), ...getBranchSchemas()].map((schema) => [schema.id, schema]),
).values()].filter((schema) =>
  schema.id.toLowerCase().includes(filter.toLowerCase()),
);
const corpus = buildCorpus();

const refuted = new Map<string, number>();
const applications = new Map<string, number>();
const examples = new Map<string, string[]>();
const verdicts = new Map<string, number>();
let marks = 0;

const started = Date.now();

for (const entry of corpus) {
  const board = puzzleStateToBoardState(entry.state);
  for (const schema of schemas) {
    let apps;
    try {
      apps = await schema.apply({ state: board, puzzleState: entry.state });
    } catch (error) {
      console.log(`!! ${schema.id} threw on ${entry.label}: ${error}`);
      continue;
    }
    for (const app of apps) {
      applications.set(schema.id, (applications.get(schema.id) ?? 0) + 1);
      const claims = app.claims ?? [];
      for (const deduction of app.deductions) {
        if ('kind' in deduction) continue;
        const row = Math.floor(deduction.cell / board.size);
        const col = deduction.cell % board.size;
        // Production drops a mark on a cell that already holds a value, so it is
        // not something a user could ever see.
        if (entry.state.cells[row][col] !== 'empty') continue;

        marks += 1;
        const value = deduction.type === 'forceStar' ? 'star' : 'cross';
        const verdict = checkEntailment(entry.state, deduction.cell, value);
        const key = verdict.kind === 'entailed' ? `entailed:${verdict.how}` : verdict.kind;
        verdicts.set(key, (verdicts.get(key) ?? 0) + 1);

        if (verdict.kind !== 'refuted') continue;
        refuted.set(schema.id, (refuted.get(schema.id) ?? 0) + 1);
        const list = examples.get(schema.id) ?? [];
        if (list.length < 3) {
          const claim = claims.find((entry) => entry.cell === deduction.cell);
          list.push(
            `${entry.label}: ${cellLabel({ row, col })} marked ${value} via ` +
              `${claim?.reason.kind ?? 'no claim'}\n    ${claim ? renderClaims([claim], board) : '-'}`,
          );
          examples.set(schema.id, list);
        }
      }
    }
  }
}

const total = [...refuted.values()].reduce((a, b) => a + b, 0);
console.log(
  `corpus ${corpus.length} positions, ${schemas.length} schemas, ${marks} marks, ` +
    `${((Date.now() - started) / 1000).toFixed(1)}s`,
);
console.log(
  [...verdicts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${key}=${count}`)
    .join(' '),
);
console.log(`refuted marks: ${total}`);
for (const [schemaId, count] of [...refuted.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`\n## ${schemaId}: ${count} refuted`);
  for (const example of examples.get(schemaId) ?? []) console.log(`  - ${example}`);
}

// Reported, not failed on: a schema the corpus never reaches is not checked.
const unreached = schemas.filter((schema) => (applications.get(schema.id) ?? 0) === 0);
if (unreached.length > 0) {
  console.log(`\nnever applied: ${unreached.map((schema) => schema.id).join(', ')}`);
}

process.exit(total === 0 ? 0 : 1);
