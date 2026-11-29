/**
 * Developer-surface gate.
 *
 * The solver ships five disclosures (log, debug log, deduction stats,
 * entanglement viewer, console capture) that are only useful while developing.
 * They are hidden unless the developer opts in, so a phone shows the hint and
 * the board, not the instrumentation.
 *
 * Opt in with any of:
 *   ?debug=1        (also ?debug, ?debug=true, ?debug=yes, ?debug=on)
 *   localStorage.setItem('sbs:debug', '1')
 *
 * A URL parameter wins over localStorage, and an explicit off value
 * (`?debug=0`, `sbs:debug = '0'`) wins over the other source. The URL is
 * per-request and specific, so it is never overridden by a stored preference.
 */

export const DEBUG_QUERY_PARAM = 'debug';
export const DEBUG_STORAGE_KEY = 'sbs:debug';

type FlagValue = 'on' | 'off' | null;

/** Interpret a raw flag value; `null` means "not set". */
function parseFlagValue(value: string | null): FlagValue {
  if (value === null) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === '' || normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') {
    return 'on';
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') {
    return 'off';
  }
  // Any other non-empty value is treated as "enabled" so ?debug=anything works.
  return 'on';
}

function readUrlFlag(): FlagValue {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    if (!params.has(DEBUG_QUERY_PARAM)) return null;
    return parseFlagValue(params.get(DEBUG_QUERY_PARAM));
  } catch {
    return null;
  }
}

function readStorageFlag(): FlagValue {
  if (typeof window === 'undefined') return null;
  try {
    return parseFlagValue(window.localStorage.getItem(DEBUG_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * Resolve the flag once. Not reactive on purpose: the URL is read at load and a
 * change requires a reload, which is cheap and keeps the store initialisation
 * deterministic.
 */
export function isDebugEnabled(): boolean {
  const fromUrl = readUrlFlag();
  if (fromUrl !== null) return fromUrl === 'on';
  return readStorageFlag() === 'on';
}

/** Remember (or forget) the opt-in for the next visit. */
export function setDebugStoredPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEBUG_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function clearDebugStoredPreference(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DEBUG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
