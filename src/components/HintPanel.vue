<script setup lang="ts">
import { computed } from 'vue';
import type { Hint, TechniqueId } from '../types/hints';
import type { Deduction } from '../types/deductions';
import type { Coords } from '../types/puzzle';
import type { Solvability } from '../logic/solvability';
import { solvabilityMessage } from '../logic/solvability';
import { techniqueNameById } from '../logic/techniques';
import { idToLetter, cellLabel } from '../logic/helpers';
import { hintTierLabel, isCaseAnalysisHint } from './techniqueGuide';

const props = defineProps<{
  hint: Hint | null;
  deductions?: Deduction[];
  /** Board-level verdict from the bounded solvability check. */
  solvability?: Solvability;
}>();

/** The board-level note, or null when there is nothing to say. */
const solvabilityNotice = computed(() => solvabilityMessage(props.solvability ?? 'unknown'));
const boardInconsistent = computed(() => props.solvability === 'inconsistent');

const emit = defineEmits<{
  (e: 'patternClick', patternId: string): void;
}>();

function onPatternIdClick(patternId: string) {
  emit('patternClick', patternId);
}

function techniqueName(technique: TechniqueId): string {
  return techniqueNameById[technique] ?? technique;
}

/**
 * Where this hint sits in the guide (review P2-7). The tier comes from the
 * schema that produced the hint, so it cannot drift from the registry; the
 * deduction-path hints name no single schema and keep the technique label.
 */
const headerLabel = computed(() =>
  props.hint ? hintTierLabel(props.hint) ?? techniqueName(props.hint.technique) : '',
);

/** True when the move was found by trying a case and ruling it out (P2-8). */
const fromCaseAnalysis = computed(() => isCaseAnalysisHint(props.hint));

/** 2x2 blocks are indexed by block (bRow, bCol); square-counting reuses the
 * field for cell coordinates. Render whichever the technique means. */
function formatBlock(deduction: Extract<Deduction, { kind: 'block' }>): string {
  const { bRow, bCol } = deduction.block;
  if (deduction.technique === 'square-counting') {
    return `Block at ${cellLabel({ row: bRow, col: bCol })}`;
  }
  const topLeft = { row: 2 * bRow, col: 2 * bCol };
  const bottomRight = { row: 2 * bRow + 1, col: 2 * bCol + 1 };
  return `2x2 block ${cellLabel(topLeft)} to ${cellLabel(bottomRight)}`;
}

function formatAreaLabel(areaType: 'row' | 'column' | 'region', areaId: number): string {
  if (areaType === 'row') return `Row ${areaId + 1}`;
  if (areaType === 'column') return `Column ${areaId + 1}`;
  return `Region ${idToLetter(areaId)}`;
}

function formatCellList(cells: Coords[], limit = 6): string {
  if (!cells.length) return 'none';
  const clipped = cells.slice(0, limit).map(cellLabel);
  if (cells.length > limit) {
    clipped.push(`… +${cells.length - limit} more`);
  }
  return clipped.join(', ');
}

function summarizeDeduction(deduction: Deduction): string {
  switch (deduction.kind) {
    case 'cell': {
      const target = deduction.type === 'forceStar' ? 'a star' : 'empty';
      const base = `${cellLabel(deduction.cell)} must be ${target} (${techniqueName(deduction.technique)})`;
      return deduction.explanation ? `${base} – ${deduction.explanation}` : base;
    }
    case 'block': {
      const bounds =
        deduction.starsRequired !== undefined
          ? `${deduction.starsRequired} star${deduction.starsRequired === 1 ? '' : 's'}`
          : deduction.maxStars !== undefined
            ? `≤ ${deduction.maxStars} star${deduction.maxStars === 1 ? '' : 's'}`
            : deduction.minStars !== undefined
              ? `≥ ${deduction.minStars} star${deduction.minStars === 1 ? '' : 's'}`
              : 'star bound';
      const base = `${formatBlock(deduction)} ${bounds} (${techniqueName(deduction.technique)})`;
      return deduction.explanation ? `${base} – ${deduction.explanation}` : base;
    }
    case 'area': {
      const label = formatAreaLabel(deduction.areaType, deduction.areaId);
      const boundParts: string[] = [];
      if (deduction.starsRequired !== undefined) {
        boundParts.push(`needs ${deduction.starsRequired}`);
      }
      if (deduction.minStars !== undefined && deduction.starsRequired === undefined) {
        boundParts.push(`min ${deduction.minStars}`);
      }
      if (deduction.maxStars !== undefined && deduction.starsRequired === undefined) {
        boundParts.push(`max ${deduction.maxStars}`);
      }
      const bounds = boundParts.length > 0 ? ` (${boundParts.join(', ')})` : '';
      const base = `${label}${bounds} via ${techniqueName(deduction.technique)}. Candidates: ${formatCellList(deduction.candidateCells)}.`;
      return deduction.explanation ? `${base} ${deduction.explanation}` : base;
    }
    case 'exclusive-set': {
      const base = `Exclusive set (${formatCellList(deduction.cells)}) requires ${deduction.starsRequired} star${deduction.starsRequired === 1 ? '' : 's'} (${techniqueName(deduction.technique)})`;
      return deduction.explanation ? `${base} – ${deduction.explanation}` : base;
    }
    case 'area-relation': {
      const areaSummary = deduction.areas
        .map((area) => `${formatAreaLabel(area.areaType, area.areaId)}: ${formatCellList(area.candidateCells, 4)}`)
        .join(' · ');
      const base = `Area relation (${techniqueName(deduction.technique)}) totals ${deduction.totalStars} star${deduction.totalStars === 1 ? '' : 's'} across ${deduction.areas.length} area${deduction.areas.length === 1 ? '' : 's'}. ${areaSummary}`;
      return deduction.explanation ? `${base} – ${deduction.explanation}` : base;
    }
  }
}

/** What the user is being asked to do, in one imperative sentence. */
const actionLine = computed(() => {
  const hint = props.hint;
  if (!hint) return '';

  const stars: Coords[] = [];
  const crosses: Coords[] = [];
  for (const cell of hint.resultCells) {
    const type = hint.schemaCellTypes?.get(`${cell.row},${cell.col}`);
    if (type === 'cross' || (!type && hint.kind === 'place-cross')) crosses.push(cell);
    else stars.push(cell);
  }

  const parts: string[] = [];
  if (stars.length > 0) {
    parts.push(`place ${stars.length === 1 ? 'a star' : `${stars.length} stars`} at ${formatCellList(stars, 4)}`);
  }
  if (crosses.length > 0) {
    parts.push(`place ${crosses.length === 1 ? 'a cross' : `${crosses.length} crosses`} at ${formatCellList(crosses, 4)}`);
  }
  if (parts.length === 0) return '';
  const sentence = parts.join(', and ');
  return sentence.charAt(0).toUpperCase() + sentence.slice(1) + '.';
});

const PROOF_SEPARATOR = '\n\nProof:\n';

const mainExplanation = computed(() => {
  if (!props.hint) return '';
  const idx = props.hint.explanation.indexOf(PROOF_SEPARATOR);
  return idx >= 0 ? props.hint.explanation.substring(0, idx) : props.hint.explanation;
});

const proofText = computed(() => {
  if (!props.hint) return null;
  const idx = props.hint.explanation.indexOf(PROOF_SEPARATOR);
  return idx >= 0 ? props.hint.explanation.substring(idx + PROOF_SEPARATOR.length) : null;
});

/**
 * Whether the explanation carries its own line structure.
 *
 * Some explanations are prose and read better split into sentences, one per list
 * item (that is the `<ol>` below). Others state their argument as lettered
 * sub-steps — A5's capacity chains do — and splitting those on ". " throws the
 * structure away and renumbers the pieces, which is what made the sub-steps run
 * together into one paragraph. A narrative with newlines is rendered as written.
 */
const hasExplicitLines = computed(() => mainExplanation.value.includes('\n'));

// Split main explanation into sentences for step-by-step readability
const explanationSentences = computed(() => {
  const text = mainExplanation.value;
  if (!text) return [];
  // Split on ". " at sentence boundaries (next char is uppercase or digit)
  const sentences = text.split(/\.\s+(?=[A-Z0-9])/g);
  return sentences.map((s, i) =>
    i < sentences.length - 1 && !s.endsWith('.') ? s + '.' : s
  ).filter(s => s.trim().length > 0);
});

function parseTextWithPatternIds(text: string): Array<{ text: string; isPatternId: boolean }> {
  const parts: Array<{ text: string; isPatternId: boolean }> = [];
  const patternIdRegex = /\[([a-f0-9]{6})\]/g;
  let lastIndex = 0;
  let match;
  while ((match = patternIdRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: text.substring(lastIndex, match.index), isPatternId: false });
    }
    parts.push({ text: match[1], isPatternId: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.substring(lastIndex), isPatternId: false });
  }
  return parts;
}

const deductionDisplayLimit = 12;
// A deduction whose text is already the hint explanation is not repeated below.
const allDeductionSummaries = computed(() => {
  if (!props.deductions || props.deductions.length === 0) return [];
  const main = mainExplanation.value;
  return props.deductions
    .map(summarizeDeduction)
    .filter((summary) => !main || !summary.endsWith(main));
});

const deductionSummaries = computed(() =>
  allDeductionSummaries.value.slice(0, deductionDisplayLimit),
);

const hiddenDeductionCount = computed(() =>
  Math.max(0, allDeductionSummaries.value.length - deductionDisplayLimit),
);
</script>

<template>
  <div>
    <div class="card-header">
      <div>
        <div style="font-size: 0.9rem; font-weight: 600">
          Hint
        </div>
        <div v-if="hint" class="subtle-text">
          {{ headerLabel }}
        </div>
      </div>
      <div class="pill">
        Logical
      </div>
    </div>

    <div v-if="fromCaseAnalysis" class="hint-case-analysis">
      This move comes from trying a case and ruling it out, not from counting.
    </div>

    <div v-if="solvabilityNotice" class="hint-solvability"
      :class="{ 'hint-solvability--bad': boardInconsistent }">
      {{ solvabilityNotice }}
    </div>

    <div v-if="!hint">
      <div class="subtle-text">
        No hint yet. In Play mode, press “Get hint” to search for the next forced move.
      </div>
      <div v-if="deductionSummaries.length" class="hint-details">
        <div class="hint-details__title">Filtered deductions available</div>
        <p class="hint-details__subtitle">
          The solver could not form an exact hint, but these deductions remain after cleanup:
        </p>
        <ul class="hint-details__list">
          <li v-for="(summary, idx) in deductionSummaries" :key="`deduction-${idx}`">{{ summary }}</li>
        </ul>
        <div v-if="hiddenDeductionCount > 0" class="subtle-text">
          +{{ hiddenDeductionCount }} more deduction{{ hiddenDeductionCount === 1 ? '' : 's' }} not shown
        </div>
      </div>
    </div>

    <div v-else>
      <!-- What the two highlight colours mean. Only shown when something is highlighted. -->
      <div v-if="hint.highlights && (hint.highlights.cells?.length || hint.highlights.rows?.length || hint.highlights.cols?.length || hint.highlights.regions?.length)" class="hint-legend-row">
        <span class="swatch swatch--result"></span>
        <span class="swatch-label">cells to mark</span>
        <span class="swatch swatch--support"></span>
        <span class="swatch-label">cells the hint reasons about</span>
      </div>

      <!-- Highlights first so the user knows where to look before reading -->
      <div v-if="hint.highlights && (hint.highlights.rows?.length || hint.highlights.cols?.length || hint.highlights.regions?.length || hint.highlights.cells?.length)" class="hint-legend">
        <div class="hint-badge-row">
          <span v-if="hint.highlights?.rows?.length" class="hint-chip rows">
            Rows: {{ hint.highlights.rows.map((r) => r + 1).join(', ') }}
          </span>
          <span v-if="hint.highlights?.cols?.length" class="hint-chip cols">
            Columns: {{ hint.highlights.cols.map((c) => c + 1).join(', ') }}
          </span>
          <span v-if="hint.highlights?.regions?.length" class="hint-chip regions">
            Regions: {{ hint.highlights.regions.map(idToLetter).join(', ') }}
          </span>
          <span v-if="hint.highlights?.cells?.length" class="hint-chip cells">
            {{ hint.highlights.cells.length }} cell{{ hint.highlights.cells.length === 1 ? '' : 's' }} highlighted
          </span>
        </div>
      </div>

      <p v-if="actionLine" class="hint-action">{{ actionLine }}</p>

      <!-- Prose is split into sentences; a narrative that carries its own lines is
           left alone, so lettered sub-steps keep their breaks and their letters. -->
      <ol v-if="!hasExplicitLines && explanationSentences.length > 1" class="hint-steps">
        <li v-for="(sentence, idx) in explanationSentences" :key="`step-${idx}`">
          <template v-for="(part, pIdx) in parseTextWithPatternIds(sentence)" :key="pIdx">
            <span v-if="part.isPatternId"
              @click="onPatternIdClick(part.text)"
              class="hint-pattern-link"
              :title="`Click to view pattern ${part.text}`">
              [{{ part.text }}]
            </span>
            <span v-else>{{ part.text }}</span>
          </template>
        </li>
      </ol>
      <p v-else style="font-size: 0.88rem; line-height: 1.4; white-space: pre-line">
        <template v-for="(part, idx) in parseTextWithPatternIds(mainExplanation)" :key="idx">
          <span v-if="part.isPatternId"
            @click="onPatternIdClick(part.text)"
            class="hint-pattern-link"
            :title="`Click to view pattern ${part.text}`">
            [{{ part.text }}]
          </span>
          <span v-else>{{ part.text }}</span>
        </template>
      </p>

      <!-- Proof in collapsible section -->
      <details v-if="proofText" class="hint-proof">
        <summary class="hint-proof__summary">Verification</summary>
        <p class="hint-proof__body">{{ proofText }}</p>
      </details>

      <div v-if="deductionSummaries.length" class="hint-details">
        <div class="hint-details__title">Supporting deductions</div>
        <ul class="hint-details__list">
          <li v-for="(summary, idx) in deductionSummaries" :key="`support-${idx}`">{{ summary }}</li>
        </ul>
        <div v-if="hiddenDeductionCount > 0" class="subtle-text">
          +{{ hiddenDeductionCount }} more deduction{{ hiddenDeductionCount === 1 ? '' : 's' }} not shown
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hint-legend-row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0.3rem 0 0.45rem 0;
  font-size: 0.75rem;
  color: #94a3b8;
}

.swatch {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 2px;
  display: inline-block;
}

.swatch--result {
  box-shadow: inset 0 0 0 2px rgba(248, 113, 113, 1);
}

.swatch--support {
  box-shadow: inset 0 0 0 2px rgba(167, 139, 250, 1);
}

.swatch-label {
  margin-right: 0.5rem;
}

.hint-action {
  margin: 0.35rem 0 0.45rem 0;
  font-size: 0.95rem;
  font-weight: 600;
  color: #e2e8f0;
}

.hint-steps {
  margin: 0.4rem 0 0.5rem 0;
  padding-left: 1.4rem;
  font-size: 0.88rem;
  line-height: 1.5;
}

/* How this hint was found, when it was found by cases (review P2-8). */
.hint-case-analysis {
  margin: 0 0 0.5rem 0;
  font-size: 0.78rem;
  line-height: 1.35;
  color: #cbd5e1;
  border-left: 2px solid rgba(167, 139, 250, 0.7);
  padding-left: 0.5rem;
}

/* Board-level verdict: about the marks, not about the hint above it. */
.hint-solvability {
  margin: 0.1rem 0 0.5rem 0;
  padding: 0.45rem 0.6rem;
  border-radius: 0.4rem;
  font-size: 0.82rem;
  font-weight: 600;
  line-height: 1.35;
  color: #fde68a;
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(245, 158, 11, 0.4);
}

.hint-solvability--bad {
  color: #fecaca;
  background: rgba(239, 68, 68, 0.15);
  border-color: rgba(239, 68, 68, 0.45);
}

.hint-steps li {
  margin-bottom: 0.3rem;
}

.hint-steps li:last-child {
  margin-bottom: 0;
}

.hint-pattern-link {
  color: #60a5fa;
  cursor: pointer;
  text-decoration: underline;
}

.hint-proof {
  margin-top: 0.6rem;
  border: 1px solid rgba(148, 163, 184, 0.2);
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.6);
}

.hint-proof__summary {
  padding: 0.4rem 0.6rem;
  font-size: 0.78rem;
  font-weight: 600;
  color: #94a3b8;
  cursor: pointer;
  list-style: none;
  user-select: none;
}

.hint-proof__summary::before {
  content: '▶ ';
  font-size: 0.65rem;
}

details[open] .hint-proof__summary::before {
  content: '▼ ';
}

.hint-proof__body {
  padding: 0 0.6rem 0.5rem;
  font-size: 0.8rem;
  color: #94a3b8;
  line-height: 1.4;
  margin: 0;
}

.hint-details {
  margin-top: 0.75rem;
  padding: 0.75rem;
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 8px;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.9), rgba(2, 6, 23, 0.92));
}

.hint-details__title {
  font-weight: 600;
  margin-bottom: 0.25rem;
}

.hint-details__subtitle {
  margin: 0 0 0.35rem 0;
  color: #cbd5e1;
  font-size: 0.9rem;
}

.hint-details__list {
  margin: 0.25rem 0 0.25rem 1rem;
  padding-left: 0.4rem;
  line-height: 1.4;
}

.hint-details__list li + li {
  margin-top: 0.25rem;
}
</style>


