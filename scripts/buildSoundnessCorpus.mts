/**
 * Regenerate `tests/fixtures/soundnessCorpus.json`.
 *
 * The soundness test has to run on positions a real solve passes through, and
 * building those positions is the expensive part: a hint walk of the six bundled
 * boards takes minutes, because each step runs the whole technique pipeline with
 * verification. So the positions are generated here, once, and the test only
 * scans them.
 *
 * Two consequences, both intended:
 *
 *   - the corpus is reviewable. A position that changes the outcome of the test
 *     shows up as a diff in a JSON file, not as a different random draw.
 *   - the corpus has a coverage obligation. Positions are chosen greedily to
 *     reach as many schemas as possible for as few marks as possible, and the
 *     scan prints which schemas were never reached. A new schema that the corpus
 *     does not reach fails `tests/schemaSoundness.test.ts`, which is the signal
 *     to run this script again.
 *
 *   npm run corpus:soundness
 *
 * It writes the file, prints the selection and the coverage, and does not need
 * the fixes to be in place: it records positions, not verdicts.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { PuzzleState } from '../src/types/puzzle';
import { solvePuzzle } from '../src/logic/search';
import { findNextHint } from '../src/logic/techniques';
import { samplePuzzles } from '../src/specs/samplePuzzles';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';
import { initSchemas } from '../src/logic/schemas';
import { getAllSchemas, getBranchSchemas } from '../src/logic/schemas/registry';
import { puzzleStateToBoardState } from '../src/logic/schemas/model/state';
import { CellState } from '../src/logic/schemas/model/types';
import { parsePuzzleString } from '../tests/helpers/parsePuzzleString';


initSchemas();

const OUT = 'tests/fixtures/soundnessCorpus.json';
const USER_BOARD = `0x 0x 0x 0x 0s 1x 1 1x 1 1x
2 2x 2s 0x 1x 1x 1x 1x 1 3x
2 2x 0x 0x 1 3 3 3 3x 3x
4x 4x 0s 4x 3x 3x 3x 3x 3x 8s
4x 4x 0x 4x 3x 3s 3x 7s 7x 8x
5x 4s 4x 4s 6x 6x 7x 7x 8x 8x
5x 6x 4x 6x 6x 6 6 7 7x 8
5s 6x 6x 6 7 7x 7x 7x 8x 8
5x 5x 5x 6 6x 7x 9s 9x 9 9x
5x 5s 6x 6 9x 9x 9x 9x 9 9x`;

/**
 * The deep position where `C2_cages_regionQuota` fires on the example board:
 * rows 8-9 have two empty cells inside one of the band's two 2x2 blocks, and
 * region J has one star left in the block it covers. Recorded by the C2 test;
 * its marks are a subset of the published solution, which the soundness test
 * checks per corpus entry. This position also reaches A1's row-band budget.
 */
const EXAMPLE_C2_RECORDED = [
  'xxxsxxsxxx',
  'xsxxxxxxsx',
  'xxxsxsxxxx',
  'sxxxxxxxxs',
  'xxxxsxsxxx',
  'xxsxxxxxsx',
  'sxxxxsxxxx',
  'xx.xxxxsx.',
  'xx.xsxxxx.',
  'x.xxxxxsx.',
];

/**
 * Region shapes for the two synthetic boards below. They are not bundled
 * puzzles: the bundled layouts never produce an L or T region, so no hint walk
 * can reach `G22_kissingLs` or `G24_pressuredTs`.
 *
 * Each shape is a whole region, and each holds exactly two stars of the
 * published example solution, so the published solution is still a completion
 * of the board once the rest of the cells are split among the other regions.
 */
const KISSING_L_SHAPES: Array<Array<[number, number]>> = [
  [[2, 3], [2, 4], [2, 5], [3, 3], [4, 3]],
  [[5, 4], [5, 3], [5, 2], [4, 4], [3, 4]],
];
const PRESSURED_T_SHAPES: Array<Array<[number, number]>> = [
  [[0, 2], [0, 3], [0, 4], [1, 3], [2, 3]],
];

/** Positions kept in the fixture. Every one has to earn its place. */
const MAX_POSITIONS = 16;

/**
 * Generated boards whose walks join the candidate pool, read from the committed
 * fixture rather than regenerated.
 *
 * The bundled boards are eight layouts chosen for the app, and a gate that only
 * ever sees them cannot reach a rule whose shapes they do not contain — which is how
 * four dead schemas survived a year. The generated set supplies shapes nobody wrote
 * rules for, and it is a *fixture* because generation is a search: the boards are
 * built once (`scripts/generateBoards.mts`), verified (`scripts/buildGeneratedFixture.mts`),
 * and reviewed as a diff. Regenerating them here would make the corpus depend on a
 * search whose result is pinned nowhere.
 */
const GENERATED_FIXTURE = 'tests/fixtures/generatedBoards.json';

interface GeneratedBoard {
  seed: number;
  puzzle: string;
  solution: string;
}

/**
 * Boards reported from real use, one file per board, in the app's notation
 * (`tests/fixtures/userBoards/*.txt`). Marks in the file are kept, so a report is
 * the exact position the user was looking at, not a fresh board. Missing directory
 * is fine: the gate works without reports, it just learns less.
 */
const USER_BOARD_DIR = 'tests/fixtures/userBoards';

const schemas = [...getAllSchemas(), ...getBranchSchemas()];

interface Candidate {
  label: string;
  state: PuzzleState;
  solution: PuzzleState;
}

function makeRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** A partial solution: a random share of the solution's stars, then crosses. */
function sampleState(
  solution: PuzzleState,
  marks: number,
  starShare: number,
  random: () => number,
): PuzzleState {
  const size = solution.def.size;
  const state: PuzzleState = {
    def: solution.def,
    cells: Array.from({ length: size }, () => new Array(size).fill('empty')),
  };
  const stars: Array<[number, number]> = [];
  const others: Array<[number, number]> = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      (solution.cells[row][col] === 'star' ? stars : others).push([row, col]);
    }
  }
  const starCount = Math.min(stars.length, Math.round(marks * starShare));
  for (const [row, col] of shuffled(stars, random).slice(0, starCount)) {
    state.cells[row][col] = 'star';
  }
  const crossCount = Math.min(others.length, marks - starCount);
  for (const [row, col] of shuffled(others, random).slice(0, crossCount)) {
    state.cells[row][col] = 'cross';
  }
  return state;
}

/**
 * A board whose regions 0..k-1 are exactly `shapes` and whose remaining regions
 * each own two stars of `solution`.
 *
 * This is how a shape rule gets a position the bundled layouts do not produce:
 * the region shape is real, the board is a legal 10x10 two-star puzzle, and the
 * solution is a completion by construction, not a claim. The non-star cells are
 * handed to the nearest remaining region only to fill the board; no star moves
 * between regions.
 */
function shapeBoard(
  shapes: Array<Array<[number, number]>>,
  solution: PuzzleState,
): PuzzleState {
  const size = solution.def.size;
  const regions = Array.from({ length: size }, () => new Array<number>(size).fill(-1));
  const shapeCells = new Set<number>();
  shapes.forEach((cells, index) => {
    let stars = 0;
    for (const [row, col] of cells) {
      regions[row][col] = index;
      shapeCells.add(row * size + col);
      if (solution.cells[row][col] === 'star') stars += 1;
    }
    if (stars !== solution.def.starsPerUnit) {
      throw new Error(`shape ${index} holds ${stars} solution stars, not ${solution.def.starsPerUnit}`);
    }
  });

  const leftover: Array<[number, number]> = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (solution.cells[row][col] === 'star' && !shapeCells.has(row * size + col)) {
        leftover.push([row, col]);
      }
    }
  }
  const rest = size - shapes.length;
  if (leftover.length !== rest * solution.def.starsPerUnit) {
    throw new Error(`expected ${rest * solution.def.starsPerUnit} leftover stars, found ${leftover.length}`);
  }

  const anchors: Array<[number, number]> = [];
  for (let index = 0; index < rest; index += 1) {
    const pair = leftover.slice(
      index * solution.def.starsPerUnit,
      (index + 1) * solution.def.starsPerUnit,
    );
    for (const [row, col] of pair) regions[row][col] = shapes.length + index;
    anchors.push([
      pair.reduce((sum, [row]) => sum + row, 0) / pair.length,
      pair.reduce((sum, [, col]) => sum + col, 0) / pair.length,
    ]);
  }

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (regions[row][col] !== -1) continue;
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      anchors.forEach(([anchorRow, anchorCol], index) => {
        const distance = (row - anchorRow) ** 2 + (col - anchorCol) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      regions[row][col] = shapes.length + best;
    }
  }

  return {
    def: { size, starsPerUnit: solution.def.starsPerUnit, regions },
    cells: Array.from({ length: size }, () => new Array(size).fill('empty')),
  };
}

/** The recorded C2 position, as a state on the published layout. */
function exampleC2State(): PuzzleState {
  const def = { size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS };
  const state: PuzzleState = {
    def,
    cells: Array.from({ length: 10 }, () => new Array<'star' | 'cross' | 'empty'>(10).fill('empty')),
  };
  EXAMPLE_C2_RECORDED.forEach((line, row) => {
    for (let col = 0; col < line.length; col += 1) {
      if (line[col] === 's') state.cells[row][col] = 'star';
      else if (line[col] === 'x') state.cells[row][col] = 'cross';
    }
  });
  return state;
}

async function main(): Promise<void> {
  const candidates: Candidate[] = [];

  const userBoard = parsePuzzleString(USER_BOARD);
  const userSolution = solvePuzzle(userBoard.def);
  if (!userSolution) throw new Error('user board has no solution');
  candidates.push({ label: 'user board', state: userBoard, solution: userSolution });

  // The published example board is not one of the sample puzzles: it is the board
  // the headline tests walk, and the position where they stall is the reason this
  // corpus exists. Include its walk so a rule that only fires there is still
  // checked for soundness.
  {
    const empty = parsePuzzleString(
      EXAMPLE_REGIONS.map((row) => row.join(' ')).join('\n'),
      10,
      2,
    );
    const solution = solvePuzzle(empty.def);
    if (solution) {
      // A recorded solve the every-third-step walk skips. It reaches both the
      // C2 cage rule and A1's row-band budget, which the walk does not hand to
      // `apply`.
      candidates.push({
        label: 'example board recorded C2 cage',
        state: exampleC2State(),
        solution,
      });
      // Shape rules need region shapes the bundled layouts do not have. These
      // boards are legal, and the published solution is their completion.
      for (const [label, shapes] of [
        ['shape board kissing Ls', KISSING_L_SHAPES],
        ['shape board pressured T', PRESSURED_T_SHAPES],
      ] as const) {
        const state = shapeBoard(shapes as Array<Array<[number, number]>>, solution);
        candidates.push({ label, state, solution: { ...solution, def: state.def } });
      }
      const walked = parsePuzzleString(
        EXAMPLE_REGIONS.map((row) => row.join(' ')).join('\n'),
        10,
        2,
      );
      for (let step = 0; ; step += 1) {
        if (step % 3 === 0) {
          candidates.push({
            label: `example board hint walk step ${step}`,
            state: { def: walked.def, cells: walked.cells.map((line) => [...line]) },
            solution,
          });
        }
        const hint = await findNextHint(walked);
        if (!hint || step > 80) break;
        for (const cell of hint.resultCells) {
          walked.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
        }
      }
    }
  }

  // Generated boards: legal, unique by construction, and not shaped by the eight
  // layouts the app ships. Their walks are the positions the gate lacked.
  if (existsSync(GENERATED_FIXTURE)) {
    const generated = JSON.parse(readFileSync(GENERATED_FIXTURE, 'utf8')) as { boards: GeneratedBoard[] };
    for (const board of generated.boards) {
      const seed = board.seed;
      const solution = parsePuzzleString(board.solution);
      const walked = parsePuzzleString(board.puzzle);
      for (let step = 0; ; step += 1) {
        if (step % 3 === 0) {
          candidates.push({
            label: `generated board seed ${seed} step ${step}`,
            state: { def: walked.def, cells: walked.cells.map((line) => [...line]) },
            solution,
          });
        }
        const hint = await findNextHint(walked);
        if (!hint || step > 80) break;
        for (const cell of hint.resultCells) {
          walked.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
        }
      }
    }
  }

  // Reported boards, verbatim: the position a person was looking at when a hint
  // read wrong. This is where every real defect on this branch came from.
  if (existsSync(USER_BOARD_DIR)) {
    for (const file of readdirSync(USER_BOARD_DIR).filter((name) => name.endsWith('.txt')).sort()) {
      const text = readFileSync(`${USER_BOARD_DIR}/${file}`, 'utf8');
      const state = parsePuzzleString(text);
      const solution = solvePuzzle(state.def);
      if (!solution) {
        console.warn(`reported board ${file} has no completion; skipping`);
        continue;
      }
      candidates.push({ label: `reported board ${file.replace(/\.txt$/, '')}`, state, solution });
    }
  }

  for (const puzzle of samplePuzzles) {
    const empty = parsePuzzleString(puzzle.data);
    const solution = solvePuzzle(empty.def);
    if (!solution) continue;

    // A hint walk of this board, keeping a position every third step.
    const walked = parsePuzzleString(puzzle.data);
    for (let step = 0; ; step += 1) {
      if (step % 3 === 0) {
        candidates.push({
          label: `${puzzle.name} hint walk step ${step}`,
          state: { def: walked.def, cells: walked.cells.map((line) => [...line]) },
          solution,
        });
      }
      const hint = await findNextHint(walked);
      if (!hint || step > 80) break;
      for (const cell of hint.resultCells) {
        walked.cells[cell.row][cell.col] = hint.kind === 'place-star' ? 'star' : 'cross';
      }
    }

    // Partial solutions at several densities, the shape of a hand-marked board.
    for (const marks of [6, 14, 22, 32, 40]) {
      for (const seed of [1, 2]) {
        const random = makeRandom(marks * 1000 + seed + puzzle.name.length);
        candidates.push({
          label: `${puzzle.name} marks=${marks} seed=${seed}`,
          state: sampleState(solution, marks, 0.35, random),
          solution,
        });
      }
    }
  }

  // Score every candidate: which schemas it reaches, and how many marks the
  // oracle would have to check. Cost matters because the test pays it on every
  // run; a position that reaches nothing is not worth a single mark.
  const scored: Array<
    Candidate & { reaches: Set<string>; keys: Set<string>; marks: number; marksBySchema: Map<string, number> }
  > = [];
  for (const candidate of candidates) {
    const board = puzzleStateToBoardState(candidate.state);
    const reaches = new Set<string>();
    // Coverage is counted per (schema, reason kind), not per schema: a rule that
    // is reached once carries one kind of argument, and the kind is the thing a
    // false sentence gets wrong (G15's row-band count survived a schema-level
    // corpus for exactly that reason).
    const keys = new Set<string>();
    const marksBySchema = new Map<string, number>();
    let marks = 0;
    for (const schema of schemas) {
      const apps = await schema.apply({ state: board, puzzleState: candidate.state });
      for (const app of apps) {
        reaches.add(schema.id);
        const kinds = new Set((app.claims ?? []).map((claim) => claim.reason.kind));
        if (kinds.size === 0) keys.add(`${schema.id}#narrative`);
        for (const kind of kinds) keys.add(`${schema.id}#${kind}`);
        for (const deduction of app.deductions) {
          if ('kind' in deduction) continue;
          const row = Math.floor(deduction.cell / board.size);
          const col = deduction.cell % board.size;
          if (candidate.state.cells[row][col] !== 'empty') continue;
          marks += 1;
          marksBySchema.set(schema.id, (marksBySchema.get(schema.id) ?? 0) + 1);
        }
      }
    }
    scored.push({ ...candidate, reaches, keys, marks, marksBySchema });
  }

  // Greedy cover over claim kinds, cheapest position per newly reached kind first.
  //
  // Coverage is not the whole objective. A schema checked by a single claim is a
  // schema whose geometry that one position happens to use, so the second mark
  // matters as much as the first: the test's per-schema floor is 1 today only
  // because the selection stopped at "this rule is reached at all". `checked` counts
  // checkable marks per schema across the picks so far, and a candidate that gives a
  // still-thin rule its second mark scores like a newly covered rule.
  const SECOND_MARK_FLOOR = 2;
  const chosen: typeof scored = [];
  const covered = new Set<string>();
  const checked = new Map<string, number>();
  const remaining = [...scored];
  while (chosen.length < MAX_POSITIONS) {
    let best: (typeof scored)[number] | null = null;
    let bestScore = 0;
    let bestDeficit = 0;
    for (const candidate of remaining) {
      const gain = [...candidate.keys].filter((key) => !covered.has(key)).length;
      let deficit = 0;
      for (const [schemaId, count] of candidate.marksBySchema) {
        const have = checked.get(schemaId) ?? 0;
        if (have >= SECOND_MARK_FLOOR) continue;
        if (have + count > have) deficit += 1;
      }
      if (gain === 0 && deficit === 0) continue;
      const score = (gain + 0.5 * deficit) / (1 + candidate.marks / 200);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
        bestDeficit = deficit;
      }
    }
    if (!best) break;
    chosen.push(best);
    for (const key of best.keys) covered.add(key);
    for (const [schemaId, count] of best.marksBySchema) {
      checked.set(schemaId, (checked.get(schemaId) ?? 0) + count);
    }
    remaining.splice(remaining.indexOf(best), 1);
    if (bestDeficit > 0) {
      console.log(`  second marks: +${bestDeficit} thin rule(s) at ${best.label}`);
    }
  }

  // `covered` holds (schema, reason kind) keys; a schema counts as reached when
  // any of its kinds is. Reporting schema ids against the key set listed every
  // schema as missing the first time this ran.
  const coveredSchemas = new Set([...covered].map((key) => key.split('#')[0]));
  const missing = schemas.filter((schema) => !coveredSchemas.has(schema.id));

  // Serialise in the notation `parsePuzzleString` reads.
  const entries = chosen.map((candidate) => {
    const size = candidate.state.def.size;
    const board = candidate.state.cells
      .map((line, row) =>
        line
          .map((cell, col) => {
            const region = candidate.state.def.regions[row][col];
            if (cell === 'star') return `${region}s`;
            if (cell === 'cross') return `${region}x`;
            return `${region}`;
          })
          .join(' '),
      )
      .join('\n');
    const stars: Array<[number, number]> = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        if (candidate.solution.cells[row][col] === 'star') stars.push([row, col]);
      }
    }
    return { label: candidate.label, board, solutionStars: stars };
  });

  writeFileSync(OUT, `${JSON.stringify({ entries }, null, 2)}\n`);

  console.log(`wrote ${OUT}: ${entries.length} positions, ${scored.length} candidates`);
  for (const candidate of chosen) {
    const fresh = [...candidate.reaches].filter(
      (id) => !chosen.slice(0, chosen.indexOf(candidate)).some((other) => other.reaches.has(id)),
    );
    console.log(`  ${candidate.label}: ${candidate.marks} marks, +${fresh.length} schemas`);
  }
  // The thin list is what the gate's per-schema floor reads: a rule checked once is
  // a rule whose one position happens to exercise it. `checked` counts cell marks
  // only, so the three that state area facts appear here as 0 by design and carry an
  // application floor in the test instead.
  const AREA_ONLY = new Set(['C1_band_exactCages', 'C3_internalCagePlacement', 'G35_forcedPlacement']);
  const thinRules = [...checked.entries()]
    .filter(([schemaId, count]) => count < SECOND_MARK_FLOOR && !AREA_ONLY.has(schemaId))
    .map(([schemaId, count]) => `${schemaId}=${count}`)
    .sort();
  console.log(
    thinRules.length === 0
      ? `every marking rule is checked by at least ${SECOND_MARK_FLOOR} marks`
      : `still thin: ${thinRules.join(' ')}`,
  );
  console.log(
    // `covered` counts (schema, reason kind) pairs; the interesting ratio is how
    // many rules were reached, so report both.
    `coverage ${[...covered].length} reason kinds, ${schemas.length - missing.length}/${schemas.length} schemas` +
      (missing.length > 0 ? `, never reached: ${missing.map((s) => s.id).join(', ')}` : ''),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
