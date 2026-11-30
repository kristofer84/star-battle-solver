/**
 * Offline shell for the Star Battle solver (review P2-17).
 *
 * The app is one HTML file plus one hashed JS bundle and one hashed CSS bundle,
 * it runs entirely in the browser, and it is used on a phone. There is nothing
 * to fetch after the first visit, so caching the shell is the whole offline
 * story: without this, opening the installed app with no signal shows the
 * browser's network error page.
 *
 * Cache-busting: the registration URL carries `?v=<commit>+<build time>`
 * (`src/main.ts`), so every build is a new script URL and therefore a new
 * install. The version below is read from that URL, which names the caches, and
 * `activate` deletes every cache that does not carry the current one. Nothing
 * has to be bumped by hand.
 *
 * Two strategies, and the reason for each:
 *
 * - Navigations: network first, cache fallback. The shell is the same file for
 *   every `?p=<puzzle>` URL, so the cached copy is stored under the plain shell
 *   URL. Caching per-URL would serve the previous board's URL from the cache,
 *   which is worse than useless on a share link.
 * - `/assets/*`: cache first. Vite hashes those names, so a cached response can
 *   never be stale for that URL.
 * - The icon font (`fonts.googleapis.com` / `fonts.gstatic.com`): cache first,
 *   so a phone that has loaded the app once keeps its icons offline.
 *
 * Everything else is left to the network.
 */

const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const SHELL_CACHE = `sbs-shell-${VERSION}`;
const ASSET_CACHE = `sbs-assets-${VERSION}`;
const FONT_CACHE = `sbs-fonts-${VERSION}`;
const CURRENT_CACHES = [SHELL_CACHE, ASSET_CACHE, FONT_CACHE];

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

function shellUrl() {
  return new URL('./index.html', self.registration.scope).toString();
}

/** The files the app cannot start without that have stable names. */
function shellFiles() {
  const base = self.registration.scope;
  return [
    './index.html',
    './manifest.webmanifest',
    './logo-192.png',
    './logo-512.png',
  ].map((path) => new URL(path, base).toString());
}

/**
 * The hashed bundle names are only knowable from the built HTML, so read them
 * out of it at install time. Offline install (no network yet) simply caches
 * nothing here; the runtime strategies fill the asset cache on first use.
 */
async function precacheAssets(cache, htmlText) {
  const urls = new Set();
  const pattern = /(?:src|href)="([^"]*\/assets\/[^"]+)"/g;
  let match;
  while ((match = pattern.exec(htmlText)) !== null) {
    urls.add(new URL(match[1], self.registration.scope).toString());
  }
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch {
        // A missing chunk must not fail the whole install.
      }
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const shell = shellUrl();
      try {
        const response = await fetch(new Request(shell, { cache: 'reload' }));
        if (response.ok) {
          const text = await response.clone().text();
          await cache.put(shell, response);
          await precacheAssets(cache, text);
        }
      } catch {
        // Offline right now. The fetch handler caches on the first online load.
      }
      const stable = shellFiles();
      await Promise.all(
        stable.map(async (url) => {
          if (url === shell) return;
          try {
            await cache.add(new Request(url, { cache: 'reload' }));
          } catch {
            // Icons and manifest are nice to have offline, not required.
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('sbs-') && !CURRENT_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

async function networkFirstShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  const key = shellUrl();
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') {
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstShell(request));
    return;
  }

  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/assets/')) {
      event.respondWith(cacheFirst(request, ASSET_CACHE));
    }
    return;
  }

  if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(request, FONT_CACHE));
  }
});
