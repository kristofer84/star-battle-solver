import { createApp } from 'vue';
import App from './App.vue';
import { installBrowserSolverContext } from './utils/browserSolverContext';

import './style.css';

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


