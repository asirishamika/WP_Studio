const CACHE = 'wp-studio-v21';
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/crypto.js',
  '/api.js',
  '/store.js',
  '/data.js',
  '/ui.js',
  '/views/today.js',
  '/views/clientView.js',
  '/views/projectView.js',
  '/views/modals.js',
  '/views/palette.js',
  '/views/credentialsSection.js',
  '/views/vaultSection.js',
  '/views/sitesView.js',
  '/views/sitesSection.js',
  '/views/renewalsSection.js',
  '/views/maintenanceSection.js',
  '/views/timeReports.js',
  '/views/settings.js',
  '/report.js',
  '/pdfReport.js',
  '/icon.svg',
  '/icon-maskable.svg',
  '/manifest.webmanifest'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/')) return;
  // Share links /r/<id> rewrite to index.html at the edge — never cache the
  // share URL itself (each share has a unique path) and never serve the
  // installed-app shell for them.
  if (url.pathname.startsWith('/r/')) return;
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      return fetch(e.request).then((r) => {
        if (r.ok && url.origin === self.location.origin) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      }).catch(() => cached);
    })
  );
});
