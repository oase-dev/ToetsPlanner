// Magic-link sign-in page script for login.html.
//
// Pulled out of login.html's inline <script type="module"> into its
// own file (same reasoning as calendar.js/plan.js: keeps the page's
// Content-Security-Policy from needing a per-page inline-script hash)
// -- no behavior change from the inline version, aside from the
// resend cooldown noted below.
import { supabase, initThemeToggle } from './app.js'

initThemeToggle()

const form = document.getElementById('login-form')
const status = document.getElementById('status')
const submitButton = form.querySelector('button[type="submit"]')

// Already logged in? Skip straight to the calendar.
const { data: { session } } = await supabase.auth.getSession()
if (session) window.location.href = 'index.html'

// A minimum gap between OTP requests from this tab. This is a
// frontend nicety, not a security boundary -- it stops accidental
// double-submits and button-mashing from firing off several
// magic-link emails in a row, but it can't stop a request sent
// straight to Supabase's API bypassing this page entirely. Real abuse
// protection (per-IP/email rate limits, optional CAPTCHA) has to be
// configured in the Supabase dashboard -- see README's security
// checklist.
const RESEND_COOLDOWN_MS = 20_000
let cooldownUntil = 0

form.addEventListener('submit', async (e) => {
  e.preventDefault()

  const now = Date.now()
  if (now < cooldownUntil) {
    const secondsLeft = Math.ceil((cooldownUntil - now) / 1000)
    status.textContent = `Wacht nog ${secondsLeft} ${secondsLeft === 1 ? 'seconde' : 'seconden'} en probeer opnieuw.`
    return
  }

  const email = document.getElementById('email').value
  submitButton.disabled = true
  status.textContent = 'Link versturen...'

  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname.replace('login.html', 'index.html') }
    })

    status.textContent = error
      ? error.message
      : `Controleer ${email} voor een inloglink. Je kunt dit tabblad sluiten.`

    cooldownUntil = Date.now() + RESEND_COOLDOWN_MS
  } finally {
    submitButton.disabled = false
  }
})
