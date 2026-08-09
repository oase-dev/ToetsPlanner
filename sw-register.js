// Registers the offline app-shell service worker (sw.js). Pulled out
// of index.html's inline <script> into its own file purely so the
// page's Content-Security-Policy doesn't need an extra inline-script
// allowance for it -- no behavior change.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js'))
}
