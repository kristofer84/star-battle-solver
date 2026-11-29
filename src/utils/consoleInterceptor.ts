import { addConsoleLogEntry } from '../store/puzzleStore';

// Store original console methods
const originalConsole = {
  log: console.log.bind(console),
  debug: console.debug.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};

/**
 * True while the console is captured. Guards against stacking wrappers (which
 * would record every line twice) and makes start/stop idempotent.
 */
let captureActive = false;

/**
 * Format console arguments into a string representation
 */
function formatConsoleArgs(args: unknown[]): string {
  return args.map(arg => {
    if (arg === null) return 'null';
    if (arg === undefined) return 'undefined';
    if (typeof arg === 'string') return arg;
    if (typeof arg === 'object') {
      try {
        return JSON.stringify(arg, null, 2);
      } catch {
        return String(arg);
      }
    }
    return String(arg);
  }).join(' ');
}

function capture(level: 'log' | 'debug' | 'info' | 'warn' | 'error', args: unknown[]) {
  addConsoleLogEntry({
    timestamp: Date.now(),
    level,
    args,
    formatted: formatConsoleArgs(args),
  });
}

/**
 * Start capturing console output into the store.
 *
 * Capturing runs only while the developer panel is open, so the buffer does not
 * grow during normal play. Calling this twice is a no-op.
 */
export function startConsoleCapture(): void {
  if (captureActive) return;
  captureActive = true;

  console.log = (...args: unknown[]) => {
    originalConsole.log(...args);
    capture('log', args);
  };

  console.debug = (...args: unknown[]) => {
    originalConsole.debug(...args);
    capture('debug', args);
  };

  console.info = (...args: unknown[]) => {
    originalConsole.info(...args);
    capture('info', args);
  };

  console.warn = (...args: unknown[]) => {
    originalConsole.warn(...args);
    capture('warn', args);
  };

  console.error = (...args: unknown[]) => {
    originalConsole.error(...args);
    capture('error', args);
  };
}

/**
 * Stop capturing and restore the original console methods.
 */
export function stopConsoleCapture(): void {
  if (!captureActive) return;
  captureActive = false;
  console.log = originalConsole.log;
  console.debug = originalConsole.debug;
  console.info = originalConsole.info;
  console.warn = originalConsole.warn;
  console.error = originalConsole.error;
}

/** Whether console capture is currently active (used by tests and the panel). */
export function isConsoleCaptureActive(): boolean {
  return captureActive;
}

/**
 * @deprecated Use startConsoleCapture(). Kept so existing imports keep working.
 */
export function setupConsoleInterceptor(): void {
  startConsoleCapture();
}

/**
 * @deprecated Use stopConsoleCapture(). Kept so existing imports keep working.
 */
export function restoreConsole(): void {
  stopConsoleCapture();
}
