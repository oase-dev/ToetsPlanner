// Applies the saved (or OS-preferred) theme before first paint, to avoid
// a flash of the wrong theme. Loaded as a normal same-origin script (not
// inline) specifically so it's covered by `script-src 'self'` in the CSP
// like every other script here, instead of needing an exact sha256 hash
// that silently breaks the moment this file's bytes change by as much as
// one character. See the CSP comment in each HTML page / in _headers.
(function () {
  var t = localStorage.getItem('toetsplanner-theme') ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  document.documentElement.setAttribute('data-theme', t)
})()
