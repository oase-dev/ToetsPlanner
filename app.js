// ---------------------------------------------------------------
// Shared setup: one Supabase client, reused by every page.
// Replace these two values with your own project's details
// (Supabase dashboard -> Project Settings -> API Keys).
//
// SECURITY: SUPABASE_ANON_KEY below MUST stay a public key -- the
// "publishable" key (sb_publishable_...) or, on older projects, the
// "anon" key. This file ships to every visitor's browser as plain
// text, so anything pasted here is public regardless of the variable
// name. That's by design for this key: Supabase's model is that the
// anon/publishable key is safe to expose and Row Level Security
// (see supabase-setup.sql) is what actually keeps one student's data
// private from another's.
//
// NEVER paste the "secret" key (sb_secret_...) or, on older
// projects, the "service_role" key here or anywhere else client-side
// (no .js file, no HTML, no committed .env). Either one bypasses RLS
// completely for every visitor of this page -- it is equivalent to
// handing out full read/write access to every student's data. Those
// keys belong only in a trusted backend (an Edge Function, a server,
// a CI secret) that never ships to a browser. If a task genuinely
// needs elevated privilege from the client, that's a sign it belongs
// in a SECURITY DEFINER database function instead (see
// supabase-setup.sql's guardrail comment on function privileges),
// not a reason to reach for the secret key here.
//
// assertPublicSupabaseKey() below is a fail-fast tripwire for the
// common accident (copying the wrong row from the dashboard, or a
// future edit that swaps in the wrong key) -- not a substitute for
// checking what you paste.
// ---------------------------------------------------------------
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

export function assertPublicSupabaseKey(key) {
  if (typeof key !== 'string' || !key) {
    throw new Error('SUPABASE_ANON_KEY is missing.')
  }
  if (key.startsWith('sb_secret_')) {
    throw new Error(
      'SUPABASE_ANON_KEY looks like a secret key (sb_secret_...). Never use a secret ' +
      'key client-side -- it bypasses Row Level Security for every visitor. Use the ' +
      '"publishable" (sb_publishable_...) key instead (Supabase dashboard -> ' +
      'Project Settings -> API Keys).'
    )
  }
  // Legacy Supabase projects issue JWT-style keys instead (three
  // base64url segments). Decode just enough to read the `role` claim.
  const segments = key.split('.')
  if (segments.length === 3) {
    try {
      const payload = JSON.parse(atob(segments[1].replace(/-/g, '+').replace(/_/g, '/')))
      if (payload.role === 'service_role') {
        throw new Error(
          'SUPABASE_ANON_KEY is a service_role JWT. Never use the service_role key ' +
          'client-side -- it bypasses Row Level Security for every visitor. Use the ' +
          '"anon" key instead.'
        )
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SUPABASE_ANON_KEY is a service_role')) throw err
      // Doesn't decode as the expected JWT shape -- this function is a
      // tripwire for the common-mistake case, not a full JWT validator,
      // so just fall through rather than fail on an unrelated format.
    }
  }
  return key
}

export const SUPABASE_URL = 'https://pmsxpkzrceswmirlqcbw.supabase.co'
export const SUPABASE_ANON_KEY = assertPublicSupabaseKey('sb_publishable_Ztuzm5VXQk1S6j4tIhE4eg_7IZxkSQd')

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

// Subjects are a user-facing label and an estimator key. Keep one canonical
// value so variations such as " Spanish  " and "spanish" share a colour,
// autocomplete entry, and personal pace history.
export function normalizeSubject(subject) {
  return String(subject || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

// Call at the top of any page that needs a logged-in user.
// Sends the visitor to login.html if there's no session, and
// returns the current user otherwise.
export async function requireAuth() {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) {
    window.location.href = 'login.html'
    return null
  }
  return session.user
}

// Deterministic color per subject name, so "Chemistry" always
// gets the same tab color without a separate subjects table.
const PALETTE = [
  'var(--subject-1)', 'var(--subject-2)', 'var(--subject-3)',
  'var(--subject-4)', 'var(--subject-5)', 'var(--subject-6)',
]

export function subjectColor(subject) {
  let hash = 0
  for (const char of normalizeSubject(subject)) hash = char.charCodeAt(0) + ((hash << 5) - hash)
  return PALETTE[Math.abs(hash) % PALETTE.length]
}

const DAY_NAMES = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag']
const DAY_ABBR = ['Zo', 'Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za']
const MONTH_NAMES = [
  'januari', 'februari', 'maart', 'april', 'mei', 'juni',
  'juli', 'augustus', 'september', 'oktober', 'november', 'december',
]

// We format dates ourselves everywhere instead of relying on
// toLocaleDateString(undefined, ...), which renders differently
// depending on the visitor's browser/OS locale (e.g. MM-DD-YYYY for
// an en-US browser). This guarantees DD-MM-YYYY for everyone.
export function formatDMY(date) {
  const d = String(date.getDate()).padStart(2, '0')
  const m = String(date.getMonth() + 1).padStart(2, '0')
  return `${d}-${m}-${date.getFullYear()}`
}

// e.g. "Thu 23-07"
export function formatShortDay(date) {
  const d = String(date.getDate()).padStart(2, '0')
  const m = String(date.getMonth() + 1).padStart(2, '0')
  return `${DAY_ABBR[date.getDay()]} ${d}-${m}`
}

// e.g. "Thursday 23-07-2026"
export function formatLongDay(date) {
  return `${DAY_NAMES[date.getDay()]} ${formatDMY(date)}`
}

// e.g. "July 2026"
export function formatMonthYear(date) {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`
}

// How many days back from `date` to the most recent Monday (0 if
// `date` already is a Monday). Date#getDay() is 0=Sunday..6=Saturday,
// so this shifts to a Monday-first week.
export function daysSinceMonday(date) {
  const day = date.getDay();
  // If the day is Sunday (0), it has been 6 days since Monday.
  // Otherwise, just subtract 1.
  return day === 0 ? 6 : day - 1;
}

// YYYY-MM-DD in local time (avoids UTC off-by-one from toISOString).
export function isoDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// ---------------------------------------------------------------
// Theme: light/dark, defaulting to the OS preference, overridable
// and remembered per student via localStorage.
//
// Note: applying the theme this late (module scripts run after the
// page is parsed) would cause a flash of the wrong theme. That's why
// every page also has a tiny inline script at the top of <head> that
// reads the same localStorage key and sets data-theme before first
// paint. initThemeToggle() below just takes over from there: it wires
// up the toggle button and keeps following the OS setting live for
// students who haven't chosen a theme yet.
// ---------------------------------------------------------------
const THEME_KEY = 'toetsplanner-theme'

function systemTheme() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

// The student's saved override, or null if they haven't picked one.
export function getStoredTheme() {
  return localStorage.getItem(THEME_KEY)
}

export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme)
}

// Saved override if present, otherwise the current OS/browser preference.
export function resolveTheme() {
  return getStoredTheme() || systemTheme()
}

function themeIcon(theme) {
  return theme === 'dark' ? '☀️' : '🌙'
}

function themeLabel(theme) {
  return theme === 'dark' ? 'Schakel naar licht thema' : 'Schakel naar donker thema'
}

// Wires up a theme toggle button by id. Call this on every page.
export function initThemeToggle(buttonId = 'theme-toggle') {
  const button = document.getElementById(buttonId)
  let current = resolveTheme()
  applyTheme(current)

  function updateButton() {
    if (!button) return
    button.textContent = themeIcon(current)
    button.setAttribute('aria-label', themeLabel(current))
    button.title = themeLabel(current)
  }
  updateButton()

  if (button) {
    button.addEventListener('click', () => {
      current = current === 'dark' ? 'light' : 'dark'
      localStorage.setItem(THEME_KEY, current)
      applyTheme(current)
      updateButton()
    })
  }

  // Until the student explicitly picks a theme, keep following the
  // OS setting live (e.g. if it auto-switches at sunset).
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
    if (getStoredTheme()) return
    current = event.matches ? 'dark' : 'light'
    applyTheme(current)
    updateButton()
  })
}
