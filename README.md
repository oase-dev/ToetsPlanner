# ToetsPlanner

A tiny installable PWA for high schoolers to track homework and tests.
Static frontend, deployed via GitHub Pages, backed by Supabase (auth +
database). No build step, no framework — every file here is served as-is.

## Files

```
index.html      Calendar page (day/week/month toggle + add-homework modal + mark-done)
login.html      Magic-link sign in
account.html    Shows current user, sign out
plan.html       Test planner page markup (form fields, recovery banner, overview list)
app.js          Supabase client + auth guard + small shared helpers
calendar.js     All calendar rendering, modal logic, and completion tracking
plan.js         Test planner page script: create/edit form, estimate preview, recovery flows
login.js        Login page script: magic-link request + resend cooldown
account.js      Account page script: profile, timing-history corrections, data export, deletion
sw-register.js  Registers the offline app-shell service worker
theme-init.js   Applies saved/OS theme before first paint (avoids a flash of the wrong theme)
planning.js     The study-plan algorithm
estimates.js    Adaptive time estimation
style.css       All styles / design tokens
manifest.json   PWA manifest
sw.js           Service worker (caches the app shell for offline install)
_headers        Security headers for hosts that support a headers file (Netlify/Cloudflare Pages)
icons/          App icons
```

This repository intentionally does not include the Supabase setup SQL,
project-internal notes, or the test suite — those live in a separate,
non-public repository.

## License

All rights reserved unless stated otherwise.
