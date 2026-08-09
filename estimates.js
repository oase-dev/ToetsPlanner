// -----------------------------------------------------------------
// A JS port of tijdsinschatting.py, now including the part we'd
// simplified away before: PERT estimation with z-score outlier
// trimming, same as the original.
//
// The key design choice this depends on: we store every timed
// sample as its own row (time_samples) rather than folding it
// straight into a running average. A running average can't be
// un-skewed by outlier trimming after the fact — once a bad value is
// blended in, there's no way to later identify and discard it. A log
// of raw samples can be re-evaluated for outliers every time, which
// is exactly what the original's parameters() did by pulling
// individual values from the database and recomputing from scratch.
// -----------------------------------------------------------------
import { normalizeSubject, supabase } from './app.js'

// Seconds per unit, same values as the original default_parameters.
// Kinds without an entry here (currently 'pages to read'/'pages to
// summarize') just have no starting number — any material kind can
// still end up with a personal estimate below once a student has
// logged enough samples for it.
export const DEFAULT_SECONDS_PER_UNIT = {
  'words to learn': 51,
  'problems to solve': 300,
  'words to write': 31,
}

// Below this many samples, a personal average would be too noisy to
// trust over the built-in default. Matches the original, which only
// ever overrode the default once it had more than 5 data points.
const MIN_SAMPLES_FOR_PERSONAL_ESTIMATE = 6

// Samples further than this many standard deviations from the mean
// get trimmed as outliers before estimating — same cutoff the
// original used with scipy's zscore.
const OUTLIER_Z_SCORE = 1.9

// The database keeps at most this many samples per (student, kind, subject).
// Samples never naturally expire — a student could log timed tasks for years,
// and nothing else in this app removes old ones. This cap bounds that growth
// permanently: a student's storage footprint here maxes out at
// (number of subjects x kinds they've used) x 30 rows, however many
// years they use the app. 30 is comfortably more than the 6 needed
// to start personalizing, leaving plenty of headroom for outlier
// trimming to have something to work with. It's also not just a
// storage trade-off — keeping the most *recent* samples rather than
// all of history means the estimate tracks a student's current pace
// (which improves over a school year) instead of being dragged down
// by how slow they were when they started.
// Loads every timed sample this student has logged for one subject,
// grouped by material kind — e.g. { 'words to learn': [42, 55, 48, ...] }.
// Scoped per subject because pace for "words to learn" in Spanish
// isn't necessarily the same as in History, matching the original.
export async function loadSamples(userId, subject) {
  const byKind = {}

  const { data, error } = await supabase
    .from('time_samples')
    .select('kind, seconds_per_unit')
    .eq('user_id', userId)
    .eq('subject', normalizeSubject(subject))

  if (error) throw new Error(`Kon tijdsinschattingen niet laden: ${error.message}`)
  for (const row of data || []) {
    if (!byKind[row.kind]) byKind[row.kind] = []
    byKind[row.kind].push(row.seconds_per_unit)
  }
  return byKind
}

// PERT-style estimate: pessimistic/likely/optimistic blend, computed
// after trimming outliers by z-score. Returns null if there aren't
// enough samples yet (caller should fall back to the default).
function personalSecondsPerUnit(samples) {
  if (samples.length < MIN_SAMPLES_FOR_PERSONAL_ESTIMATE) return null

  const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length
  const variance = samples.reduce((sum, v) => sum + (v - mean) ** 2, 0) / samples.length
  const stdDev = Math.sqrt(variance)

  const kept = stdDev === 0
    ? samples // everyone reported the exact same time — nothing to trim
    : samples.filter(v => Math.abs((v - mean) / stdDev) <= OUTLIER_Z_SCORE)

  if (kept.length === 0) return mean // every sample flagged as an outlier (very unusual) — fall back to the plain mean

  const pessimistic = Math.min(...kept)
  const optimistic = Math.max(...kept)
  const likely = kept.reduce((sum, v) => sum + v, 0) / kept.length
  return (pessimistic + 4 * likely + optimistic) / 6
}

// Minutes estimated for `amount` units of `kind`, given this
// student's samples-by-kind for the relevant subject (from
// loadSamples). Falls back to the built-in default once there aren't
// enough personal samples, and returns null if there's neither a
// default nor enough personal data yet -- which in practice today
// only ever happens for "pages to read"/"pages to summarize" before
// a student has logged several; every kind is eligible for an
// estimate, there's just no built-in starting number for those two.
export function getSecondsPerUnit(samplesByKind, kind) {
  const personal = personalSecondsPerUnit(samplesByKind[kind] || [])
  return personal ?? DEFAULT_SECONDS_PER_UNIT[kind] ?? null
}

export function estimateMinutes(samplesByKind, kind, amount) {
  const secondsPerUnit = getSecondsPerUnit(samplesByKind, kind)
  if (secondsPerUnit == null) return null
  return Math.round(((amount * secondsPerUnit) / 60) * 10) / 10 // one decimal place
}

// Call once a student reports how long a task actually took. The database RPC
// appends the sample and trims the group in one transaction, avoiding a client
// re-fetch of all samples on every completion.
export async function recordActualTime(kind, subject, amount, actualMinutes) {
  const normalizedSubject = normalizeSubject(subject)
  if (!kind || !normalizedSubject) return
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RangeError('De hoeveelheid van de taak moet groter dan nul zijn om de tijd te registreren.')
  }
  if (!Number.isFinite(actualMinutes) || actualMinutes < 0 || actualMinutes > 600) {
    throw new RangeError('De werkelijke tijd moet tussen 0 en 600 minuten liggen.')
  }
  if (actualMinutes === 0) return

  const secondsPerUnit = (actualMinutes * 60) / amount
  const { error } = await supabase.rpc('record_time_sample', {
    p_kind: kind,
    p_subject: normalizedSubject,
    p_seconds_per_unit: secondsPerUnit,
  })
  if (error) throw new Error(`Kon de tijdsmeting niet opslaan: ${error.message}`)
}

// "1 uur en 20 minuten" / "45 minuten" — used for the plan preview.
export function formatMinutes(totalMinutes) {
  const mins = Math.round(totalMinutes)
  const hours = Math.floor(mins / 60)
  const remainder = mins % 60
  if (hours === 0) return `${remainder} minuten`
  if (remainder === 0) return `${hours} uur`
  return `${hours} uur en ${remainder} minuten`
}
