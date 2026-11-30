// @vitest-environment jsdom
// Store test: src/store/puzzleStore.ts persists to localStorage, so this file
// opts into jsdom (the default environment is node, see vitest.config.ts).
import { describe, it, expect, beforeEach } from 'vitest';
import {
  store,
  handleCellClickEditor,
  handleCellClickPlay,
  setSelectionMode,
  setMode,
  undo,
  redo,
  canUndo,
  canRedo,
  clearRegions,
  replacePuzzleFromImport,
} from '../src/store/puzzleStore';

const SIZE = 10;

function emptyRegions(): number[][] {
  return Array.from({ length: SIZE }, () => new Array(SIZE).fill(1));
}

function emptyCells(): ('empty' | 'star' | 'cross')[][] {
  return Array.from({ length: SIZE }, () => new Array(SIZE).fill('empty'));
}

beforeEach(() => {
  replacePuzzleFromImport(emptyRegions(), emptyCells() as never);
  store.mode = 'play';
  store.selectionMode = 'star';
  store.autoMarkNeighbors = false;
});

describe('play-mode tap applies the selected tool', () => {
  it('cycle walks empty, cross, star, empty', () => {
    setSelectionMode('cycle');
    handleCellClickPlay({ row: 4, col: 4 });
    expect(store.puzzle.cells[4][4]).toBe('cross');
    handleCellClickPlay({ row: 4, col: 4 });
    expect(store.puzzle.cells[4][4]).toBe('star');
    handleCellClickPlay({ row: 4, col: 4 });
    expect(store.puzzle.cells[4][4]).toBe('empty');
  });

  it('never turns a star into a cross on one tap', () => {
    setSelectionMode('star');
    handleCellClickPlay({ row: 0, col: 0 });
    expect(store.puzzle.cells[0][0]).toBe('star');

    handleCellClickPlay({ row: 0, col: 0 });
    expect(store.puzzle.cells[0][0]).toBe('empty');
  });

  it('marks the tool value regardless of what was there', () => {
    store.puzzle.cells[1][1] = 'star';
    setSelectionMode('cross');
    handleCellClickPlay({ row: 1, col: 1 });
    expect(store.puzzle.cells[1][1]).toBe('cross');
  });

  it('clears with the erase tool', () => {
    store.puzzle.cells[2][2] = 'star';
    setSelectionMode('erase');
    handleCellClickPlay({ row: 2, col: 2 });
    expect(store.puzzle.cells[2][2]).toBe('empty');
  });

  it('switching to play picks the cycle tool, switching to editor picks region', () => {
    store.selectionMode = 'region';
    setMode('play');
    expect(store.selectionMode).toBe('cycle');

    setMode('editor');
    expect(store.selectionMode).toBe('region');
  });
});

describe('auto-crosses follow the star that caused them', () => {
  it('removing the star removes the crosses it placed', () => {
    store.autoMarkNeighbors = true;
    setSelectionMode('star');
    handleCellClickPlay({ row: 5, col: 5 });
    expect(store.puzzle.cells[5][5]).toBe('star');
    // The eight neighbours are crossed automatically.
    for (const [r, c] of [[4, 4], [4, 5], [4, 6], [5, 4], [5, 6], [6, 4], [6, 5], [6, 6]]) {
      expect(store.puzzle.cells[r][c]).toBe('cross');
    }

    handleCellClickPlay({ row: 5, col: 5 });
    expect(store.puzzle.cells[5][5]).toBe('empty');
    for (const [r, c] of [[4, 4], [4, 5], [4, 6], [5, 4], [5, 6], [6, 4], [6, 5], [6, 6]]) {
      expect(store.puzzle.cells[r][c]).toBe('empty');
    }
  });

  it('keeps a manually changed neighbour when the star goes', () => {
    store.autoMarkNeighbors = true;
    setSelectionMode('star');
    handleCellClickPlay({ row: 5, col: 5 });
    // The user turns one auto-crossed neighbour into a star.
    handleCellClickPlay({ row: 4, col: 4 });
    expect(store.puzzle.cells[4][4]).toBe('star');

    handleCellClickPlay({ row: 5, col: 5 });
    expect(store.puzzle.cells[5][5]).toBe('empty');
    expect(store.puzzle.cells[4][4]).toBe('star');
    // Untouched neighbours are cleared.
    expect(store.puzzle.cells[4][5]).toBe('empty');
  });

  it('leaves crosses alone when auto-cross is off', () => {
    store.autoMarkNeighbors = false;
    setSelectionMode('star');
    store.puzzle.cells[3][3] = 'cross';
    handleCellClickPlay({ row: 5, col: 5 });
    handleCellClickPlay({ row: 5, col: 5 });
    expect(store.puzzle.cells[3][3]).toBe('cross');
  });

  it('does not touch crosses after undo, because the record no longer matches the board', () => {
    store.autoMarkNeighbors = true;
    setSelectionMode('star');
    handleCellClickPlay({ row: 5, col: 5 });
    undo();
    store.puzzle.cells[5][5] = 'star';
    handleCellClickPlay({ row: 5, col: 5 });
    expect(store.puzzle.cells[4][4]).toBe('empty');
  });
});

describe('editor edits are undoable', () => {
  it('undoes a region change and redoes it', () => {
    store.selectedRegionId = 4;
    handleCellClickEditor({ row: 3, col: 3 });
    expect(store.puzzle.def.regions[3][3]).toBe(4);
    expect(canUndo()).toBe(true);

    undo();
    expect(store.puzzle.def.regions[3][3]).toBe(1);
    expect(canRedo()).toBe(true);

    redo();
    expect(store.puzzle.def.regions[3][3]).toBe(4);
  });

  it('does not push history when the cell already holds that region', () => {
    store.selectedRegionId = 1;
    const depth = store.history.length;
    handleCellClickEditor({ row: 0, col: 0 });
    expect(store.history.length).toBe(depth);
  });

  it('clear regions is a single undoable step', () => {
    handleCellClickEditor({ row: 0, col: 0 });
    store.selectedRegionId = 7;
    handleCellClickEditor({ row: 5, col: 5 });
    expect(store.puzzle.def.regions[5][5]).toBe(7);

    clearRegions();
    expect(store.puzzle.def.regions[5][5]).toBe(1);

    undo();
    expect(store.puzzle.def.regions[5][5]).toBe(7);
  });
});
