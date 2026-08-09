// Minimal app-shell cache. Homework data itself always comes fresh
// from Supabase (it needs to be current), but the shell files below
// let the app install and open instantly even on a flaky connection.
const CACHE_NAME = 'ToetsPlanner-v1.0.1'
const SHELL_FILES = [
  'index.html',
  'login.html',
  'account.html',
  'plan.html',
  'style.css',
  'app.js',
  'calendar.js',
  'plan.js',
  'login.js',
  'account.js',
  'sw-register.js',
  'planning.js',
  'estimates.js',
  'theme-init.js',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES))
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  )
  self.clients.claim()
})

// Cache-first for static assets (safe: any change to their content is
// paired with a CACHE_NAME bump, so a stale cached copy simply can't
// exist alongside a new deploy). Network-first for the HTML pages
// themselves, falling back to cache only when actually offline --
// cache-first here would mean a browser that already has this
// installed keeps serving an old cached page (old CSP, old script
// tags, etc.) indefinitely after every future deploy, only falling
// back to a real reload if the cache is ever cleared by hand.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return // let Supabase requests pass straight through

  const isNavigation = event.request.mode === 'navigate' ||
    event.request.destination === 'document'

  if (isNavigation) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
    )
    return
  }

  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  )
})
