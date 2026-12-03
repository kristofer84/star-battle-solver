// @vitest-environment jsdom
// The hint panel's rendering of a multi-line explanation. Mounted with Vue's own
// `createApp`, like tests/boardAccessibility.test.ts, because `@vue/test-utils` is
// not a dependency.
import { describe, it, expect, afterEach } from 'vitest';
import { createApp, defineComponent, h, nextTick, reactive } from 'vue';
import type { App } from 'vue';
import HintPanel from '../src/components/HintPanel.vue';
import type { Hint } from '../src/types/hints';

const mounted: Array<{ app: App; host: HTMLElement }> = [];

function mountPanel(hint: Hint) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const Root = defineComponent({
    setup() {
      const state = reactive({ hint });
      return () => h(HintPanel, { hint: state.hint, deductions: [] });
    },
  });
  const app = createApp(Root);
  app.mount(host);
  mounted.push({ app, host });
  return host;
}

afterEach(() => {
  while (mounted.length > 0) {
    const { app, host } = mounted.pop()!;
    app.unmount();
    host.remove();
  }
});

function hintWith(explanation: string): Hint {
  return {
    id: 'hint-1',
    kind: 'place-cross',
    technique: 'schema-based',
    resultCells: [{ row: 1, col: 6 }],
    explanation,
  };
}

describe('the hint panel keeps an explanation that has its own lines', () => {
  it('renders lettered sub-steps on their own lines instead of sentence list items', async () => {
    // A5 states its argument as sub-steps. The panel used to split every narrative
    // on ". " and render the pieces as an ordered list, which dropped the line
    // breaks and renumbered the steps — so the sub-steps ran together into one
    // paragraph.
    const explanation = [
      '1. Rows 1\u20132 need 4 stars: regions A and B hold 4 stars between them, so at least 3 of the band\u2019s 4 must be inside it.',
      '',
      '2. Assume none of R3C7 and R3C8 is a star.',
      '',
      'a) Rows 9\u201310 need 4 stars and regions H and I must place all but 1 there, so region J can place at most 1 inside rows 9\u201310.',
      '',
      'b) Rows 1\u20137 need 12 stars and regions A, B, D, E and F must place all of them there.',
      '',
      '3. That leaves region I with 1 cell (R10C5) that can hold only 1 star, for the 2 stars it needs \u2014 impossible.',
    ].join('\n');

    const host = mountPanel(hintWith(explanation));
    await nextTick();

    // No sentence-splitting list: the explanation is rendered as written.
    expect(host.querySelector('.hint-steps')).toBeNull();
    const body = Array.from(host.querySelectorAll('p')).map((element) => element.textContent ?? '').join('\n');
    // The engine's own numbering survives: steps 1-3, and the sub-steps a) b).
    expect(body).toContain('1. Rows 1–2 need 4 stars');
    expect(body).toContain('2. Assume none of R3C7 and R3C8 is a star.');
    expect(body).toContain('a) Rows 9–10 need 4 stars');
    expect(body).toContain('\n\nb) Rows 1–7 need 12 stars');
    expect(body).toContain('3. That leaves region I');
  });

  it('still splits a single-paragraph prose explanation into steps', async () => {
    // The sentence list is there for prose and must survive: one long paragraph
    // becomes several numbered items so it can be read a step at a time.
    const host = mountPanel(
      hintWith(
        'Region H still needs 2 stars in its 8 remaining cells. Every valid arrangement rules out R9C2. So R9C2 must be a cross.',
      ),
    );
    await nextTick();
    const steps = host.querySelectorAll('.hint-steps > li');
    expect(steps.length).toBeGreaterThan(1);
  });
});
