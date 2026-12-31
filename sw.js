// Service worker MusicKu: membuat aplikasi bisa dibuka tanpa internet.
// Hanya berkas milik situs ini yang disimpan. Permintaan ke YouTube, googleapis.com, i.ytimg.com,
// lrclib.net, dan Audius tidak disentuh sama sekali.
//
// Strategi: jaringan dulu, cadangan dari simpanan. Saat online Anda selalu mendapat berkas terbaru
// (penting saat mengembangkan atau setelah deployment); saat offline atau jaringan lambat, versi
// tersimpan dipakai. Naikkan VERSION bila Anda menambah atau mengganti nama berkas di SHELL.

const VERSION = 'musicku-v2';
const SHELL = [
  'index.html',
  'css/styles.css',
  'js/app.js', 'js/api.js', 'js/audius.js', 'js/config.js', 'js/library.js', 'js/local-files.js', 'js/lyrics.js', 'js/util.js', 'js/vault.js', 'js/youtube.js',
  'fonts/plus-jakarta-sans-latin-wght-normal.woff2',
  'favicon.svg', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

async function networkFirst(request) {
  const cache = await caches.open(VERSION);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT_MS);
  try {
    const res = await fetch(request, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    clearTimeout(timer);
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const shell = await cache.match('index.html');
      if (shell) return shell;
    }
    return new Response('Offline dan berkas ini belum tersimpan.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});
