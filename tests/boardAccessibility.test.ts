// @vitest-environment jsdom
// Board DOM test. `@vue/test-utils` is not a dependency of this project, so the
// component is mounted with Vue's own `createApp` into a div in jsdom instead.
// The vitest config loads `@vitejs/plugin-vue`, so the SFC import compiles.
import { describe, it, expect, afterEach } from 'vitest';
import { createApp, defineComponent, h, nextTick, reactive } from 'vue';
import type { App } from 'vue';
import StarBattleBoard from '../src/components/StarBattleBoard.vue';
import { createEmptyPuzzleState } from '../src/types/puzzle';
import type { CellState, Coords, PuzzleState } from '../src/types/puzzle';

const SIZE = 10;

interface ViolationsLike {
  rows: Set<number>;
  cols: Set<number>;
  regions: Set<number>;
  adjacentCells: Set<string>;
}

function regionsFor(logical: (row: number, col: number) => number): number[][] {
  const regions: number[][] = [];
  for (let r = 0; r < SIZE; r += 1) {
    const row: number[] = [];
    for (let c = 0; c < SIZE; c += 1) row.push(logical(r, c));
    regions.push(row);
  }
  return regions;
}

/** Ten vertical stripes, so cell (r, c) is in region `c`. */
function stripedState(): PuzzleState {
  return createEmptyPuzzleState({
    size: SIZE,
    starsPerUnit: 2,
    regions: regionsFor((_row, col) => col),
  });
}

interface MountOptions {
  state?: PuzzleState;
  mode?: 'editor' | 'play';
  showRowColNumbers?: boolean;
  resultCells?: Coords[];
  violations?: ViolationsLike;
}

const mounted: Array<{ app: App; host: HTMLElement }> = [];

function mountBoard(options: MountOptions = {}) {
  // The board is mounted through a thin wrapper so that changing `props` in a
  // test really re-renders the child, the way the store does through App.vue.
  const state = reactive(options.state ?? stripedState()) as PuzzleState;
  const props = reactive({
    mode: (options.mode ?? 'play') as 'editor' | 'play',
    showRowColNumbers: options.showRowColNumbers ?? false,
    resultCells: options.resultCells ?? ([] as Coords[]),
  });
  const violations = options.violations;
  const clicked: Coords[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  const wrapper = defineComponent({
    setup() {
      return () =>
        h(StarBattleBoard, {
          state,
          selectionMode: 'star',
          mode: props.mode,
          showRowColNumbers: props.showRowColNumbers,
          resultCells: props.resultCells,
          violations,
          onCellClick: (coords: Coords) => {
            clicked.push(coords);
          },
        });
    },
  });
  const app = createApp(wrapper);
  app.mount(host);
  mounted.push({ app, host });
  return { host, props, clicked, state, grid: () => host.querySelector('[role="grid"]') };
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (!entry) break;
    entry.app.unmount();
    entry.host.remove();
  }
});

function cells(host: HTMLElement): HTMLElement[] {
  return Array.from(host.querySelectorAll<HTMLElement>('[role="gridcell"]'));
}

function cell(host: HTMLElement, row: number, col: number): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[data-cell="${row}-${col}"]`);
  if (!found) throw new Error(`cell ${row},${col} not rendered`);
  return found;
}

function labels(host: HTMLElement): string[] {
  return cells(host).map((el) => el.getAttribute('aria-label') ?? '');
}

function keydown(el: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event;
}

describe('board ARIA structure', () => {
  it('renders one grid with ten rows of ten gridcells', () => {
    const { host } = mountBoard();
    const grids = host.querySelectorAll('[role="grid"]');
    expect(grids).toHaveLength(1);
    expect(host.querySelectorAll('[role="row"]')).toHaveLength(SIZE);
    expect(cells(host)).toHaveLength(SIZE * SIZE);
    for (const row of Array.from(host.querySelectorAll('[role="row"]'))) {
      expect(row.querySelectorAll('[role="gridcell"]')).toHaveLength(SIZE);
    }
  });

  it('declares the size on the grid and 1-based indices on rows and cells', () => {
    const { host, grid } = mountBoard();
    const g = grid();
    expect(g).not.toBeNull();
    expect(g?.getAttribute('aria-rowcount')).toBe('10');
    expect(g?.getAttribute('aria-colcount')).toBe('10');
    expect(g?.getAttribute('aria-label')).toContain('10 rows and 10 columns');
    expect(g?.getAttribute('aria-label')).toContain('2 stars per row, column and region');
    expect(g?.getAttribute('aria-describedby')).toBeTruthy();

    const rows = Array.from(host.querySelectorAll('[role="row"]'));
    expect(rows[0].getAttribute('aria-rowindex')).toBe('1');
    expect(rows[9].getAttribute('aria-rowindex')).toBe('10');
    expect(cell(host, 0, 0).getAttribute('aria-colindex')).toBe('1');
    expect(cell(host, 9, 9).getAttribute('aria-colindex')).toBe('10');
  });

  it('keeps the hidden help text and the live region in the markup', () => {
    const { host } = mountBoard();
    const grid = host.querySelector('[role="grid"]');
    const helpId = grid?.getAttribute('aria-describedby') ?? '';
    const help = host.querySelector(`[id="${helpId}"]`);
    expect(help?.textContent).toContain('arrow keys');
    expect(help?.className).toBe('visually-hidden');

    const live = host.querySelector('[aria-live]');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(live?.getAttribute('aria-atomic')).toBe('true');
    expect(live?.className).toBe('visually-hidden');
  });
});

describe('cell labels', () => {
  it('states row, column, region letter and state, 1-based', () => {
    const { host } = mountBoard();
    // Cell (2, 3) is row 3, column 4, region D in the striped board.
    expect(cell(host, 2, 3).getAttribute('aria-label')).toBe('Row 3, column 4, region D, empty');
    expect(cell(host, 0, 0).getAttribute('aria-label')).toBe('Row 1, column 1, region A, empty');
  });

  it('spells out star and cross instead of the glyph', () => {
    const state = stripedState();
    state.cells[0][1] = 'star';
    state.cells[4][5] = 'cross';
    const { host } = mountBoard({ state });
    expect(cell(host, 0, 1).getAttribute('aria-label')).toBe('Row 1, column 2, region B, star');
    expect(cell(host, 4, 5).getAttribute('aria-label')).toBe('Row 5, column 6, region F, cross');
  });

  it('marks hint cells and their supporting context', () => {
    const { host } = mountBoard({ resultCells: [{ row: 2, col: 3 }] });
    expect(cell(host, 2, 3).getAttribute('aria-label')).toBe(
      'Row 3, column 4, region D, empty, in the current hint',
    );
    expect(cell(host, 2, 4).getAttribute('aria-label')).toBe('Row 3, column 5, region E, empty');
  });

  it('names the conflicting rule in words', () => {
    const violations: ViolationsLike = {
      rows: new Set([2]),
      cols: new Set([3]),
      regions: new Set([3]),
      adjacentCells: new Set(['2,3']),
    };
    const { host } = mountBoard({ violations });
    expect(cell(host, 2, 3).getAttribute('aria-label')).toBe(
      'Row 3, column 4, region D, empty, row conflict, column conflict, region conflict, touching another star',
    );
  });
});

describe('colour independence', () => {
  it('adds the non-colour violation class and the badge hook', () => {
    const violations: ViolationsLike = {
      rows: new Set([0]),
      cols: new Set(),
      regions: new Set(),
      adjacentCells: new Set(),
    };
    const { host } = mountBoard({ violations });
    for (let col = 0; col < SIZE; col += 1) {
      expect(cell(host, 0, col).classList.contains('has-violation')).toBe(true);
    }
    expect(cell(host, 1, 0).classList.contains('has-violation')).toBe(false);
    // The visible stripes stay as they were; the badge is CSS, keyed on this class.
    expect(cell(host, 0, 0).classList.contains('violation-row')).toBe(true);
  });
});

describe('roving tabindex and keyboard', () => {
  it('keeps exactly one cell in the tab order', () => {
    const { host } = mountBoard();
    const focusable = cells(host).filter((el) => el.getAttribute('tabindex') === '0');
    expect(focusable).toHaveLength(1);
    expect(focusable[0].getAttribute('data-cell')).toBe('0-0');
    for (const el of cells(host)) {
      if (el !== focusable[0]) expect(el.getAttribute('tabindex')).toBe('-1');
    }
  });

  it('moves with the arrow keys and clamps at the edges', () => {
    const { host } = mountBoard();
    keydown(cell(host, 0, 0), 'ArrowRight');
    expect(document.activeElement).toBe(cell(host, 0, 1));
    keydown(document.activeElement as HTMLElement, 'ArrowDown');
    expect(document.activeElement).toBe(cell(host, 1, 1));
    keydown(document.activeElement as HTMLElement, 'ArrowLeft');
    expect(document.activeElement).toBe(cell(host, 1, 0));
    keydown(document.activeElement as HTMLElement, 'ArrowUp');
    expect(document.activeElement).toBe(cell(host, 0, 0));
    // Clamped, not wrapped.
    keydown(cell(host, 0, 0), 'ArrowUp');
    expect(document.activeElement).toBe(cell(host, 0, 0));
    keydown(cell(host, 0, 0), 'ArrowLeft');
    expect(document.activeElement).toBe(cell(host, 0, 0));
  });

  it('moves the tab stop with the focus', async () => {
    const { host } = mountBoard();
    keydown(cell(host, 0, 0), 'ArrowRight');
    await nextTick();
    expect(cell(host, 0, 1).getAttribute('tabindex')).toBe('0');
    expect(cell(host, 0, 0).getAttribute('tabindex')).toBe('-1');
  });

  it('jumps to the ends of the row with Home and End', () => {
    const { host } = mountBoard();
    keydown(cell(host, 3, 4), 'End');
    expect(document.activeElement).toBe(cell(host, 3, 9));
    keydown(document.activeElement as HTMLElement, 'Home');
    expect(document.activeElement).toBe(cell(host, 3, 0));
  });

  it('activates on Enter and Space exactly like a click', () => {
    const { host, clicked } = mountBoard();
    const enterEvent = keydown(cell(host, 2, 3), 'Enter');
    expect(enterEvent.defaultPrevented).toBe(true);
    const spaceEvent = keydown(cell(host, 5, 6), ' ');
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(clicked).toEqual([
      { row: 2, col: 3 },
      { row: 5, col: 6 },
    ]);
  });

  it('leaves the global letter shortcuts alone', () => {
    const { host } = mountBoard();
    for (const key of ['h', 'a', 's', 'x', 'e']) {
      const event = keydown(cell(host, 0, 0), key);
      expect(event.defaultPrevented).toBe(false);
    }
    // Arrows and Enter are consumed by the board, so they must not scroll the page.
    expect(keydown(cell(host, 0, 0), 'ArrowDown').defaultPrevented).toBe(true);
  });
});

describe('live region', () => {
  it('announces what a tap did once the new state arrives', async () => {
    const { host, state } = mountBoard();
    cell(host, 2, 3).click();
    state.cells[2][3] = 'star';
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe('Star placed at row 3, column 4');

    cell(host, 2, 3).click();
    state.cells[2][3] = 'empty';
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe('Star cleared at row 3, column 4');

    cell(host, 0, 0).click();
    state.cells[0][0] = 'cross';
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe('Cross placed at row 1, column 1');
  });

  it('announces a region paint in editor mode', async () => {
    const { host, props, state } = mountBoard({ mode: 'editor' });
    cell(host, 1, 2).click();
    state.def.regions[1][2] = 7;
    await nextTick();
    expect(props.mode).toBe('editor');
    expect(host.querySelector('[aria-live]')?.textContent).toBe('row 2, column 3 painted region H');
  });

  it('says nothing when a click changes nothing', async () => {
    const { host } = mountBoard({ mode: 'play' });
    cell(host, 0, 0).click();
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe('');
  });

  it('does not describe a later change as the tap that did nothing', async () => {
    const { host, state } = mountBoard();
    cell(host, 0, 0).click();
    await nextTick();
    // Unrelated board change a tick later: not this cell's tap.
    state.cells[5][5] = 'star';
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe('');
  });

  it('announces a new hint and its cells', async () => {
    const { host, props } = mountBoard();
    props.resultCells = [
      { row: 2, col: 3 },
      { row: 2, col: 4 },
    ];
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe(
      'New hint. 2 cells to mark: row 3, column 4; row 3, column 5',
    );

    props.resultCells = [{ row: 9, col: 9 }];
    await nextTick();
    expect(host.querySelector('[aria-live]')?.textContent).toBe(
      'New hint. 1 cell to mark: row 10, column 10',
    );
  });
});

describe('row and column labels', () => {
  it('renders header labels outside the grid and hides them from assistive tech', () => {
    const { host } = mountBoard({ showRowColNumbers: true });
    const header = host.querySelector('.board-row--header');
    expect(header).not.toBeNull();
    expect(header?.getAttribute('aria-hidden')).toBe('true');
    expect(header?.querySelectorAll('.board-label-col')).toHaveLength(SIZE);
    // The header row is not a grid row: the grid still has exactly ten.
    expect(host.querySelectorAll('[role="row"]')).toHaveLength(SIZE);

    const rowLabels = host.querySelectorAll('.board-label-row');
    expect(rowLabels).toHaveLength(SIZE);
    expect(rowLabels[0].getAttribute('aria-hidden')).toBe('true');
    // Each labelled row still carries its ten cells.
    expect(cells(host)).toHaveLength(SIZE * SIZE);
  });

  it('numbers the headers 1-based, like the hints and the cell labels', () => {
    // The headers used to print 0-based indices while every other number in the
    // app is 1-based: the grid's own aria-label says "row and column numbers start
    // at 1", the cell at (1, 6) is labelled "Row 2, column 7", and the hint panel
    // writes "R2C7". A header reading "1" above that cell contradicted all three.
    const { host } = mountBoard({ showRowColNumbers: true });
    const colLabels = Array.from(host.querySelectorAll('.board-label-col')).map((el) => el.textContent?.trim());
    const rowLabels = Array.from(host.querySelectorAll('.board-label-row')).map((el) => el.textContent?.trim());
    expect(colLabels).toEqual(Array.from({ length: SIZE }, (_, index) => String(index + 1)));
    expect(rowLabels).toEqual(Array.from({ length: SIZE }, (_, index) => String(index + 1)));
    // And the number in the header is the number in the cell label beside it.
    for (let row = 0; row < SIZE; row += 1) {
      expect(cell(host, row, 0).getAttribute('aria-label')).toContain(`Row ${row + 1},`);
    }
  });
});

describe('cell state is still rendered visually', () => {
  it('draws the star and cross glyphs, hidden from the a11y tree', () => {
    const state = stripedState();
    state.cells[0][0] = 'star';
    state.cells[0][1] = 'cross';
    const { host } = mountBoard({ state });
    const star = cell(host, 0, 0).querySelector('span');
    expect(star?.textContent).toBe('★');
    expect(star?.getAttribute('aria-hidden')).toBe('true');
    expect(cell(host, 0, 1).querySelector('span')?.textContent).toBe('×');
  });

  it('still renders the region letter in the editor', () => {
    const state: PuzzleState = stripedState();
    state.cells[0][0] = 'empty' as CellState;
    const { host } = mountBoard({ state, mode: 'editor' });
    const letter = cell(host, 0, 0).querySelector('.cell-region-number');
    expect(letter?.textContent?.trim()).toBe('A');
  });
});

describe('labels survive a re-render', () => {
  it('updates aria-label when the cell state changes', async () => {
    const { host, state } = mountBoard();
    expect(cell(host, 7, 8).getAttribute('aria-label')).toBe('Row 8, column 9, region I, empty');
    state.cells[7][8] = 'star';
    await nextTick();
    expect(cell(host, 7, 8).getAttribute('aria-label')).toBe('Row 8, column 9, region I, star');
    expect(labels(host)).toHaveLength(100);
  });
});
