import { createApp } from 'vue';
import App from './App.vue';
import { installBrowserSolverContext } from './utils/browserSolverContext';
import { guardIconFont } from './components/iconFontGuard';

import './style.css';

// The icon font is a third-party request; when it does not arrive the buttons
// would read "sports_esports" instead of icons (review P2-12).
guardIconFont(document);

/**
 * Offline shell (review P2-17). Production only: in dev the assets are served
 * from memory without hashes, so a cache-first service worker would serve a
 * stale module graph on every reload.
 *
 * The version in the query string names the caches inside `public/sw.js`, so a
 * new build installs a new worker and drops the old caches; nothing to bump by
 * hand.
 */
const swVersion = `${__COMMIT_HASH__}+${__BUILD_TIME__}`;

function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const url = `${import.meta.env.BASE_URL}sw.js?v=${encodeURIComponent(swVersion)}`;
  void navigator.serviceWorker.register(url).catch(() => {
    // Offline support is an extra: a browser that refuses it still runs the app.
  });
}

window.addEventListener('load', registerServiceWorker);

// The solver runs headless unless a host wires it: this is the wire. Progress,
// the spinner, the deduction pool and the developer log reach the store through
// it, and `src/logic` stays free of store and DOM imports (review P1-14).
installBrowserSolverContext();

// const shouldEnableEruda = (): boolean => {
//   if (typeof window === 'undefined') return false;
//   if (import.meta.env.DEV) return true;

//   const params = new URLSearchParams(window.location.search);
//   if (params.has('eruda')) return true;

//   return window.location.hostname.endsWith('github.io');
// };

// const initEruda = async (): Promise<void> => {
//   if (!shouldEnableEruda()) return;

//   const eruda = await import('eruda');
//   eruda.default.init();
// };

// void initEruda();

createApp(App).mount('#app');


