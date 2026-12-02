/**
 * Does the choice of mark matter? Measurement only, no rules added.
 *
 *   npx tsx scripts/probeOrder.mts                # example board, every ordering
 *   npx tsx scripts/probeOrder.mts --samples      # bundled boards, pipeline order
 *
 * Per position the script enumerates what the pipeline could take: every cell
 * deduction from the schema collection pass (`getAllSchemaApplications`) plus the
 * branch pass, filtered to cells that `checkEntailment` proves (so a mark counted
 * as "available" is both proposed by a schema and entailed by the board).
 *
 * Applying a mark is not done through `findNextHint`; the walk applies the cell
 * the chosen ordering picks, which makes the ordering the only variable.
 * `findNextHint` supplies the baseline (used for the trace the variants diverge
 * from) and the check that the enumeration contains what it picked.
 *
 * Not production code.
 */
import type { PuzzleState } from '../src/types/puzzle';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { findNextHint } from '../src/logic/techniques';
import {
  getAllSchemaApplications,
  findBranchSchemaApplication,
  lastSchemaPass,
} from '../src/logic/schemas/runtime';
import { getAllSchemas } from '../src/logic/schemas/registry';
import { checkEntailment } from '../tests/helpers/soundnessOracle';
import { verifyForcedCell } from '../src/logic/schemas/verification/schemaHintVerifier';
import { countSolutions } from '../src/logic/search';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';

type Value = 'star' | 'cross';
interface Mark {
  cell: number;
  value: Value;
  /** Schema that proposed it, for the report. */
  by: string;
}

const SIZE = 10;

function clone(state: PuzzleState): PuzzleState {
  return { def: state.def, cells: state.cells.map((row) => [...row]) };
}

function signature(state: PuzzleState): string {
  return state.cells.map((row) => row.map((c) => (c === 'star' ? 'S' : c === 'cross' ? 'x' : '.')).join('')).join('');
}

function undecided(state: PuzzleState): number {
  let n = 0;
  for (const row of state.cells) for (const c of row) if (c === 'empty') n += 1;
  return n;
}

function countMarks(state: PuzzleState): { stars: number; crosses: number } {
  let stars = 0;
  let crosses = 0;
  for (const row of state.cells) {
    for (const c of row) {
      if (c === 'star') stars += 1;
      else if (c === 'cross') crosses += 1;
    }
  }
  return { stars, crosses };
}

function rc(cell: number): string {
  return `R${Math.floor(cell / SIZE) + 1}C${(cell % SIZE) + 1}`;
}

/** Every cell a schema states and the board entails, in proposal order. */
const availableCache = new Map<string, Mark[]>();

/**
 * Deadline handed to the enumeration. 30 s is "untruncated"; 500 ms is the
 * pipeline's own plain-pass and branch-pass budget, so a run at 500 ms answers
 * whether an ordering still completes when the enumeration is as starved as the
 * shipped hint path.
 */
let enumBudgetMs = 30_000;

async function availableMarks(state: PuzzleState): Promise<Mark[]> {
  const key = `${enumBudgetMs}:${signature(state)}`;
  const cached = availableCache.get(key);
  if (cached) return cached;

  const started = Date.now();
  const trace = process.env.PROBE_TRACE === '1';

  const marks: Mark[] = [];
  const seen = new Set<string>();
  const push = (cell: number, value: Value, by: string) => {
    const id = `${cell}:${value}`;
    if (seen.has(id)) return;
    const row = Math.floor(cell / SIZE);
    const col = cell % SIZE;
    if (state.cells[row][col] !== 'empty') return;
    seen.add(id);
    marks.push({ cell, value, by });
  };

  const apps = await getAllSchemaApplications(state, { deadline: Date.now() + enumBudgetMs });

  for (const app of apps) {
    for (const ded of app.deductions) {
      if ('kind' in ded) continue;
      push(ded.cell, ded.type === 'forceStar' ? 'star' : 'cross', app.schemaId);
    }
  }
  const branch = await findBranchSchemaApplication(state, undefined, { budgetMs: enumBudgetMs });
  if (branch) {
    for (const ded of branch.deductions) {
      if ('kind' in ded) continue;
      push(ded.cell, ded.type === 'forceStar' ? 'star' : 'cross', branch.schemaId);
    }
  }

  // Proposal is not a proof: the hint layer refuses anything the board does not
  // entail, so an ordering may only choose among the entailed ones.
  const entailed = marks.filter((mark) => checkEntailment(state, mark.cell, mark.value).kind === 'entailed');
  if (trace) {
    process.stderr.write(
      `  [enum] ${undecided(state)} undecided, ${apps.length} apps, ${marks.length} proposed, ${entailed.length} entailed, ${Date.now() - started}ms\n`,
    );
  }
  availableCache.set(key, entailed);
  return entailed;
}

function applyMark(state: PuzzleState, mark: Mark): PuzzleState {
  const next = clone(state);
  next.cells[Math.floor(mark.cell / SIZE)][mark.cell % SIZE] = mark.value;
  return next;
}

function regionUndecided(state: PuzzleState, cell: number): number {
  const regionId = state.def.regions[Math.floor(cell / SIZE)][cell % SIZE];
  let n = 0;
  for (let row = 0; row < SIZE; row += 1) {
    for (let col = 0; col < SIZE; col += 1) {
      if (state.def.regions[row][col] === regionId && state.cells[row][col] === 'empty') n += 1;
    }
  }
  return n;
}

/** Deterministic 32-bit PRNG, so any claimed ordering is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Strategy = 'pipeline' | 'star-first' | 'region-order' | 'random';

interface Step {
  hint: number;
  cell: number;
  value: Value;
  available: Mark[];
  by: string;
  /** Candidate marks the schemas proposed but the board does not entail. */
  refused: number;
}

function choose(strategy: Strategy, available: Mark[], state: PuzzleState, rnd: () => number): Mark {
  if (strategy === 'star-first') {
    const star = available.find((m) => m.value === 'star');
    return star ?? available[0];
  }
  if (strategy === 'region-order') {
    return [...available].sort(
      (a, b) => regionUndecided(state, a.cell) - regionUndecided(state, b.cell) || a.cell - b.cell,
    )[0];
  }
  if (strategy === 'random') {
    return available[Math.floor(rnd() * available.length)];
  }
  return available[0];
}

interface Walk {
  strategy: string;
  steps: Step[];
  board: PuzzleState;
  completed: boolean;
}

async function walk(
  start: PuzzleState,
  strategy: Strategy,
  config: { seed?: number; maxSteps?: number; useFindNextHint?: boolean } = {},
): Promise<Walk> {
  const maxSteps = config.maxSteps ?? 200;
  const rnd = mulberry32(config.seed ?? 1);
  let state = clone(start);
  const steps: Step[] = [];

  for (let i = 0; i < maxSteps; i += 1) {
    const available = await availableMarks(state);
    if (available.length === 0) {
      return { strategy, steps, board: state, completed: undecided(state) === 0 };
    }
    let mark: Mark;
    if (config.useFindNextHint) {
      const hint = await findNextHint(state);
      if (!hint) return { strategy, steps, board: state, completed: false };
      const cell = hint.resultCells[0].row * SIZE + hint.resultCells[0].col;
      const value: Value = hint.kind === 'place-star' ? 'star' : 'cross';
      const found = available.find((m) => m.cell === cell && m.value === value);
      mark = found ?? { cell, value, by: `findNextHint:${hint.technique}` };
    } else {
      mark = choose(strategy, available, state, rnd);
    }
    steps.push({ hint: i + 1, cell: mark.cell, value: mark.value, available, by: mark.by });
    state = applyMark(state, mark);
  }
  return { strategy, steps, board: state, completed: undecided(state) === 0 };
}

/** How many of the remaining cells the exact counter pins down. */
function provedRemaining(state: PuzzleState): number {
  let proved = 0;
  for (let cell = 0; cell < SIZE * SIZE; cell += 1) {
    const row = Math.floor(cell / SIZE);
    const col = cell % SIZE;
    if (state.cells[row][col] !== 'empty') continue;
    for (const value of ['star', 'cross'] as const) {
      if (checkEntailment(state, cell, value).kind === 'entailed') {
        proved += 1;
        break;
      }
    }
  }
  return proved;
}

function completions(state: PuzzleState): number {
  const result = countSolutions(state, { maxCount: 2, timeoutMs: 10_000 });
  return result.timedOut ? -1 : result.count;
}

function describe(name: string, result: Walk): string {
  const left = undecided(result.board);
  const { stars, crosses } = countMarks(result.board);
  const tail = result.completed
    ? 'completed'
    : `stall, ${left} left, ${provedRemaining(result.board)} of them proved${completions(result.board) > 1 ? ' (board NOT unique)' : ''}`;
  return `${name.padEnd(22)} hints=${String(result.steps.length).padStart(2)} stars=${String(stars).padStart(2)} crosses=${String(crosses).padStart(2)} ${tail}`;
}

function firstDivergence(a: Walk, b: Walk): string {
  for (let i = 0; i < Math.min(a.steps.length, b.steps.length); i += 1) {
    if (a.steps[i].cell !== b.steps[i].cell || a.steps[i].value !== b.steps[i].value) {
      return `step ${i + 1}: baseline ${a.steps[i].value === 'star' ? 'S' : 'x'}${rc(a.steps[i].cell)} (${a.steps[i].by}) vs ${b.steps[i].value === 'star' ? 'S' : 'x'}${rc(b.steps[i].cell)} (${b.steps[i].by}); both had ${a.steps[i].available.length} marks`;
    }
  }
  return 'no divergence before one of them stopped';
}

/**
 * The pipeline alone, no enumeration before the call: the walk the tests and the
 * UI take. Used to check that the premise position is reproducible and to measure
 * the bundled boards, where the question is the pipeline's own reach.
 */
async function pipelineOnly(start: PuzzleState): Promise<Walk> {
  const state = clone(start);
  const steps: Step[] = [];
  for (let i = 0; i < 200; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    const cell = hint.resultCells[0].row * SIZE + hint.resultCells[0].col;
    const value: Value = hint.kind === 'place-star' ? 'star' : 'cross';
    steps.push({ hint: i + 1, cell, value, available: [], by: hint.technique });
    state.cells[hint.resultCells[0].row][hint.resultCells[0].col] = value;
  }
  return { strategy: 'pipeline', steps, board: state, completed: undecided(state) === 0 };
}

function traceOf(result: Walk): string {
  return result.steps.map((s) => `${s.value === 'star' ? 'S' : 'x'}${rc(s.cell)}`).join(' ');
}

async function baselineMode(): Promise<void> {
  const start = createEmptyPuzzleState({ size: SIZE, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (let run = 1; run <= 3; run += 1) {
    const result = await pipelineOnly(start);
    console.log(
      `run ${run}: hints=${result.steps.length} left=${undecided(result.board)} trace=${traceOf(result)}`,
    );
  }
}

async function exampleBoard(): Promise<void> {
  const start = createEmptyPuzzleState({ size: SIZE, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  console.log('=== example board ===');

  const plain = await pipelineOnly(start);
  console.log(describe('pipeline (no enumeration)', plain));
  console.log('  trace:', traceOf(plain));

  const baseline = await walk(start, 'pipeline', { useFindNextHint: true });
  console.log(describe('pipeline (with enumeration)', baseline));
  console.log('  marks available per step:', baseline.steps.map((s) => s.available.length).join(','));
  console.log('  first divergence from no-enumeration:', firstDivergence(plain, baseline));

  const starFirst = await walk(start, 'star-first');
  console.log(describe('star-first', starFirst));
  console.log('  first divergence:', firstDivergence(baseline, starFirst));

  const regionOrder = await walk(start, 'region-order');
  console.log(describe('region-order', regionOrder));
  console.log('  first divergence:', firstDivergence(baseline, regionOrder));

  for (const seed of [1, 7, 42, 1729]) {
    const random = await walk(start, 'random', { seed });
    console.log(describe(`random seed=${seed}`, random));
    console.log('  first divergence:', firstDivergence(baseline, random));
  }

  // Same orderings, enumeration starved to the pipeline's own 500 ms budget.
  enumBudgetMs = 500;
  for (const strategy of ['star-first', 'region-order'] as const) {
    const starved = await walk(start, strategy);
    console.log(describe(`${strategy} (500ms budget)`, starved));
  }
  const starvedRandom = await walk(start, 'random', { seed: 1 });
  console.log(describe('random seed=1 (500ms)', starvedRandom));
  enumBudgetMs = 30_000;
}

async function bundledBoards(): Promise<void> {
  console.log('=== bundled boards, pipeline order ===');
  for (const puzzle of samplePuzzles) {
    const start = parsePuzzleString(puzzle.data);
    const result = await pipelineOnly(start);
    const left = undecided(result.board);
    const { stars, crosses } = countMarks(result.board);
    const proved = left > 0 ? provedRemaining(result.board) : 0;
    const worlds = left > 0 ? completions(result.board) : 1;
    console.log(
      `${puzzle.name.padEnd(14)} hints=${String(result.steps.length).padStart(3)} stars=${String(stars).padStart(2)} crosses=${String(crosses).padStart(2)} left=${String(left).padStart(2)} proved=${String(proved).padStart(2)} completions=${worlds}${result.completed ? ' COMPLETED' : ''}`,
    );
  }
}

/**
 * The premise position (39 hints, 61 undecided) examined three ways: what the
 * schemas propose, what the pipeline's own verifier proves, and whether the
 * pipeline answers after its collection cache has been filled once.
 */
async function premiseMode(): Promise<void> {
  const start = createEmptyPuzzleState({ size: SIZE, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  const state = clone(start);
  for (let i = 0; i < 39; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) throw new Error(`stalled at hint ${i}`);
    state.cells[hint.resultCells[0].row][hint.resultCells[0].col] =
      hint.kind === 'place-star' ? 'star' : 'cross';
  }
  console.log(`premise: ${undecided(state)} undecided, findNextHint=${(await findNextHint(state)) ? 'hint' : 'null'}`);

  const collectStart = Date.now();
  const apps = await getAllSchemaApplications(state, { deadline: Date.now() + 30_000 });
  console.log(`  collection pass: ${Date.now() - collectStart}ms`);

  for (const budget of [500, 30_000]) {
    const branchStart = Date.now();
    const branch = await findBranchSchemaApplication(state, undefined, { budgetMs: budget });
    const marks = branch
      ? branch.deductions.filter((ded) => !('kind' in ded)).map((ded) => {
          const cell = (ded as { cell: number }).cell;
          return `${(ded as { type: string }).type === 'forceStar' ? 'S' : 'x'}${rc(cell)}`;
        })
      : [];
    console.log(`  branch pass budget=${budget}ms: ${Date.now() - branchStart}ms, ${branch ? branch.schemaId : 'nothing'} ${marks.join(' ')}`);
  }

  const proposed = new Map<number, Value>();
  for (const app of apps) {
    for (const ded of app.deductions) {
      if ('kind' in ded) continue;
      const row = Math.floor(ded.cell / SIZE);
      const col = ded.cell % SIZE;
      if (state.cells[row][col] !== 'empty') continue;
      proposed.set(ded.cell, ded.type === 'forceStar' ? 'star' : 'cross');
    }
  }
  console.log(`  collection pass: ${apps.length} applications, ${proposed.size} distinct cell marks`);

  let proved = 0;
  for (const [cell, value] of proposed) {
    const verdict = await verifyForcedCell(
      state,
      { row: Math.floor(cell / SIZE), col: cell % SIZE, value },
      { perCheckTimeoutMs: 250, maxSolutionsToFind: 1 },
    );
    if (verdict.status === 'proved') proved += 1;
  }
  console.log(`  verifyForcedCell proved ${proved} of ${proposed.size} (same settings as the hint path)`);

  const after = await findNextHint(state);
  console.log(
    `  findNextHint after one collection pass: ${after ? `${after.kind} R${after.resultCells[0].row + 1}C${after.resultCells[0].col + 1}` : 'null'}`,
  );
  const available = await availableMarks(state);
  console.log(`  entailed+proposed marks: ${available.length} (${available.map((m) => `${m.value === 'star' ? 'S' : 'x'}${rc(m.cell)}`).join(' ')})`);
}

/**
 * For every bundled board that stalls: is the stall the pipeline's own reach, or
 * is a mark there both proposed and entailed? Reports the branch pass with its
 * real budget and the plain pass cost, so a budget-caused stall is visible.
 */
async function spotMode(indices: number[]): Promise<void> {
  for (const index of indices) {
    const puzzle = samplePuzzles[index];
    const start = parsePuzzleString(puzzle.data);
    const state = clone(start);
    for (let i = 0; i < 200; i += 1) {
      const hint = await findNextHint(state);
      if (!hint) break;
      state.cells[hint.resultCells[0].row][hint.resultCells[0].col] =
        hint.kind === 'place-star' ? 'star' : 'cross';
    }
    const left = undecided(state);
    if (left === 0) continue;
    const repeat = await findNextHint(state);
    const pass = { ...lastSchemaPass };
    const collectStart = Date.now();
    const apps = await getAllSchemaApplications(state, { deadline: Date.now() + 30_000 });
    const collectMs = Date.now() - collectStart;
    const proposed = new Map<number, Value>();
    for (const app of apps) {
      for (const ded of app.deductions) {
        if ('kind' in ded) continue;
        const row = Math.floor(ded.cell / SIZE);
        const col = ded.cell % SIZE;
        if (state.cells[row][col] !== 'empty') continue;
        proposed.set(ded.cell, ded.type === 'forceStar' ? 'star' : 'cross');
      }
    }
    const entailed = [...proposed].filter(([cell, value]) => checkEntailment(state, cell, value).kind === 'entailed');
    let rupCells = 0;
    let exactCells = 0;
    for (let cell = 0; cell < SIZE * SIZE; cell += 1) {
      if (state.cells[Math.floor(cell / SIZE)][cell % SIZE] !== 'empty') continue;
      for (const value of ['star', 'cross'] as const) {
        const verdict = checkEntailment(state, cell, value);
        if (verdict.kind !== 'entailed') continue;
        if (verdict.how === 'rup') rupCells += 1;
        else if (verdict.how === 'exact') exactCells += 1;
        break;
      }
    }
    const branchStart = Date.now();
    const branch = await findBranchSchemaApplication(state, undefined, { budgetMs: 500 });
    const branchMs = Date.now() - branchStart;
    const branchMarks = branch ? branch.deductions.filter((d) => !('kind' in d)).length : 0;
    console.log(
      `${puzzle.name.padEnd(14)} left=${String(left).padStart(2)} repeat=${repeat ? 'hint' : 'null'} plain=${pass.totalMs}ms checked=${pass.schemasChecked}/${getAllSchemas().length} truncated=${pass.stoppedByBudget} apps=${String(apps.length).padStart(2)}(${collectMs}ms) proposed=${proposed.size} entailed=${entailed.length} branch500ms=${branchMarks}(${branchMs}ms) provedCells=rup:${rupCells}/exact:${exactCells}`,
    );
  }
}

/**
 * One bundled board, walked in a fresh process: the plain pass is capped at
 * 500 ms, so positions walked after other boards in the same process are not
 * comparable. Run one board per process to get a number that reproduces.
 */
async function boardMode(index: number): Promise<void> {
  const puzzle = samplePuzzles[index];
  const state = parsePuzzleString(puzzle.data);
  let hints = 0;
  for (; hints < 200; hints += 1) {
    const hint = await findNextHint(state);
    if (!hint) break;
    state.cells[hint.resultCells[0].row][hint.resultCells[0].col] =
      hint.kind === 'place-star' ? 'star' : 'cross';
  }
  const left = undecided(state);
  const { stars, crosses } = countMarks(state);
  const line = `${puzzle.name.padEnd(14)} hints=${String(hints).padStart(3)} stars=${String(stars).padStart(2)} crosses=${String(crosses).padStart(2)} left=${String(left).padStart(2)}`;
  if (left === 0) {
    console.log(`${line} COMPLETED`);
    return;
  }
  let rup = 0;
  let exact = 0;
  for (let cell = 0; cell < SIZE * SIZE; cell += 1) {
    if (state.cells[Math.floor(cell / SIZE)][cell % SIZE] !== 'empty') continue;
    for (const value of ['star', 'cross'] as const) {
      const verdict = checkEntailment(state, cell, value);
      if (verdict.kind !== 'entailed') continue;
      if (verdict.how === 'rup') rup += 1;
      else if (verdict.how === 'exact') exact += 1;
      break;
    }
  }
  const branch = await findBranchSchemaApplication(state, undefined, { budgetMs: 500 });
  const branchMarks = branch ? branch.deductions.filter((d) => !('kind' in d)).length : 0;
  const worlds = completions(state);
  console.log(
    `${line} proved: rup=${rup} exact=${exact} branch500ms=${branchMarks} completions=${worlds}`,
  );
}

/**
 * The position where the orderings part: what is on the table there, what the
 * pipeline takes, and whether the pipeline's own verifier proves the mark the
 * star-first ordering would take instead.
 */
async function divergeMode(hints: number, budgetMs = 30_000): Promise<void> {
  enumBudgetMs = budgetMs;
  const state = createEmptyPuzzleState({ size: SIZE, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  for (let i = 0; i < hints; i += 1) {
    const hint = await findNextHint(state);
    if (!hint) throw new Error(`stalled at hint ${i}`);
    state.cells[hint.resultCells[0].row][hint.resultCells[0].col] =
      hint.kind === 'place-star' ? 'star' : 'cross';
  }
  const pipelineChoice = await findNextHint(state);
  const available = await availableMarks(state);
  console.log(`after ${hints} hints, ${undecided(state)} undecided, enumeration budget ${budgetMs}ms`);
  console.log(
    `  findNextHint takes: ${pipelineChoice ? `${pipelineChoice.kind} R${pipelineChoice.resultCells[0].row + 1}C${pipelineChoice.resultCells[0].col + 1}` : 'null'}`,
  );
  for (const mark of available) {
    const started = Date.now();
    const verdict = await verifyForcedCell(
      state,
      { row: Math.floor(mark.cell / SIZE), col: mark.cell % SIZE, value: mark.value },
      { perCheckTimeoutMs: 250, maxSolutionsToFind: 1 },
    );
    console.log(
      `  available: ${mark.value === 'star' ? 'S' : 'x'}${rc(mark.cell)} from ${mark.by}, verifyForcedCell=${verdict.status} (${Date.now() - started}ms)`,
    );
  }
}

/**
 * The orderings alone, in a fresh process, with the enumeration starved to the
 * pipeline's 500 ms budget: does the ordering still complete when it only ever
 * sees what a shipped hint attempt would have time to enumerate?
 */
async function starvedMode(): Promise<void> {
  const start = createEmptyPuzzleState({ size: SIZE, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  console.log('=== example board, 500ms enumeration budget ===');
  const plain = await pipelineOnly(start);
  console.log(describe('pipeline (findNextHint)', plain));
  enumBudgetMs = 500;
  const starFirst = await walk(start, 'star-first');
  console.log(describe('star-first', starFirst));
  console.log('  divergence from pipeline:', firstDivergence(plain, starFirst));
  const regionOrder = await walk(start, 'region-order');
  console.log(describe('region-order', regionOrder));
  for (const seed of [1, 7, 42]) {
    const random = await walk(start, 'random', { seed });
    console.log(describe(`random seed=${seed}`, random));
  }
}

const mode = process.argv.includes('--samples')
  ? 'samples'
  : process.argv.includes('--baseline')
    ? 'baseline'
    : process.argv.includes('--premise')
      ? 'premise'
      : process.argv.includes('--spot')
        ? 'spot'
        : process.argv.includes('--starved')
          ? 'starved'
          : process.argv.includes('--diverge')
            ? 'diverge'
          : process.argv.some((a) => a.startsWith('--board='))
            ? process.argv.includes('--spot') ? 'spot' : 'board'
            : 'example';
if (mode === 'example') await exampleBoard();
else if (mode === 'baseline') await baselineMode();
else if (mode === 'premise') await premiseMode();
else if (mode === 'spot') {
  const arg = process.argv.find((a) => a.startsWith('--board='));
  await spotMode(arg ? [Number(arg.split('=')[1])] : samplePuzzles.map((_, i) => i));
}
else if (mode === 'board') {
  const arg = process.argv.find((a) => a.startsWith('--board=')) as string;
  await boardMode(Number(arg.split('=')[1]));
}
else if (mode === 'diverge') {
  const hintArg = process.argv.find((a) => a.startsWith('--hints='));
  const budgetArg = process.argv.find((a) => a.startsWith('--budget='));
  await divergeMode(hintArg ? Number(hintArg.split('=')[1]) : 36, budgetArg ? Number(budgetArg.split('=')[1]) : 30_000);
}
else if (mode === 'starved') await starvedMode();
else await bundledBoards();
