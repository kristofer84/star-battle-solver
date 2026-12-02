/**
 * Probe: joint placement enumeration (pairwise consistency) as a sound kernel.
 *
 *   npx tsx scripts/probeJoint.mts stall
 *   npx tsx scripts/probeJoint.mts corpus
 *
 * The rule. Fix two (or three) units at once, e.g. two rows, a row and a region,
 * or a three-row band and a region. Enumerate every assignment of the union of
 * their undecided cells such that each unit gets exactly its remaining number of
 * stars and the assignment respects the board rules globally: no two stars
 * within Chebyshev distance 1, no adjacency to an already placed star, and no
 * row, column or region above `starsPerUnit`. A cell that is a star in no such
 * assignment cannot be a star of any completion, so it is a cross.
 *
 * Why it is sound: take any completion G of the board. Its restriction to the
 * union is one of the enumerated assignments, because G satisfies every
 * constraint the enumeration enforces and each unit's exact quota. So a cell
 * that is a star in no assignment is not a star in G. No search of the rest of
 * the board is involved; the enumeration only ever looks at the two units.
 *
 * Only undecided cells are variables. Existing stars are counted into the
 * quotas and into the blocked/capacity arrays, existing crosses are simply not
 * candidates.
 *
 * A node budget per pair guards the cost; a truncated enumeration is discarded
 * rather than reported, since a partial enumeration cannot prove a cross.
 */
import type { PuzzleState } from '../src/types/puzzle';
import { exampleStall, forcedAt, draw, rc, checkEntailment } from './probeShared.mts';
import { buildCorpus } from '../tests/helpers/stateCorpus';

const NODE_BUDGET = 4_000_000;
/** The extension families are opt-in so the base numbers are the stated family. */
const WITH_EXTENSION = process.argv.includes('--ext');

interface Index {
  size: number;
  starsPerUnit: number;
  region: Int32Array;
  numRegions: number;
  /** 1 for undecided cells (the only placement candidates). */
  empty: Uint8Array;
  /** 1 for cells adjacent (Chebyshev <= 1) to an existing star. */
  blocked: Uint8Array;
  rowStars: Int32Array;
  colStars: Int32Array;
  regionStars: Int32Array;
  regionCells: number[][];
}

function buildIndex(state: PuzzleState): Index {
  const size = state.def.size;
  const starsPerUnit = state.def.starsPerUnit;
  const n = size * size;
  const region = new Int32Array(n).fill(-1);
  const empty = new Uint8Array(n);
  const blocked = new Uint8Array(n);
  const rowStars = new Int32Array(size);
  const colStars = new Int32Array(size);

  const regionId = new Map<number, number>();
  const regionCells: number[][] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const raw = state.def.regions[row][col];
      let id = regionId.get(raw);
      if (id === undefined) {
        id = regionCells.length;
        regionId.set(raw, id);
        regionCells.push([]);
      }
      const cell = row * size + col;
      region[cell] = id;
      regionCells[id].push(cell);
    }
  }
  const regionStars = new Int32Array(regionCells.length);

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const cell = row * size + col;
      const value = state.cells[row][col];
      if (value === 'empty') {
        empty[cell] = 1;
        continue;
      }
      if (value !== 'star') continue;
      rowStars[row] += 1;
      colStars[col] += 1;
      regionStars[region[cell]] += 1;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          blocked[r * size + c] = 1;
        }
      }
    }
  }

  return {
    size,
    starsPerUnit,
    region,
    numRegions: regionCells.length,
    empty,
    blocked,
    rowStars,
    colStars,
    regionStars,
    regionCells,
  };
}

interface Unit {
  name: string;
  /** Undecided cells of the unit: the only places its remaining stars can go. */
  cells: number[];
  /** How many more stars the unit needs. */
  need: number;
}

function unitFromCells(ix: Index, name: string, cells: number[]): Unit {
  return { name, cells: cells.filter((cell) => ix.empty[cell] === 1), need: 0 };
}

function rowUnit(ix: Index, row: number): Unit {
  const unit = unitFromCells(ix, `row${row + 1}`, rowIds(ix, row));
  unit.need = ix.starsPerUnit - ix.rowStars[row];
  return unit;
}

function colUnit(ix: Index, col: number): Unit {
  const cells: number[] = [];
  for (let row = 0; row < ix.size; row += 1) cells.push(row * ix.size + col);
  const unit = unitFromCells(ix, `col${col + 1}`, cells);
  unit.need = ix.starsPerUnit - ix.colStars[col];
  return unit;
}

function regionUnit(ix: Index, id: number): Unit {
  const unit = unitFromCells(ix, `reg${id}`, ix.regionCells[id]);
  unit.need = ix.starsPerUnit - ix.regionStars[id];
  return unit;
}

function rowIds(ix: Index, row: number): number[] {
  const cells: number[] = [];
  for (let col = 0; col < ix.size; col += 1) cells.push(row * ix.size + col);
  return cells;
}

/** A contiguous set of rows as one unit: its quota is the sum of the row quotas. */
function rowBandUnit(ix: Index, from: number, count: number): Unit {
  const all: number[] = [];
  let need = 0;
  for (let row = from; row < from + count; row += 1) {
    all.push(...rowIds(ix, row));
    need += ix.starsPerUnit - ix.rowStars[row];
  }
  const unit = unitFromCells(ix, `rows${from + 1}-${from + count}`, all);
  unit.need = need;
  return unit;
}

interface JointOutcome {
  placements: number;
  /** Union cells that are a star in at least one assignment. */
  live: Set<number>;
  /** Union cells that are a candidate. */
  cells: number[];
  truncated: boolean;
  nodes: number;
  infeasible: boolean;
}

/**
 * Enumerate every assignment of the union of `units`' undecided cells in which
 * each unit receives exactly its remaining stars and every board constraint
 * holds. Records which union cells are a star in at least one assignment.
 */
function enumerateJoint(
  ix: Index,
  units: Unit[],
  options: { budget?: number; stopWhenAllLive?: boolean } = {},
): JointOutcome {
  const budget = options.budget ?? NODE_BUDGET;
  const stopWhenAllLive = options.stopWhenAllLive ?? true;
  const { size, starsPerUnit } = ix;
  if (units.some((unit) => unit.need < 0)) {
    return { placements: 0, live: new Set(), cells: [], truncated: false, nodes: 0, infeasible: true };
  }
  const member = new Set<number>();
  for (const unit of units) for (const cell of unit.cells) member.add(cell);
  const cells = [...member].sort((a, b) => a - b);
  const n = cells.length;
  const index = new Map<number, number>();
  cells.forEach((cell, i) => index.set(cell, i));

  const inUnit: boolean[][] = units.map(() => new Array<boolean>(n).fill(false));
  units.forEach((unit, u) => {
    for (const cell of unit.cells) inUnit[u][index.get(cell) as number] = true;
  });

  const suffix: Int32Array[] = units.map(() => new Int32Array(n + 1));
  units.forEach((_, u) => {
    for (let i = n - 1; i >= 0; i -= 1) {
      suffix[u][i] = suffix[u][i + 1] + (inUnit[u][i] ? 1 : 0);
    }
  });

  const need = units.map((unit) => unit.need);
  if (units.some((_, u) => need[u] > suffix[u][0])) {
    return { placements: 0, live: new Set(), cells, truncated: false, nodes: 0, infeasible: true };
  }

  const rowCount = Int32Array.from(ix.rowStars);
  const colCount = Int32Array.from(ix.colStars);
  const regionCount = Int32Array.from(ix.regionStars);
  const blocked = Uint8Array.from(ix.blocked);
  const placed = new Int32Array(units.length);
  const live = new Set<number>();
  const stack: number[] = [];

  let placements = 0;
  let nodes = 0;
  let truncated = false;
  let stop = false;

  const recurse = (i: number): void => {
    if (stop) return;
    nodes += 1;
    if (nodes > budget) {
      truncated = true;
      stop = true;
      return;
    }
    for (let u = 0; u < units.length; u += 1) {
      if (placed[u] > need[u]) return;
      if (placed[u] + suffix[u][i] < need[u]) return;
    }
    if (i === n) {
      for (let u = 0; u < units.length; u += 1) if (placed[u] !== need[u]) return;
      placements += 1;
      for (const cell of stack) live.add(cell);
      if (stopWhenAllLive && live.size === n) stop = true;
      return;
    }

    const cell = cells[i];
    const row = Math.floor(cell / size);
    const col = cell % size;
    const region = ix.region[cell];

    if (blocked[cell] === 0 && rowCount[row] < starsPerUnit && colCount[col] < starsPerUnit && regionCount[region] < starsPerUnit) {
      const flipped: number[] = [];
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const neighbor = r * size + c;
          if (blocked[neighbor] === 0) {
            blocked[neighbor] = 1;
            flipped.push(neighbor);
          }
        }
      }
      rowCount[row] += 1;
      colCount[col] += 1;
      regionCount[region] += 1;
      stack.push(cell);
      for (let u = 0; u < units.length; u += 1) if (inUnit[u][i]) placed[u] += 1;
      recurse(i + 1);
      for (let u = 0; u < units.length; u += 1) if (inUnit[u][i]) placed[u] -= 1;
      stack.pop();
      rowCount[row] -= 1;
      colCount[col] -= 1;
      regionCount[region] -= 1;
      for (const neighbor of flipped) blocked[neighbor] = 0;
      if (stop) return;
    }

    recurse(i + 1);
  };

  recurse(0);

  return { placements, live, cells, truncated, nodes, infeasible: false };
}

interface Family {
  name: string;
  groups: Unit[][];
}

/**
 * Independent reference: enumerate every unit placement separately, then every
 * consistent, globally valid pair. Used only to check `enumerateJoint` is a
 * faithful and complete enumeration; it is far too slow to be the rule.
 */
function referenceJoint(ix: Index, units: Unit[]): { live: Set<number>; placements: number } {
  const { size, starsPerUnit } = ix;
  const live = new Set<number>();
  let placements = 0;

  const unitPlacements = units.map((unit) => {
    const out: Array<{ cells: number[]; row: Int32Array; col: Int32Array; region: Int32Array }> = [];
    const chosen: number[] = [];
    const rowCount = new Int32Array(size);
    const colCount = new Int32Array(size);
    const regionCount = new Int32Array(ix.numRegions);
    const pick = (start: number): void => {
      if (chosen.length === unit.need) {
        out.push({ cells: [...chosen], row: Int32Array.from(rowCount), col: Int32Array.from(colCount), region: Int32Array.from(regionCount) });
        return;
      }
      if (start >= unit.cells.length) return;
      for (let i = start; i < unit.cells.length; i += 1) {
        const cell = unit.cells[i];
        const row = Math.floor(cell / size);
        const col = cell % size;
        const region = ix.region[cell];
        if (ix.blocked[cell] || rowCount[row] >= starsPerUnit || colCount[col] >= starsPerUnit || regionCount[region] >= starsPerUnit) continue;
        let clash = false;
        for (const other of chosen) {
          if (Math.abs(Math.floor(other / size) - row) <= 1 && Math.abs((other % size) - col) <= 1) clash = true;
        }
        if (clash) continue;
        chosen.push(cell);
        rowCount[row] += 1;
        colCount[col] += 1;
        regionCount[region] += 1;
        pick(i + 1);
        regionCount[region] -= 1;
        colCount[col] -= 1;
        rowCount[row] -= 1;
        chosen.pop();
      }
    };
    pick(0);
    return out;
  });

  if (unitPlacements.some((list) => list.length === 0)) return { live, placements: 0 };

  const union = (a: { cells: number[] }, b: { cells: number[] }): number[] => {
    const set = new Set(a.cells);
    for (const cell of b.cells) set.add(cell);
    return [...set];
  };

  const pairCheck = (a: typeof unitPlacements[number][number], b: typeof a): void => {
    const shared = a.cells.filter((cell) => b.cells.includes(cell));
    const aOnly = a.cells.filter((cell) => !shared.includes(cell));
    const bOnly = b.cells.filter((cell) => !shared.includes(cell));
    // consistency on the intersection of the two units' cell sets
    const intersection = new Set(units[0].cells.filter((cell) => units[1].cells.includes(cell)));
    for (const cell of intersection) {
      if (a.cells.includes(cell) !== b.cells.includes(cell)) return;
    }
    for (const x of aOnly) for (const y of bOnly) {
      if (Math.abs(Math.floor(x / size) - Math.floor(y / size)) <= 1 && Math.abs((x % size) - (y % size)) <= 1) return;
    }
    for (let c = 0; c < size; c += 1) {
      const sharedCol = shared.filter((cell) => cell % size === c).length;
      if (ix.colStars[c] + a.col[c] + b.col[c] - sharedCol > starsPerUnit) return;
    }
    for (let r = 0; r < size; r += 1) {
      const sharedRow = shared.filter((cell) => Math.floor(cell / size) === r).length;
      if (ix.rowStars[r] + a.row[r] + b.row[r] - sharedRow > starsPerUnit) return;
    }
    for (let g = 0; g < ix.numRegions; g += 1) {
      const sharedRegion = shared.filter((cell) => ix.region[cell] === g).length;
      if (ix.regionStars[g] + a.region[g] + b.region[g] - sharedRegion > starsPerUnit) return;
    }
    placements += 1;
    for (const cell of union(a, b)) live.add(cell);
  };

  for (const a of unitPlacements[0]) for (const b of unitPlacements[1]) pairCheck(a, b);
  return { live, placements };
}

async function verifyMode(): Promise<void> {
  const state = await exampleStall();
  const ix = buildIndex(state);
  for (const family of buildFamilies(ix)) {
    let groups = 0;
    const mismatches: string[] = [];
    for (const units of family.groups) {
      const mine = enumerateJoint(ix, units, { stopWhenAllLive: false });
      const ref = referenceJoint(ix, units);
      groups += 1;
      if (mine.truncated) continue;
      const a = [...mine.live].sort((x, y) => x - y).join(',');
      const b = [...ref.live].sort((x, y) => x - y).join(',');
      if (a !== b || mine.placements !== ref.placements) {
        mismatches.push(`${units.map((u) => u.name).join('+')}: mine(${mine.placements}) ref(${ref.placements}) live ${a || '-'} vs ${b || '-'}`);
      }
    }
    console.log(`${family.name}: ${groups} groups, ${mismatches.length} mismatches${mismatches.length ? `\n  ${mismatches.slice(0, 5).join('\n  ')}` : ''}`);
  }
}

/** The families under test, cheapest first. Bands are three contiguous rows. */
function buildFamilies(ix: Index): Family[] {
  const size = ix.size;
  const rows = Array.from({ length: size }, (_, row) => rowUnit(ix, row));
  const cols = Array.from({ length: size }, (_, col) => colUnit(ix, col));
  const regions = Array.from({ length: ix.numRegions }, (_, id) => regionUnit(ix, id));

  const pairs = <T>(list: T[]): Array<[T, T]> => {
    const out: Array<[T, T]> = [];
    for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) out.push([list[i], list[j]]);
    return out;
  };

  const rowBands: Unit[] = [];
  const colBands: Unit[] = [];
  for (let from = 0; from + 3 <= size; from += 1) rowBands.push(rowBandUnit(ix, from, 3));
  for (let from = 0; from + 3 <= size; from += 1) {
    const all: number[] = [];
    let need = 0;
    for (let col = from; col < from + 3; col += 1) {
      for (let row = 0; row < size; row += 1) all.push(row * size + col);
      need += ix.starsPerUnit - ix.colStars[col];
    }
    const unit = unitFromCells(ix, `cols${from + 1}-${from + 3}`, all);
    unit.need = need;
    colBands.push(unit);
  }

  const families: Family[] = [
    { name: 'row+row', groups: pairs(rows).map(([a, b]) => [a, b]) },
    { name: 'col+col', groups: pairs(cols).map(([a, b]) => [a, b]) },
    { name: 'row+col', groups: rows.flatMap((row) => cols.map((col) => [row, col])) },
    { name: 'row+region', groups: rows.flatMap((row) => regions.map((region) => [row, region])) },
    { name: 'col+region', groups: cols.flatMap((col) => regions.map((region) => [col, region])) },
    { name: 'region+region', groups: pairs(regions).map(([a, b]) => [a, b]) },
    { name: 'band3+row', groups: rowBands.flatMap((band) => rows.map((row) => [band, row])) },
    { name: 'band3+region', groups: rowBands.flatMap((band) => regions.map((region) => [band, region])) },
    // Extension, clearly labelled: the band above is one unit with a summed quota.
    // Here its three rows are three exact units, which is strictly stronger and
    // still a joint enumeration of two composite units.
    {
      name: 'ext:3rows+region',
      groups: rows.flatMap((rowA, a) =>
        a + 2 < size
          ? regions.map((region) => [rowA, rows[a + 1], rows[a + 2], region])
          : [],
      ),
    },
    {
      name: 'ext:3cols+region',
      groups: cols.flatMap((colA, a) =>
        a + 2 < size
          ? regions.map((region) => [colA, cols[a + 1], cols[a + 2], region])
          : [],
      ),
    },
  ];
  return families;
}

interface FamilyReport {
  name: string;
  ms: number;
  placements: number;
  nodes: number;
  truncated: number;
  infeasible: number;
  newCrosses: number[];
}

interface RuleRun {
  families: FamilyReport[];
  crosses: number[];
  ms: number;
}

/** Run every family once and union the crosses it derives. */
function runRule(state: PuzzleState): RuleRun {
  const ix = buildIndex(state);
  const families = buildFamilies(ix).filter(
    (family) => WITH_EXTENSION || !family.name.startsWith('ext:'),
  );
  const crosses = new Set<number>();
  const reports: FamilyReport[] = [];
  const t0 = Date.now();

  for (const family of families) {
    const started = Date.now();
    const derived = new Set<number>();
    let placements = 0;
    let nodes = 0;
    let truncated = 0;
    let infeasible = 0;
    for (const units of family.groups) {
      const outcome = enumerateJoint(ix, units);
      if (outcome.truncated) {
        truncated += 1;
        continue;
      }
      if (outcome.infeasible) infeasible += 1;
      placements += outcome.placements;
      nodes += outcome.nodes;
      for (const cell of outcome.cells) {
        if (!outcome.live.has(cell)) derived.add(cell);
      }
    }
    const fresh: number[] = [];
    for (const cell of [...derived].sort((a, b) => a - b)) {
      if (crosses.has(cell)) continue;
      crosses.add(cell);
      fresh.push(cell);
    }
    reports.push({
      name: family.name,
      ms: Date.now() - started,
      placements,
      nodes,
      truncated,
      infeasible,
      newCrosses: fresh,
    });
  }

  return { families: reports, crosses: [...crosses].sort((a, b) => a - b), ms: Date.now() - t0 };
}

function describe(label: string, state: PuzzleState, run: RuleRun, forced?: Map<number, 'star' | 'cross'>): void {
  console.log(`\n=== ${label} (${run.ms} ms total, ${run.crosses.length} crosses) ===`);
  for (const family of run.families) {
    const fresh = family.newCrosses.map((cell) => rc(cell)).join(' ');
    console.log(
      `  ${family.name.padEnd(15)} ${String(family.ms).padStart(6)} ms  placements=${family.placements} nodes=${family.nodes}` +
        ` truncated=${family.truncated} infeasible=${family.infeasible}  new=${family.newCrosses.length}` +
        (fresh ? ` [${fresh}]` : ''),
    );
  }
  if (!forced) return;
  let hit = 0;
  const wrong: string[] = [];
  const missing: string[] = [];
  for (const cell of run.crosses) {
    if (forced.get(cell) === 'cross') hit += 1;
    else wrong.push(`${rc(cell)}=got cross, truth ${forced.get(cell) ?? 'unproved'}`);
  }
  for (const [cell, value] of forced) {
    if (value === 'cross' && !run.crosses.includes(cell)) missing.push(rc(cell));
  }
  console.log(
    `  forced crosses reached: ${hit}/${[...forced.values()].filter((v) => v === 'cross').length}` +
      ` of ${forced.size} forced cells; false marks: ${wrong.length}${wrong.length ? ` -> ${wrong.join(', ')}` : ''}`,
  );
  console.log(`  forced cells not reached (${missing.length}): ${missing.join(' ') || 'none'}`);
}

async function stallMode(): Promise<void> {
  const state = await exampleStall();
  console.log(draw(state));
  const t0 = Date.now();
  const forced = forcedAt(state);
  console.log(`forcedAt: ${forced.size} cells in ${Date.now() - t0} ms`);
  const run = runRule(state);
  describe('exampleStall', state, run, forced);
}

async function corpusMode(exactAll: boolean): Promise<void> {
  const corpus = buildCorpus();
  console.log(`\ncorpus positions: ${corpus.length}`);
  let totalMarks = 0;
  let totalWrong = 0;
  let totalSampled = 0;

  for (const entry of corpus) {
    const size = entry.state.def.size;
    let decided = 0;
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) if (entry.state.cells[row][col] !== 'empty') decided += 1;
    }
    const run = runRule(entry.state);
    const stars = new Set(entry.solutionStars.map(([row, col]) => `${row},${col}`));
    const wrong: string[] = [];
    for (const cell of run.crosses) {
      const row = Math.floor(cell / size);
      const col = cell % size;
      if (stars.has(`${row},${col}`)) wrong.push(`${rc(cell)} contradicts stored solution`);
      totalMarks += 1;
    }
    // Entailment: every mark through the oracle (RUP tier, exact fallback).
    let entailed = 0;
    const unproved: string[] = [];
    for (const cell of run.crosses) {
      const verdict = checkEntailment(entry.state, cell, 'cross');
      if (verdict.kind === 'entailed') entailed += 1;
      else unproved.push(`${rc(cell)}:${verdict.kind}`);
    }
    // Deterministic sample through the exact counter only (forceExact).
    const sample = exactAll
      ? run.crosses
      : run.crosses.filter((_, i) => i % Math.max(1, Math.ceil(run.crosses.length / 6)) === 0).slice(0, 6);
    const exactBad: string[] = [];
    for (const cell of sample) {
      const verdict = checkEntailment(entry.state, cell, 'cross', { forceExact: true, timeoutMs: 10000 });
      totalSampled += 1;
      if (verdict.kind !== 'entailed') exactBad.push(`${rc(cell)}:${verdict.kind}`);
    }
    totalWrong += wrong.length + unproved.length + exactBad.length;
    console.log(
      `\n${entry.label}  decided=${decided}  marks=${run.crosses.length}  ${run.ms} ms  ` +
        `entailed=${entailed}/${run.crosses.length}  exactSample=${sample.length}${exactBad.length ? ` FAIL ${exactBad.join(', ')}` : ' ok'}` +
        (wrong.length ? `  STORED-SOLUTION CONFLICT ${wrong.join(', ')}` : '') +
        (unproved.length ? `  UNPROVED ${unproved.join(', ')}` : '') +
        (run.families.some((f) => f.truncated) ? `  truncatedPairs=${run.families.reduce((a, f) => a + f.truncated, 0)}` : ''),
    );
  }
  console.log(`\ncorpus totals: ${totalMarks} marks, ${totalWrong} failures, ${totalSampled} exact checks`);
}

async function costMode(): Promise<void> {
  const corpus = buildCorpus();
  const emptiest = corpus
    .map((entry) => {
      let decided = 0;
      for (const line of entry.state.cells) for (const cell of line) if (cell !== 'empty') decided += 1;
      return { entry, decided };
    })
    .sort((a, b) => a.decided - b.decided)[0];
  const stall = await exampleStall();
  const repeat = 3;
  for (const run of [0, 1, 2]) {
    const t0 = performance.now();
    const stallRun = runRule(stall);
    const stallMs = performance.now() - t0;
    const t1 = performance.now();
    const corpusRun = runRule(emptiest.entry.state);
    const corpusMs = performance.now() - t1;
    const productive = stallRun.families.filter((f) => f.newCrosses.length > 0);
    console.log(
      `repeat ${run + 1}/${repeat}  extension=${WITH_EXTENSION}\n` +
        `  stall            ${stallMs.toFixed(1)} ms  ${stallRun.crosses.length} crosses` +
        (productive.length ? ` (from ${productive.map((f) => f.name).join(',')})` : '') +
        `  families: ${stallRun.families.map((f) => `${f.name}=${f.ms}`).join(' ')}\n` +
        `  emptiest corpus  ${corpusMs.toFixed(1)} ms  ${emptiest.entry.label} decided=${emptiest.decided} marks=${corpusRun.crosses.length}` +
        `  families: ${corpusRun.families.map((f) => `${f.name}=${f.ms}`).join(' ')}`,
    );
  }
}

const mode = process.argv[2] ?? 'stall';
if (mode === 'corpus') await corpusMode(false);
else if (mode === 'corpus-exact') await corpusMode(true);
else if (mode === 'cost') await costMode();
else if (mode === 'verify') await verifyMode();
else await stallMode();
