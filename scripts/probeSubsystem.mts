/**
 * Subsystem exact cover: how strong a sound cross kernel do we get from small,
 * fully enumerable board fragments? Not production code.
 *
 * ## The rule
 *
 * Pick a set of cells `S` (a subsystem: two rows, one region plus the lines it
 * touches, ...). Enumerate every assignment of stars to `S` that is consistent,
 * *within* `S` and with the cells already decided outside it, with the three
 * quotas, with 8-adjacency and hence with the 2x2 rule. A cell of `S` that
 * appears as a star in none of those assignments cannot be a star in any
 * completion:
 *
 *   - a completion restricts to one of the enumerated assignments (that is what
 *     the enumeration spans: quotas as bounds, adjacency inside `S`, no star of
 *     `S` touching a decided star outside, decided crosses free to be non-stars),
 *   - so `star in S` implies `covered by some assignment`.
 *
 * Only crosses follow. The converse (star in every assignment) is not sound: a
 * completion may put that star outside `S`, which is exactly the bit the
 * subsystem does not know.
 *
 * ## Where the bounds come from
 *
 * With `count[u]` the stars already decided in unit `u` (row, column, region)
 * plus the ones chosen in `S`, a completion requires
 *
 *   count[u] <= quota                          upper bound, pruned at placement
 *   count[u] >= quota - undecidedOutside(u)    lower bound, checked at a leaf
 *
 * The lower bound treats every undecided cell outside `S` as a possible star.
 * That is the weakest sound assumption, and it is why a subsystem that leaves a
 * unit mostly open derives nothing: it cannot prove the unit is nearly full.
 * Adjacency is the only constraint that needs no openness assumption.
 *
 * ## Cost control
 *
 * Enumeration stops as soon as every cell of `S` has appeared as a star in some
 * assignment: no cross is possible then, so the rest of the assignments are
 * irrelevant. That early exit is sound for this purpose and it is why families
 * that derive nothing are cheap; a family that does derive crosses runs to
 * exhaustion, so its reported time is the full enumeration cost.
 */
import type { PuzzleState } from '../src/types/puzzle';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import { exampleStall, forcedAt, draw, rc, checkEntailment } from './probeShared.mts';
import { buildCorpus } from '../tests/helpers/stateCorpus';
import { EXAMPLE_REGIONS } from '../tests/fixtures/exampleBoard';

/**
 * The stall the task describes, recorded verbatim from `exampleStall()`.
 *
 * Why a literal: the walk is timing-dependent. `findNextHint` runs the schema
 * layer under a budget, so a loaded machine stops at a different position than
 * an idle one. Observations on this branch, same script, sequential runs: 61,
 * 70 and 84 undecided cells with different mark sets. The 61-cell position is
 * the one five tests stall at, so the sweep is pinned to its board (`S` star,
 * `x` cross, `.` undecided) over the bundled region map. `PROBE_WALK=1` also
 * runs the live walk and prints how far it drifts.
 */
const CANONICAL_STALL = [
  '.....xSx.x',
  '.....xxx.x',
  '.......xx.',
  '....xxxxx.',
  '.......x.x',
  '....xxxx.x',
  '....xSx.xx',
  '....xxx.x.',
  '.x...xx.x.',
  '...x.xx.x.',
];

function canonicalStall(): PuzzleState {
  const state = createEmptyPuzzleState({ size: 10, starsPerUnit: 2, regions: EXAMPLE_REGIONS });
  CANONICAL_STALL.forEach((line, row) => {
    [...line].forEach((ch, col) => {
      if (ch === 'S') state.cells[row][col] = 'star';
      else if (ch === 'x') state.cells[row][col] = 'cross';
    });
  });
  return state;
}

/**
 * Assignment cap. A subsystem that hits it is incomplete and emits no marks: an
 * unseen assignment could put a star where we would otherwise cross. Truncation
 * costs marks, never soundness.
 */
const MAX_ASSIGNMENTS = 2_000_000;

interface SubsystemResult {
  /** Every assignment was enumerated (or coverage made the rest irrelevant). */
  complete: boolean;
  /** Stopped early because every branch cell already appeared as a star. */
  covered: boolean;
  /** Hit MAX_ASSIGNMENTS before finishing. */
  capped: boolean;
  assignments: number;
  /** Branch cells that appear as a star in at least one assignment. */
  canStar: Set<number>;
  ms: number;
}

const rowOf = (id: number, size: number): number => Math.floor(id / size);
const colOf = (id: number, size: number): number => id % size;

function neighbourIds(id: number, size: number): number[] {
  const row = rowOf(id, size);
  const col = colOf(id, size);
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || c < 0 || r >= size || c >= size) continue;
      out.push(r * size + c);
    }
  }
  return out;
}

/**
 * Enumerate the assignments of `cellIds` that a completion of `state` can
 * restrict to, and record which cells were never a star.
 */
export function enumerateSubsystem(
  state: PuzzleState,
  cellIds: Iterable<number>,
  stopOnCoverage = true,
): SubsystemResult {
  const started = performance.now();
  const { size, starsPerUnit, regions } = state.def;
  const cells = [...cellIds].sort((a, b) => a - b);
  const inS = new Set(cells);
  const regionOf = (id: number): number => regions[rowOf(id, size)][colOf(id, size)];

  const rowStars = new Array<number>(size).fill(0);
  const colStars = new Array<number>(size).fill(0);
  const regStars = new Map<number, number>();
  const outUndecRow = new Array<number>(size).fill(0);
  const outUndecCol = new Array<number>(size).fill(0);
  const outUndecReg = new Map<number, number>();

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const id = row * size + col;
      const value = state.cells[row][col];
      const reg = regions[row][col];
      if (!regStars.has(reg)) {
        regStars.set(reg, 0);
        outUndecReg.set(reg, 0);
      }
      if (value === 'star') {
        rowStars[row] += 1;
        colStars[col] += 1;
        regStars.set(reg, (regStars.get(reg) ?? 0) + 1);
      } else if (value === 'empty' && !inS.has(id)) {
        outUndecRow[row] += 1;
        outUndecCol[col] += 1;
        outUndecReg.set(reg, (outUndecReg.get(reg) ?? 0) + 1);
      }
    }
  }

  const branch: number[] = [];
  for (const id of cells) {
    if (state.cells[rowOf(id, size)][colOf(id, size)] === 'empty') branch.push(id);
  }
  const indexOf = new Map<number, number>();
  branch.forEach((id, index) => indexOf.set(id, index));

  const adjacent: number[][] = branch.map((id) => {
    const out: number[] = [];
    for (const nb of neighbourIds(id, size)) {
      const index = indexOf.get(nb);
      if (index !== undefined) out.push(index);
    }
    return out;
  });
  const forbidden = branch.map((id) =>
    neighbourIds(id, size).some(
      (nb) => state.cells[rowOf(nb, size)][colOf(nb, size)] === 'star',
    )
      ? 1
      : 0,
  );

  const chosen: number[] = [];
  const canStar = new Set<number>();
  let assignments = 0;
  let capped = false;
  let covered = false;
  let stopped = false;

  const regionIds = [...regStars.keys()];

  const leafOk = (): boolean => {
    for (let col = 0; col < size; col += 1) {
      if (colStars[col] + outUndecCol[col] < starsPerUnit) return false;
    }
    for (const reg of regionIds) {
      if ((regStars.get(reg) ?? 0) + (outUndecReg.get(reg) ?? 0) < starsPerUnit) return false;
    }
    return true;
  };

  const dfs = (i: number): void => {
    if (stopped) return;
    if (i > 0) {
      const prevRow = rowOf(branch[i - 1], size);
      if (i === branch.length || rowOf(branch[i], size) !== prevRow) {
        // Every branch cell of `prevRow` is decided, so the row can still reach
        // its quota only if the undecided cells outside S are enough.
        if (rowStars[prevRow] + outUndecRow[prevRow] < starsPerUnit) return;
      }
    }
    if (i === branch.length) {
      if (!leafOk()) return;
      assignments += 1;
      for (const index of chosen) canStar.add(branch[index]);
      if (assignments >= MAX_ASSIGNMENTS) {
        capped = true;
        stopped = true;
      } else if (stopOnCoverage && canStar.size === branch.length) {
        covered = true;
        stopped = true;
      }
      return;
    }

    const id = branch[i];
    const row = rowOf(id, size);
    const col = colOf(id, size);
    const reg = regionOf(id);

    // Star first: it reaches coverage sooner, and it is the branch that shows a
    // cell is not forcible.
    if (
      forbidden[i] === 0 &&
      rowStars[row] < starsPerUnit &&
      colStars[col] < starsPerUnit &&
      (regStars.get(reg) ?? 0) < starsPerUnit
    ) {
      rowStars[row] += 1;
      colStars[col] += 1;
      regStars.set(reg, (regStars.get(reg) ?? 0) + 1);
      for (const nb of adjacent[i]) forbidden[nb] += 1;
      chosen.push(i);
      dfs(i + 1);
      chosen.pop();
      for (const nb of adjacent[i]) forbidden[nb] -= 1;
      rowStars[row] -= 1;
      colStars[col] -= 1;
      regStars.set(reg, (regStars.get(reg) ?? 0) - 1);
      if (stopped) return;
    }

    dfs(i + 1);
  };

  dfs(0);

  return {
    complete: !capped,
    covered,
    capped,
    assignments,
    canStar,
    ms: performance.now() - started,
  };
}

/** Crosses derived by a family of subsystems, plus its cost. */
interface FamilyRun {
  marks: number[];
  ms: number;
  subsystems: number;
  /** Largest subsystem in the family, in cells. */
  maxCells: number;
  assignments: number;
  covered: number;
  capped: number;
}

function deriveMarks(state: PuzzleState, subsystems: number[][]): FamilyRun {
  const started = performance.now();
  const derived = new Set<number>();
  const { size } = state.def;
  let assignments = 0;
  let covered = 0;
  let capped = 0;
  let maxCells = 0;
  for (const cells of subsystems) {
    maxCells = Math.max(maxCells, cells.length);
    const result = enumerateSubsystem(state, cells);
    assignments += result.assignments;
    if (result.covered) covered += 1;
    if (result.capped) {
      capped += 1;
      continue; // an incomplete enumeration cannot prove a cross
    }
    for (const id of cells) {
      if (state.cells[rowOf(id, size)][colOf(id, size)] !== 'empty') continue;
      if (!result.canStar.has(id)) derived.add(id);
    }
  }
  return {
    marks: [...derived].sort((a, b) => a - b),
    ms: performance.now() - started,
    subsystems: subsystems.length,
    maxCells,
    assignments,
    covered,
    capped,
  };
}

type Family = { name: string; build: (state: PuzzleState) => number[][] };

const rowsFamily = (rowSpan: number): Family => ({
  name: `${rowSpan} rows`,
  build: (state) => {
    const { size } = state.def;
    const out: number[][] = [];
    for (let start = 0; start + rowSpan <= size; start += 1) {
      const cells: number[] = [];
      for (let row = start; row < start + rowSpan; row += 1) {
        for (let col = 0; col < size; col += 1) cells.push(row * size + col);
      }
      out.push(cells);
    }
    return out;
  },
});

/** Rows plus every cell of every region those rows touch. */
const rowsPlusRegionsFamily = (rowSpan: number): Family => ({
  name: `${rowSpan} rows + their regions`,
  build: (state) => {
    const { size, regions } = state.def;
    const out: number[][] = [];
    for (let start = 0; start + rowSpan <= size; start += 1) {
      const touched = new Set<number>();
      const cells = new Set<number>();
      for (let row = start; row < start + rowSpan; row += 1) {
        for (let col = 0; col < size; col += 1) {
          cells.add(row * size + col);
          touched.add(regions[row][col]);
        }
      }
      for (let row = 0; row < size; row += 1) {
        for (let col = 0; col < size; col += 1) {
          if (touched.has(regions[row][col])) cells.add(row * size + col);
        }
      }
      out.push([...cells].sort((a, b) => a - b));
    }
    return out;
  },
});

const regionOnlyFamily: Family = {
  name: 'one region',
  build: (state) => {
    const { size, regions } = state.def;
    const byRegion = new Map<number, number[]>();
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const reg = regions[row][col];
        if (!byRegion.has(reg)) byRegion.set(reg, []);
        byRegion.get(reg)!.push(row * size + col);
      }
    }
    return [...byRegion.values()];
  },
};

/** One region plus every cell of the rows it touches. */
const regionPlusRowsFamily: Family = {
  name: 'region + its rows',
  build: (state) => {
    const { size, regions } = state.def;
    const byRegion = new Map<number, { cells: Set<number>; rows: Set<number> }>();
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const reg = regions[row][col];
        if (!byRegion.has(reg)) byRegion.set(reg, { cells: new Set(), rows: new Set() });
        const entry = byRegion.get(reg)!;
        entry.cells.add(row * size + col);
        entry.rows.add(row);
      }
    }
    return [...byRegion.values()].map(({ cells, rows }) => {
      for (const row of rows) {
        for (let col = 0; col < size; col += 1) cells.add(row * size + col);
      }
      return [...cells].sort((a, b) => a - b);
    });
  },
};

/** One region plus the rows and the columns it touches. */
const regionPlusLinesFamily: Family = {
  name: 'region + its rows and cols',
  build: (state) => {
    const { size, regions } = state.def;
    const byRegion = new Map<number, { cells: Set<number>; rows: Set<number>; cols: Set<number> }>();
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const reg = regions[row][col];
        if (!byRegion.has(reg)) {
          byRegion.set(reg, { cells: new Set(), rows: new Set(), cols: new Set() });
        }
        const entry = byRegion.get(reg)!;
        entry.cells.add(row * size + col);
        entry.rows.add(row);
        entry.cols.add(col);
      }
    }
    return [...byRegion.values()].map(({ cells, rows, cols }) => {
      for (const row of rows) {
        for (let col = 0; col < size; col += 1) cells.add(row * size + col);
      }
      for (const col of cols) {
        for (let row = 0; row < size; row += 1) cells.add(row * size + col);
      }
      return [...cells].sort((a, b) => a - b);
    });
  },
};

/** The whole board: the same enumeration with no boundary left, i.e. search. */
const wholeBoardFamily: Family = {
  name: 'whole board (= search)',
  build: (state) => {
    const { size } = state.def;
    const cells: number[] = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) cells.push(row * size + col);
    }
    return [cells];
  },
};

const FAMILIES: Family[] = [
  regionOnlyFamily,
  rowsFamily(2),
  rowsFamily(3),
  rowsFamily(4),
  rowsFamily(5),
  rowsFamily(6),
  rowsPlusRegionsFamily(1),
  rowsPlusRegionsFamily(2),
  rowsPlusRegionsFamily(3),
  regionPlusRowsFamily,
  regionPlusLinesFamily,
  wholeBoardFamily,
];

/** Union of the marks of several family runs, with the summed cost. */
function mergeRuns(runs: FamilyRun[]): FamilyRun {
  const marks = new Set<number>();
  for (const run of runs) for (const id of run.marks) marks.add(id);
  return {
    marks: [...marks].sort((a, b) => a - b),
    ms: runs.reduce((sum, run) => sum + run.ms, 0),
    subsystems: runs.reduce((sum, run) => sum + run.subsystems, 0),
    maxCells: runs.reduce((max, run) => Math.max(max, run.maxCells), 0),
    assignments: runs.reduce((sum, run) => sum + run.assignments, 0),
    covered: runs.reduce((sum, run) => sum + run.covered, 0),
    capped: runs.reduce((sum, run) => sum + run.capped, 0),
  };
}

async function main() {
  if (process.env.PROBE_WALK === '1') {
    const walked = await exampleStall();
    const undecided = walked.cells.flat().filter((cell) => cell === 'empty').length;
    console.log(
      `live walk: ${undecided} undecided cells, matches the pinned 61-cell board: ${draw(walked) === draw(canonicalStall())}`,
    );
    console.log(draw(walked));
    console.log('');
  }

  const state = canonicalStall();
  const forced = forcedAt(state);
  const totalCrosses = [...forced.values()].filter((value) => value === 'cross').length;
  console.log('stall (pinned board from exampleStall):');
  console.log(draw(state));
  console.log(`undecided cells: ${state.cells.flat().filter((c) => c === 'empty').length}`);
  console.log(`forced by the counter: ${forced.size} (${totalCrosses} crosses, ${forced.size - totalCrosses} stars)`);
  console.log('');

  // `PROBE_ONLY=a,b` runs only the named families, so a size that blows up does
  // not hide the numbers of the small ones.
  const only = process.env.PROBE_ONLY?.split(',').map((name) => name.trim());
  const selected = only ? FAMILIES.filter((family) => only.includes(family.name)) : FAMILIES;
  const rows = selected.map((family) => ({ family, run: deriveMarks(state, family.build(state)) }));

  console.log('family sweep at the stall (every mark is a cross):');
  console.log(
    'family'.padEnd(28) +
      'max|S|'.padStart(7) +
      'subs'.padStart(6) +
      'assign'.padStart(10) +
      'cov'.padStart(5) +
      'marks'.padStart(7) +
      `of ${totalCrosses}`.padStart(9) +
      'ms'.padStart(9) +
      'capped'.padStart(8),
  );
  let previous = 0;
  for (const { family, run } of rows) {
    const reached = run.marks.filter((id) => forced.get(id) === 'cross').length;
    console.log(
      family.name.padEnd(28) +
        String(run.maxCells).padStart(7) +
        String(run.subsystems).padStart(6) +
        String(run.assignments).padStart(10) +
        String(run.covered).padStart(5) +
        String(run.marks.length).padStart(7) +
        String(reached).padStart(9) +
        run.ms.toFixed(1).padStart(9) +
        String(run.capped).padStart(8) +
        (reached > previous ? `  +${reached - previous}` : ''),
    );
    previous = Math.max(previous, reached);
  }

  const union = mergeRuns(rows.map((row) => row.run));
  const unionReached = union.marks.filter((id) => forced.get(id) === 'cross').length;
  console.log(
    'union of the families'.padEnd(28) +
      String(union.maxCells).padStart(7) +
      String(union.subsystems).padStart(6) +
      String(union.assignments).padStart(10) +
      String(union.covered).padStart(5) +
      String(union.marks.length).padStart(7) +
      String(unionReached).padStart(9) +
      union.ms.toFixed(1).padStart(9) +
      String(union.capped).padStart(8),
  );
  console.log('');
  console.log('union marks:', union.marks.map((id) => rc(id)).join(' '));
  console.log('');

  const wrongAtStall = union.marks.filter((id) => forced.get(id) !== 'cross');
  console.log(`stall: ${union.marks.length} marks, ${wrongAtStall.length} not forced-cross by the counter`);
  if (wrongAtStall.length > 0) console.log('  wrong:', wrongAtStall.map((id) => rc(id)).join(' '));

  // Cheapest family that derives a mark, and the smallest one by cells.
  const working = rows.filter((row) => row.run.marks.length > 0);
  if (working.length > 0) {
    const cheapest = working.reduce((a, b) => (a.run.ms <= b.run.ms ? a : b));
    const smallest = working.reduce((a, b) => (a.run.maxCells <= b.run.maxCells ? a : b));
    console.log(
      `cheapest working family: ${cheapest.family.name} (${cheapest.run.marks.length} marks, ${cheapest.run.ms.toFixed(1)} ms, |S| <= ${cheapest.run.maxCells})`,
    );
    console.log(
      `smallest working family: ${smallest.family.name} (${smallest.run.marks.length} marks, ${smallest.run.ms.toFixed(1)} ms, |S| <= ${smallest.run.maxCells})`,
    );
    console.log('');
  }

  // Soundness, stall: every union mark against the exact counter.
  console.log('soundness');
  const stallVerdicts = union.marks.map((id) => ({
    id,
    verdict: checkEntailment(state, id, 'cross', { forceExact: true }),
  }));
  const stallFalse = stallVerdicts.filter((v) => v.verdict.kind !== 'entailed');
  console.log(
    `  stall, forceExact on all ${union.marks.length} marks: ${stallFalse.length} false`,
  );
  for (const bad of stallFalse) console.log(`  FALSE ${rc(bad.id)} ${JSON.stringify(bad.verdict)}`);

  // Corpus, one pass: per-family yield and cost, then per-position soundness on
  // the union of the families.
  const corpus = buildCorpus();
  const perPosition = corpus.map((entry) => {
    const runs = selected.map((family) => deriveMarks(entry.state, family.build(entry.state)));
    return { entry, runs, union: mergeRuns(runs) };
  });

  console.log('');
  console.log(`corpus (${corpus.length} positions), marks per family:`);
  console.log(
    'family'.padEnd(28) +
      'marks'.padStart(7) +
      '/pos'.padStart(7) +
      'ms tot'.padStart(8) +
      'ms/pos'.padStart(9) +
      'capped'.padStart(8),
  );
  selected.forEach((family, index) => {
    const marks = perPosition.reduce((sum, position) => sum + position.runs[index].marks.length, 0);
    const ms = perPosition.reduce((sum, position) => sum + position.runs[index].ms, 0);
    const capped = perPosition.reduce((sum, position) => sum + position.runs[index].capped, 0);
    console.log(
      family.name.padEnd(28) +
        String(marks).padStart(7) +
        (marks / corpus.length).toFixed(1).padStart(7) +
        ms.toFixed(0).padStart(8) +
        (ms / corpus.length).toFixed(1).padStart(9) +
        String(capped).padStart(8),
    );
  });
  // Per position the union of the families is a set; across positions the mark
  // counts add up (each position is its own board).
  const corpusMarks = perPosition.reduce((sum, position) => sum + position.union.marks.length, 0);
  const corpusMs = perPosition.reduce((sum, position) => sum + position.union.ms, 0);
  const corpusCapped = perPosition.reduce((sum, position) => sum + position.union.capped, 0);
  console.log(
    'union of the families'.padEnd(28) +
      String(corpusMarks).padStart(7) +
      (corpusMarks / corpus.length).toFixed(1).padStart(7) +
      corpusMs.toFixed(0).padStart(8) +
      (corpusMs / corpus.length).toFixed(1).padStart(9) +
      String(corpusCapped).padStart(8),
  );
  console.log('');

  // Does the union of the fragments add anything over one whole-board
  // enumeration? Expected no: the whole board is a member of the union. If the
  // counts agree, the fragments are strictly dominated (they cost more).
  const sameAsWholeBoard = perPosition.every((position) => {
    const whole = position.runs[selected.indexOf(wholeBoardFamily)];
    return whole !== undefined && whole.marks.length === position.union.marks.length;
  });
  console.log(`  union equals whole-board marks on every position: ${sameAsWholeBoard}`);

  let totalFalse = 0;
  let exactChecks = 0;
  let exactFalse = 0;
  for (const position of perPosition) {
    const marks = position.union.marks;
    const verdicts = marks.map((id) => ({
      id,
      verdict: checkEntailment(position.entry.state, id, 'cross'),
    }));
    const falseMarks = verdicts.filter((v) => v.verdict.kind !== 'entailed');
    totalFalse += falseMarks.length;
    for (const bad of falseMarks) {
      console.log(`  FALSE ${position.entry.label} ${rc(bad.id)} ${JSON.stringify(bad.verdict)}`);
    }
    const step = Math.max(1, Math.ceil(marks.length / 5));
    for (const id of marks.filter((_, index) => index % step === 0)) {
      exactChecks += 1;
      const exact = checkEntailment(position.entry.state, id, 'cross', { forceExact: true });
      if (exact.kind !== 'entailed') {
        exactFalse += 1;
        console.log(`  FALSE (exact) ${position.entry.label} ${rc(id)} ${JSON.stringify(exact)}`);
      }
    }
    console.log(
      `  ${position.entry.label.padEnd(34)} union marks ${String(marks.length).padStart(3)}  ms ${position.union.ms.toFixed(0).padStart(7)}`,
    );
  }
  console.log(
    `  corpus: ${corpusMarks} union marks, ${totalFalse} not entailed; forceExact on ${exactChecks} samples, ${exactFalse} not entailed`,
  );
}

await main();
