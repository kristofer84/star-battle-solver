<script lang="ts">
// Module scope: one id per mounted board, so the hidden help text and the live
// region never collide if two boards are ever on screen at once.
let boardInstanceCount = 0;
</script>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { PuzzleState, Coords } from '../types/puzzle';
import type { HintHighlight } from '../types/hints';
import type { RuleViolations } from '../logic/validation';
import { idToLetter } from '../logic/helpers';

const props = defineProps<{
  state: PuzzleState;
  selectionMode: 'region' | 'star' | 'cross' | 'erase' | 'cycle';
  selectedRegionId?: number;
  hintHighlight?: HintHighlight | null;
  resultCells?: Coords[];
  showRowColNumbers?: boolean;
  showAreaLabels?: boolean;
  mode?: 'editor' | 'play';
  violations?: RuleViolations;
}>();

const emit = defineEmits<{
  (e: 'cellClick', coords: Coords): void;
}>();

const instanceId = `star-battle-board-${++boardInstanceCount}`;
const helpId = `${instanceId}-help`;

const gridRef = ref<HTMLElement | null>(null);
const liveMessage = ref('');
const focusedCell = ref<Coords>({ row: 0, col: 0 });

const hasLabels = computed(() => props.showRowColNumbers === true);

const gridLabel = computed(
  () =>
    `Star Battle board, ${props.state.def.size} rows and ${props.state.def.size} columns, ` +
    `${props.state.def.starsPerUnit} stars per row, column and region. ` +
    'Row and column numbers start at 1.',
);

const gridHelp =
  'Use the arrow keys to move between cells, Home and End to jump to the start or end of a row, ' +
  'and Enter or Space to mark the focused cell. Shortcuts: h for a hint, a to apply it, ' +
  's for the star tool, x for the cross tool, e to erase, Control plus Z to undo.';

/** Announce to the polite live region. Repeating the same sentence would be
 * swallowed by screen readers, so the region is emptied first in that case. */
function announce(message: string) {
  if (liveMessage.value === message) {
    liveMessage.value = '';
    void nextTick(() => {
      liveMessage.value = message;
    });
    return;
  }
  liveMessage.value = message;
}

function cellRegionId(row: number, col: number): number {
  return props.state.def.regions[row][col];
}

function cellState(row: number, col: number): 'star' | 'cross' | 'empty' {
  return props.state.cells[row][col];
}

function isResultCell(row: number, col: number): boolean {
  return props.resultCells?.some((c) => c.row === row && c.col === col) ?? false;
}

function isSupportingHighlightedCell(row: number, col: number): boolean {
  const h = props.hintHighlight;
  return h?.cells?.some((c) => c.row === row && c.col === col) ?? false;
}

function isHighlightedCell(row: number, col: number): boolean {
  // Highlight result cells and supporting deduction cells.
  return isResultCell(row, col) || isSupportingHighlightedCell(row, col);
}

function getHighlightType(row: number, col: number): 'cells' | 'support' | null {
  // Result cells take precedence over supporting cells.
  if (isResultCell(row, col)) return 'cells';
  if (isSupportingHighlightedCell(row, col)) return 'support';
  return null;
}

function isHighlightedRow(row: number): boolean {
  const h = props.hintHighlight;
  return h?.rows?.includes(row) ?? false;
}

function isHighlightedCol(col: number): boolean {
  const h = props.hintHighlight;
  return h?.cols?.includes(col) ?? false;
}

function isHighlightedRegion(row: number, col: number): boolean {
  const h = props.hintHighlight;
  if (!h) return false;
  const regionId = cellRegionId(row, col);
  return h.regions?.includes(regionId) ?? false;
}

function getRegionBorderClasses(row: number, col: number): string[] {
  const classes: string[] = [];
  const currentRegion = cellRegionId(row, col);
  const size = props.state.def.size;

  // Check top
  if (row === 0 || cellRegionId(row - 1, col) !== currentRegion) {
    classes.push('region-border-top');
  }
  // Check right
  if (col === size - 1 || cellRegionId(row, col + 1) !== currentRegion) {
    classes.push('region-border-right');
  }
  // Check bottom
  if (row === size - 1 || cellRegionId(row + 1, col) !== currentRegion) {
    classes.push('region-border-bottom');
  }
  // Check left
  if (col === 0 || cellRegionId(row, col - 1) !== currentRegion) {
    classes.push('region-border-left');
  }

  return classes;
}


function hasRowViolation(row: number): boolean {
  return props.violations?.rows.has(row) ?? false;
}

function hasColViolation(col: number): boolean {
  return props.violations?.cols.has(col) ?? false;
}

function hasRegionViolation(row: number, col: number): boolean {
  const regionId = cellRegionId(row, col);
  return props.violations?.regions.has(regionId) ?? false;
}

function hasAdjacentViolation(row: number, col: number): boolean {
  return props.violations?.adjacentCells.has(`${row},${col}`) ?? false;
}

function hasAnyViolation(row: number, col: number): boolean {
  return (
    hasRowViolation(row) ||
    hasColViolation(col) ||
    hasRegionViolation(row, col) ||
    hasAdjacentViolation(row, col)
  );
}

function getViolationClasses(row: number, col: number): string[] {
  const classes: string[] = [];
  if (hasRowViolation(row)) {
    classes.push('violation-row');
  }
  if (hasColViolation(col)) {
    classes.push('violation-col');
  }
  if (hasRegionViolation(row, col)) {
    classes.push('violation-region');
  }
  if (hasAdjacentViolation(row, col)) {
    classes.push('violation-adjacent');
  }
  return classes;
}

function getCellClasses(row: number, col: number): string[] {
  const classes: string[] = [
    `board-cell-region-${cellRegionId(row, col)}`,
  ];

  // Precedence order: Violations > Highlights > Region borders
  // Always add all classes - CSS will handle precedence through specificity and order
  // But we can optimize by not adding region border classes when they'll be completely overridden

  const regionBorders = getRegionBorderClasses(row, col);
  const violations = getViolationClasses(row, col);
  const hasRowHighlight = isHighlightedRow(row);
  const hasColHighlight = isHighlightedCol(col);
  const hasRegionHighlight = isHighlightedRegion(row, col);

  // Add region borders - CSS needs these for combined selectors even if overridden
  // The CSS order and specificity will ensure correct precedence
  classes.push(...regionBorders);

  // Add violation classes (highest precedence - added first so CSS can override later)
  classes.push(...violations);

  // Add highlight classes (medium precedence)
  if (isHighlightedCell(row, col)) {
    classes.push('highlight-cell');
    const highlightType = getHighlightType(row, col);
    if (highlightType) {
      classes.push(`highlight-${highlightType}`);
    }
  }

  if (hasRowHighlight) {
    classes.push('highlight-row');
  }

  if (hasColHighlight) {
    classes.push('highlight-col');
  }

  if (hasRegionHighlight) {
    classes.push('highlight-region-border');
  }

  // Cell state
  const state = cellState(row, col);
  if (state === 'star') {
    classes.push('star');
  } else if (state === 'cross') {
    classes.push('cross');
  }

  // Non-colour violation marker (style.css draws '!' in the corner).
  if (hasAnyViolation(row, col)) {
    classes.push('has-violation');
  }

  return classes;
}

/** Cell label, 1-based to match the hint panel's "Row 3" wording. */
function cellAriaLabel(row: number, col: number): string {
  const parts = [
    `Row ${row + 1}`,
    `column ${col + 1}`,
    `region ${idToLetter(cellRegionId(row, col))}`,
    cellState(row, col),
  ];
  if (isResultCell(row, col)) {
    parts.push('in the current hint');
  } else if (isSupportingHighlightedCell(row, col)) {
    parts.push('context for the current hint');
  }
  if (hasRowViolation(row)) parts.push('row conflict');
  if (hasColViolation(col)) parts.push('column conflict');
  if (hasRegionViolation(row, col)) parts.push('region conflict');
  if (hasAdjacentViolation(row, col)) parts.push('touching another star');
  return parts.join(', ');
}

function cellTabIndex(row: number, col: number): number {
  return focusedCell.value.row === row && focusedCell.value.col === col ? 0 : -1;
}

// --- activation ------------------------------------------------------------

interface PendingAction {
  row: number;
  col: number;
  previousState: 'star' | 'cross' | 'empty';
  previousRegion: number;
}

/** What was tapped, until the resulting state arrives through props. */
let pendingAction: PendingAction | null = null;

function activateCell(row: number, col: number) {
  focusedCell.value = { row, col };
  const action: PendingAction = {
    row,
    col,
    previousState: cellState(row, col),
    previousRegion: cellRegionId(row, col),
  };
  pendingAction = action;
  emit('cellClick', { row, col });
  // A tap that changes nothing leaves nothing to announce. Do not let the
  // pending action outlive the flush it was made for, or a later unrelated
  // change (a hint, an undo) would be described as this tap.
  void nextTick(() => {
    if (pendingAction === action) pendingAction = null;
  });
}

// --- keyboard --------------------------------------------------------------

function focusCell(row: number, col: number) {
  const size = props.state.def.size;
  const nextRow = Math.min(Math.max(row, 0), size - 1);
  const nextCol = Math.min(Math.max(col, 0), size - 1);
  focusedCell.value = { row: nextRow, col: nextCol };
  const el = gridRef.value?.querySelector<HTMLElement>(`[data-cell="${nextRow}-${nextCol}"]`);
  el?.focus();
}

function onCellKeydown(event: KeyboardEvent, row: number, col: number) {
  const size = props.state.def.size;
  switch (event.key) {
    case 'ArrowUp':
      event.preventDefault();
      focusCell(row - 1, col);
      return;
    case 'ArrowDown':
      event.preventDefault();
      focusCell(row + 1, col);
      return;
    case 'ArrowLeft':
      event.preventDefault();
      focusCell(row, col - 1);
      return;
    case 'ArrowRight':
      event.preventDefault();
      focusCell(row, col + 1);
      return;
    case 'Home':
      event.preventDefault();
      focusCell(row, 0);
      return;
    case 'End':
      event.preventDefault();
      focusCell(row, size - 1);
      return;
    case 'Enter':
    case ' ':
    case 'Spacebar':
      event.preventDefault();
      activateCell(row, col);
      return;
    default:
      // Everything else falls through to the window-level shortcuts in App.vue
      // (h/a/s/x/e, ctrl+z): they are registered on window, and this handler
      // neither stops propagation nor prevents the default for those keys.
      return;
  }
}

// --- live region -----------------------------------------------------------

function describeCell(row: number, col: number): string {
  return `row ${row + 1}, column ${col + 1}`;
}

watch(
  () => [props.state.cells, props.state.def.regions],
  () => {
    const pending = pendingAction;
    if (!pending) return;
    pendingAction = null;

    const { row, col } = pending;
    if (props.mode === 'editor') {
      const regionAfter = cellRegionId(row, col);
      if (regionAfter === pending.previousRegion) return;
      announce(`${describeCell(row, col)} painted region ${idToLetter(regionAfter)}`);
      return;
    }

    const after = cellState(row, col);
    if (after === pending.previousState) return;
    if (after === 'star') announce(`Star placed at ${describeCell(row, col)}`);
    else if (after === 'cross') announce(`Cross placed at ${describeCell(row, col)}`);
    else if (pending.previousState === 'star') announce(`Star cleared at ${describeCell(row, col)}`);
    else announce(`Cross cleared at ${describeCell(row, col)}`);
  },
  { deep: true },
);

function formatHintCells(cells: Coords[]): string {
  const shown = cells.slice(0, 4).map((c) => describeCell(c.row, c.col));
  const rest = cells.length - shown.length;
  if (rest > 0) return `${shown.join('; ')}; and ${rest} more`;
  return shown.join('; ');
}

let lastAnnouncedHint = '';

watch(
  () => props.resultCells,
  (cells) => {
    const list = cells ?? [];
    if (list.length === 0) {
      // The hint was consumed or cleared: the same hint again is new news.
      lastAnnouncedHint = '';
      return;
    }
    const key = list.map((c) => `${c.row},${c.col}`).join(';');
    if (key === lastAnnouncedHint) return;
    lastAnnouncedHint = key;
    const noun = list.length === 1 ? 'cell' : 'cells';
    announce(`New hint. ${list.length} ${noun} to mark: ${formatHintCells(list)}`);
  },
);
</script>

<template>
  <div class="board-wrapper">
    <div :class="hasLabels ? 'board-with-labels' : 'board-grid'">
      <!-- Column headers. 1-based, like every other cell label in the app: hints
           say "R2C7", the cell's aria-label says "Row 2, column 7", and the grid
           caption says row and column numbers start at 1 — so a header printing
           0-based indices put the board at odds with all three. They stay out of
           the accessibility tree because the cell labels already carry the
           numbers; a second announcement would only duplicate them. -->
      <div v-if="hasLabels" class="board-row board-row--header" aria-hidden="true">
        <div class="board-label board-label-corner"></div>
        <div
          v-for="col in state.def.size"
          :key="`col-${col}`"
          class="board-label board-label-col"
          :class="{ 'highlight-col-outline': isHighlightedCol(col - 1) }"
        >
          {{ col }}
        </div>
      </div>

      <div
        ref="gridRef"
        class="board-grid-surface"
        role="grid"
        :aria-label="gridLabel"
        :aria-describedby="helpId"
        :aria-rowcount="state.def.size"
        :aria-colcount="state.def.size"
      >
        <div
          v-for="row in state.def.size"
          :key="`row-${row}`"
          class="board-row"
          :class="{ 'board-row--labelled': hasLabels }"
          role="row"
          :aria-rowindex="row"
        >
          <div
            v-if="hasLabels"
            class="board-label board-label-row"
            :class="{ 'highlight-row-outline': isHighlightedRow(row - 1) }"
            aria-hidden="true"
          >
            {{ row }}
          </div>
          <div
            v-for="col in state.def.size"
            :key="`cell-${row}-${col}`"
            class="board-cell"
            :class="getCellClasses(row - 1, col - 1)"
            role="gridcell"
            :aria-colindex="col"
            :aria-label="cellAriaLabel(row - 1, col - 1)"
            :tabindex="cellTabIndex(row - 1, col - 1)"
            :data-cell="`${row - 1}-${col - 1}`"
            @click="activateCell(row - 1, col - 1)"
            @keydown="onCellKeydown($event, row - 1, col - 1)"
          >
            <span v-if="state.cells[row - 1][col - 1] === 'star'" aria-hidden="true">★</span>
            <span v-else-if="state.cells[row - 1][col - 1] === 'cross'" aria-hidden="true">×</span>
            <span
              v-else-if="props.mode === 'editor' || (props.mode === 'play' && props.showAreaLabels)"
              aria-hidden="true"
              :class="['cell-region-number', { 'cell-region-number-faded': props.mode === 'play' }]"
            >
              {{ idToLetter(cellRegionId(row - 1, col - 1)) }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <p :id="helpId" class="visually-hidden">{{ gridHelp }}</p>
    <div class="visually-hidden" aria-live="polite" aria-atomic="true">{{ liveMessage }}</div>
  </div>
</template>
