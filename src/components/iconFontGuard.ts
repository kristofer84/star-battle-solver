/**
 * The icon font is the only third-party request the app makes
 * (`src/style.css:1`), and when it does not arrive every icon button renders
 * its ligature name as text: the Play toggle reads "sports_esports" and the
 * clear button reads "delete_sweep" (review P2-12). Every icon span is
 * `aria-hidden` and every button also carries a visible `.btn__label`, so the
 * fix is to hide the icon spans once we know the font is not there, rather than
 * leaving garbage glyph names on screen.
 *
 * Detection is over the `FontFaceSet` rather than `document.fonts.check()`:
 * `check()` answers "would this text need an unloaded face", and returns true
 * for a family that was never declared at all, which is exactly the blocked-
 * stylesheet case we care about.
 *
 * The state is recoverable in both directions: the stylesheet can arrive after
 * the timeout, and `loadingdone` then removes the class again.
 */

export const ICON_FONT_FAMILY = 'Material Symbols Outlined';

/** Class on `<html>` that hides every `.material-symbols-outlined` span. */
export const ICON_FONT_MISSING_CLASS = 'icon-font-missing';

/** How long to wait for the font before assuming it is not coming. */
const DEFAULT_TIMEOUT_MS = 2500;

export type IconFontState = 'available' | 'missing';

/** The subset of `FontFace` this module reads. */
export interface FontFaceLike {
  family: string;
  status: string;
}

function normaliseFamily(family: string): string {
  return family.replace(/["']/g, '').trim().toLowerCase();
}

/**
 * `available` when a face for the icon font finished loading, `missing` when the
 * set has no such face (stylesheet blocked or failed) or every face errored.
 */
export function iconFontStateFromFaces(faces: readonly FontFaceLike[]): IconFontState {
  const wanted = normaliseFamily(ICON_FONT_FAMILY);
  const iconFaces = faces.filter((face) => normaliseFamily(face.family) === wanted);
  if (iconFaces.length === 0) return 'missing';
  return iconFaces.some((face) => face.status === 'loaded') ? 'available' : 'missing';
}

/** Show or hide the icon spans. */
export function applyIconFontState(doc: Document, state: IconFontState): void {
  doc.documentElement.classList.toggle(ICON_FONT_MISSING_CLASS, state === 'missing');
}

/**
 * Decide once the font has settled (or the timeout expires, whichever comes
 * first) and keep watching for a late arrival. Returns a cleanup function.
 */
export function guardIconFont(doc: Document, options: { timeoutMs?: number } = {}): () => void {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fonts = doc.fonts;
  if (!fonts) return () => {};

  const evaluate = () => {
    const faces: FontFaceLike[] = [];
    fonts.forEach((face) => {
      faces.push({ family: face.family, status: face.status });
    });
    applyIconFontState(doc, iconFontStateFromFaces(faces));
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    fonts.removeEventListener('loadingdone', evaluate);
  };

  timer = setTimeout(() => {
    timer = null;
    evaluate();
  }, timeoutMs);

  // `fonts.ready` settles when layout-driven font loads finish; the timer above
  // is the floor for a stylesheet that never arrives at all.
  void fonts.ready.then(evaluate).catch(() => {});
  fonts.addEventListener('loadingdone', evaluate);

  return stop;
}
