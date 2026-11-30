/**
 * Layer guard for review P1-14: `src/logic` must not reach into the store, the
 * components or `App.vue`, and must not touch the DOM.
 *
 * The solver is headless. Everything it needs from its host — progress label,
 * frame yield, clock, deadline, cancellation signal, disabled techniques, the
 * deduction pool and the developer log — arrives through a `SolverContext`
 * (`src/logic/solverContext.ts`). The browser implementation lives outside the
 * layer (`src/utils/browserSolverContext.ts`) and is installed once in
 * `src/main.ts`.
 *
 * This is a guard, not a refactor note: a `import { store } from
 * '../store/puzzleStore'` anywhere under `src/logic` silently reintroduces the
 * jsdom dependency that P1-14 removed, and the only test that would notice is
 * the one that cannot run any more. The same applies to a bare
 * `requestAnimationFrame` call: it throws `ReferenceError` in node, so the
 * benchmark used to need a polyfill and a plain module run could not happen at
 * all.
 *
 * Comments are stripped before the text scan: the migration is documented in
 * comments that name the removed imports on purpose.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';
import { fileURLToPath } from 'url';
import { defaultSolverContext } from '../src/logic/solverContext';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..', 'src');
const LOGIC = join(SRC, 'logic');

/** Every `.ts` file under `src/logic`, recursively. */
function logicFiles(dir: string = LOGIC): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...logicFiles(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

/**
 * Remove `//` and block comments while leaving string and template literals
 * alone, so a comment that mentions `store/puzzleStore` does not trip the scan
 * and a string that contains one does.
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      out += c;
      i++;
      while (i < source.length) {
        if (source[i] === '\\') {
          out += source[i] + (source[i + 1] ?? '');
          i += 2;
          continue;
        }
        out += source[i];
        const done = source[i] === quote;
        i++;
        if (done) break;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Module specifiers a file pulls in: static, re-export, dynamic and `require`. */
function importedSpecifiers(code: string): string[] {
  const specs: string[] = [];
  for (const re of [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]) {
    for (const match of code.matchAll(re)) specs.push(match[1]);
  }
  return specs;
}

/** `src`-relative, forward-slashed path of a specifier, or null when bare. */
function resolveSpecifier(file: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const target = resolve(dirname(file), spec).replace(/\.(ts|js|vue)$/, '');
  return relative(SRC, target).split('\\').join('/');
}

const FORBIDDEN_DIRS = ['store', 'components'];
const FORBIDDEN_FILES = ['App.vue'];

const files = logicFiles();

describe('src/logic layer boundary (P1-14)', () => {
  it('collects the logic layer', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.endsWith('solverContext.ts'))).toBe(true);
  });

  it('imports nothing from src/store, src/components or src/App.vue', () => {
    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf-8'));
      for (const spec of importedSpecifiers(code)) {
        const target = resolveSpecifier(file, spec);
        if (target === null) continue;
        const banned =
          FORBIDDEN_FILES.includes(target) ||
          FORBIDDEN_DIRS.some((dir) => target === dir || target.startsWith(`${dir}/`));
        if (banned) violations.push(`${relative(SRC, file)} -> ${spec}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('never names the store module, even by a whole-path string', () => {
    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf-8'));
      if (/store\/puzzleStore/.test(code)) violations.push(relative(SRC, file));
    }
    expect(violations).toEqual([]);
  });

  it('touches no DOM global outside comments', () => {
    const patterns: Array<[string, RegExp]> = [
      ['requestAnimationFrame', /\brequestAnimationFrame\b|\bcancelAnimationFrame\b/],
      ['document', /\bdocument\s*\./],
      ['localStorage', /\blocalStorage\b|\bsessionStorage\b/],
      ['navigator', /\bnavigator\s*\./],
      // `window` is a local variable name in the pattern code (G12, G21), so
      // only DOM-shaped uses are banned, not the identifier itself.
      [
        'window',
        /\bwindow\s*\.\s*(document|location|localStorage|sessionStorage|navigator|matchMedia|addEventListener|requestAnimationFrame|setTimeout|innerWidth|innerHeight|devicePixelRatio)\b/,
      ],
    ];
    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf-8'));
      for (const [name, re] of patterns) {
        if (re.test(code)) violations.push(`${relative(SRC, file)}: ${name}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('has a headless default context that does not wait for a host', async () => {
    // No timers, no callbacks: this is what lets the benchmark and the node
    // tests run the real solver without a frame shim.
    await expect(defaultSolverContext.yield?.('frame')).resolves.toBeUndefined();
    expect(defaultSolverContext.signal ?? null).toBeNull();
    expect(defaultSolverContext.disabledTechniques ?? []).toEqual([]);
    expect(defaultSolverContext.onProgress).toBeUndefined();
  });
});
