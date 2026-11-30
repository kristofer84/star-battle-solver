<script setup lang="ts">
import { RegionTheme, store } from '../store/puzzleStore';

type Mode = 'editor' | 'play';
type SelectionMode = 'region' | 'star' | 'cross' | 'erase' | 'cycle';

type ThemeOption = {
  value: string;
  label: string;
};

const markTools = [
  { value: 'cycle' as const, label: 'Cycle', icon: 'autorenew' },
  { value: 'star' as const, label: 'Star', icon: 'star' },
  { value: 'cross' as const, label: 'Cross', icon: 'close' },
  // `eraser` is not in every Material Symbols build; `delete` is.
  { value: 'erase' as const, label: 'Erase', icon: 'delete' },
];

const props = defineProps<{
  mode: Mode;
  selectionMode: SelectionMode;
  showRowColNumbers: boolean;
  showAreaLabels: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  regionTheme: string;
  themeOptions: ThemeOption[];
  autoMarkNeighbors: boolean;
  regionsUsed: number;
  canEnterPlay: boolean;
  scrollToHint: boolean;
}>();

const emit = defineEmits<{
  (e: 'changeMode', mode: Mode): void;
  (e: 'changeSelection', mode: SelectionMode): void;
  (e: 'requestHint'): void;
  (e: 'applyHint'): void;
  (e: 'trySolve'): void;
  (e: 'stopSolve'): void;
  (e: 'clear'): void;
  (e: 'clearRegions'): void;
  (e: 'toggleRowColNumbers'): void;
  (e: 'toggleAreaLabels'): void;
  (e: 'undo'): void;
  (e: 'redo'): void;
  (e: 'changeTheme', theme: RegionTheme): void;
  (e: 'toggleAutoMarkNeighbors'): void;
  (e: 'toggleScrollToHint'): void;
}>();
</script>

<template>
  <div class="mode-toolbar">
    <div class="toolbar-row toolbar-row--mode">
      <div class="mode-toggle" role="group" aria-label="Switch between editor and play mode">
        <button
          type="button"
          class="mode-toggle__option"
          :class="{ active: props.mode === 'editor' }"
          :aria-pressed="props.mode === 'editor'"
          @click="emit('changeMode', 'editor')"
        >
          <span class="material-symbols-outlined btn__icon" aria-hidden="true">edit</span>
          <span>Editor</span>
        </button>
        <button
          type="button"
          class="mode-toggle__option"
          :class="{ active: props.mode === 'play' }"
          :aria-pressed="props.mode === 'play'"
          :disabled="props.mode === 'editor' && !props.canEnterPlay"
          :title="props.canEnterPlay ? 'Play this puzzle' : `Assign regions first: ${props.regionsUsed} of 10 used`"
          @click="emit('changeMode', 'play')"
        >
          <span class="material-symbols-outlined btn__icon" aria-hidden="true">sports_esports</span>
          <span>Play</span>
        </button>
      </div>
    </div>

    <div v-if="props.mode === 'play'" class="toolbar-row toolbar-row--tools" role="group" aria-label="Mark tool">
      <button
        v-for="tool in markTools"
        :key="tool.value"
        type="button"
        class="btn secondary"
        :class="{ active: props.selectionMode === tool.value }"
        :aria-pressed="props.selectionMode === tool.value"
        @click="emit('changeSelection', tool.value)"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">{{ tool.icon }}</span>
        <span class="btn__label">{{ tool.label }}</span>
      </button>
    </div>

    <div class="toolbar-row toolbar-row--history">
      <button
        type="button"
        class="btn secondary"
        :disabled="!props.canUndo"
        :title="props.mode === 'editor' ? 'Undo region change' : 'Undo mark'"
        @click="emit('undo')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">undo</span>
        <span class="btn__label">Undo</span>
      </button>
      <button
        type="button"
        class="btn secondary"
        :disabled="!props.canRedo"
        :title="props.mode === 'editor' ? 'Redo region change' : 'Redo mark'"
        @click="emit('redo')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">redo</span>
        <span class="btn__label">Redo</span>
      </button>
      <button
        type="button"
        class="btn secondary"
        :class="{ active: props.scrollToHint }"
        :aria-pressed="props.scrollToHint"
        title="Scroll the hint into view when it arrives"
        @click="emit('toggleScrollToHint')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">vertical_align_bottom</span>
        <span class="btn__label">Scroll to hint</span>
      </button>
      <button
        v-if="props.mode === 'editor'"
        type="button"
        class="btn secondary"
        title="Set every cell back to region 1"
        @click="emit('clearRegions')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">grid_off</span>
        <span class="btn__label">Clear regions</span>
      </button>
    </div>

    <details class="toolbar-more">
      <summary class="toolbar-more__summary">Board options</summary>
      <div class="toolbar-row toolbar-row--display">
        <button
          type="button"
          class="btn secondary"
          :class="{ active: props.showRowColNumbers }"
          :aria-pressed="props.showRowColNumbers"
          @click="emit('toggleRowColNumbers')"
        >
          <span class="material-symbols-outlined btn__icon" aria-hidden="true">grid_on</span>
          <span class="btn__label">Grid no</span>
        </button>
        <button
          type="button"
          class="btn secondary"
          :class="{ active: props.showAreaLabels }"
          :aria-pressed="props.showAreaLabels"
          :disabled="props.mode !== 'play'"
          @click="emit('toggleAreaLabels')"
        >
          <span class="material-symbols-outlined btn__icon" aria-hidden="true">label</span>
          <span class="btn__label">Area labels</span>
        </button>
        <label class="theme-select-control">
          <span class="material-symbols-outlined theme-select-control__icon" aria-hidden="true">palette</span>
          <select
            class="theme-select-control__select"
            :value="props.regionTheme"
            aria-label="Select region theme"
            @change="emit('changeTheme', ($event.target as HTMLSelectElement).value as RegionTheme)"
          >
            <option v-for="option in props.themeOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>
    
      <div v-if="props.mode === 'editor'" class="subtle-text">
        Click cells to assign them to the selected region. All 100 cells should belong to regions 1–10.
      </div>

      <div v-if="props.mode === 'play'" class="toolbar-row toolbar-row--actions">
        <button
          type="button"
          class="btn secondary"
          @click="emit('clear')"
        >
          <span class="material-symbols-outlined btn__icon" aria-hidden="true">backspace</span>
          <span class="btn__label">Clear board</span>
        </button>
        <button
          type="button"
          class="btn secondary toggle-button"
          :class="{ active: props.autoMarkNeighbors }"
          :aria-pressed="props.autoMarkNeighbors"
          :title="props.autoMarkNeighbors ? 'Auto-cross neighbors on (click to disable)' : 'Auto-cross neighbors off (click to enable)'"
          @click="emit('toggleAutoMarkNeighbors')"
        >
          <span class="material-symbols-outlined btn__icon" aria-hidden="true">border_clear</span>
          <span class="btn__label">Auto-cross</span>
        </button>
      </div>


    </details>

    <div v-if="props.mode === 'play'" class="toolbar-row toolbar-row--solver">
      <button
        type="button"
        class="btn"
        @click="emit('requestHint')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">tips_and_updates</span>
        <span class="btn__label">Get hint</span>
      </button>
      <button
        type="button"
        class="btn secondary"
        :disabled="!store.currentHint"
        @click="emit('applyHint')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">play_arrow</span>
        <span class="btn__label">Apply</span>
      </button>
      <button
        type="button"
        class="btn"
        @click="emit('trySolve')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">auto_awesome</span>
        <span class="btn__label">Try solve</span>
      </button>
      <button
        v-if="store.isThinking || store.isAutoSolving"
        type="button"
        class="btn secondary"
        @click="emit('stopSolve')"
      >
        <span class="material-symbols-outlined btn__icon" aria-hidden="true">stop</span>
        <span class="btn__label">Stop</span>
      </button>
    </div>
  </div>
</template>


