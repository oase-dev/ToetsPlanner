// Test planner page script for plan.html: the create/edit form, the
// live time estimate preview, the upcoming-tests overview, and the
// overdue/recovery (reschedule or replan) flows.
//
// Pulled out of plan.html's inline <script type="module"> into its own
// file (same as calendar.js is for index.html) purely so it can be
// imported and tested with a mocked DOM + Supabase client in
// plan-tests.spec.js -- no behavior change from the inline version.

import { supabase, requireAuth, isoDate, formatDMY, normalizeSubject, initThemeToggle } from './app.js'
import { computePlanning, PlanningError, MATERIAL_KINDS, MAX_MATERIAL_AMOUNT, materialKindLabel, materialKindType, buildPlanSaveRequest } from './planning.js'
import { loadSamples, estimateMinutes, formatMinutes, getSecondsPerUnit } from './estimates.js'

initThemeToggle()

const user = await requireAuth()
if (!user) throw new Error('redirecting to login')

const today = new Date()
const latestTestDate = new Date(today)
latestTestDate.setDate(latestTestDate.getDate() + 365)
const testDateInput = document.getElementById('test-date')
testDateInput.min = isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1))
testDateInput.max = isoDate(latestTestDate)

// Parse URL params early — used by showOverdueWarning and the recovery section.
const urlParams = new URLSearchParams(window.location.search)
const testId = urlParams.get('test_id')
const taskId = urlParams.get('task_id')

const overdueWarning = document.getElementById('overdue-warning')
async function showOverdueWarning() {
  try {
    const { data, error } = await supabase
      .from('homework')
      .select('id')
      .is('completed_at', null)
      .lt('due_date', isoDate(new Date()))
    if (error) throw error
    if (data.length > 0) {
      overdueWarning.textContent = `Je hebt ${data.length} openstaande taak${data.length === 1 ? '' : 'en'}. Rond ze af of verzet ze voordat je meer werk toevoegt.`
      overdueWarning.classList.remove('hidden')
    }
  } catch (error) {
    // Planning remains available if this advisory check cannot load.
    console.warn('Could not check overdue tasks:', error)
  }
}
if (!testId) showOverdueWarning()

// ---- Upcoming tests overview ----
// Read-only summary of every upcoming test: remaining work, planned
// workload, and overdue tasks. Reschedule/replan actions stay in the
// per-test edit flow below (plan.html?test_id=...); this section only
// links there, it never mutates data itself. Skipped while already
// editing a specific test (testId set), since that view already shows
// the same test's detail.
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, ch => HTML_ESCAPES[ch])
}

const testsOverviewEl = document.getElementById('tests-overview')
const testsOverviewListEl = document.getElementById('tests-overview-list')

async function loadTestsOverview() {
  const todayIso = isoDate(new Date())
  try {
    const { data: tests, error: testsErr } = await supabase
      .from('tests')
      .select('id, vak, naam_toets, datum_toets')
      .gte('datum_toets', todayIso)
      .order('datum_toets', { ascending: true })
    if (testsErr) throw testsErr

    testsOverviewEl.classList.remove('hidden')

    if (tests.length === 0) {
      testsOverviewListEl.innerHTML = '<p class="tests-overview-empty">Je hebt nog geen aankomende toetsen gepland.</p>'
      return
    }

    const { data: tasks, error: tasksErr } = await supabase
      .from('homework')
      .select('test_id, type, amount, estimated_minutes, completed_at, due_date')
      .in('test_id', tests.map(t => t.id))
    if (tasksErr) throw tasksErr

    const tasksByTest = new Map()
    for (const task of tasks) {
      if (!tasksByTest.has(task.test_id)) tasksByTest.set(task.test_id, [])
      tasksByTest.get(task.test_id).push(task)
    }

    testsOverviewListEl.innerHTML = tests.map(test => {
      // Only 'do'/'study' tasks carry material amounts; the 'test'
      // marker row itself isn't "work" and is excluded from these sums.
      const workTasks = (tasksByTest.get(test.id) || []).filter(t => t.type === 'do' || t.type === 'study')
      const remaining = workTasks.filter(t => !t.completed_at)
      const totalAmount = workTasks.reduce((sum, t) => sum + (t.amount || 0), 0)
      const remainingAmount = remaining.reduce((sum, t) => sum + (t.amount || 0), 0)
      const overdue = remaining.filter(t => t.due_date < todayIso)
      const estimatedMinutes = remaining.reduce((sum, t) => sum + (t.estimated_minutes || 0), 0)
      const hasEstimate = remaining.some(t => t.estimated_minutes != null)

      const daysUntil = Math.round(
        (new Date(test.datum_toets + 'T00:00:00') - new Date(todayIso + 'T00:00:00')) / 86400000
      )
      const dateLabel = daysUntil === 0 ? 'vandaag' : daysUntil === 1 ? 'morgen' : `over ${daysUntil} dagen`

      const remainingLine = workTasks.length === 0
        ? 'Nog geen taken gepland.'
        : remainingAmount === 0
          ? 'Alle stof afgerond ✅'
          : `Nog ${remainingAmount} van ${totalAmount} eenheden stof (${remaining.length} taak${remaining.length === 1 ? '' : 'en'})`

      const workloadLine = remaining.length === 0
        ? ''
        : hasEstimate
          ? `Geschatte resterende tijd: ${formatMinutes(estimatedMinutes)}`
          : 'Nog geen tijdsinschatting beschikbaar voor de resterende taken.'

      const overdueBadge = overdue.length > 0
        ? `<span class="test-overview-overdue">${overdue.length} taak${overdue.length === 1 ? '' : 'en'} te laat</span>`
        : ''

      return `
        <a class="test-overview-row" href="plan.html?test_id=${test.id}">
          <div class="test-overview-head">
            <span class="test-overview-name">${escapeHtml(test.naam_toets)} · ${escapeHtml(test.vak)}</span>
            <span class="test-overview-date">${formatDMY(new Date(test.datum_toets + 'T00:00:00'))} (${dateLabel})</span>
          </div>
          <div class="test-overview-stats">
            <span>${remainingLine}</span>
            ${workloadLine ? `<span>${workloadLine}</span>` : ''}
          </div>
          ${overdueBadge}
        </a>`
    }).join('')
  } catch (error) {
    // Read-only summary: if it fails to load, the rest of the planner
    // (creating/editing a plan) should stay fully usable.
    console.warn('Kon het toetsoverzicht niet laden:', error)
    testsOverviewEl.classList.add('hidden')
  }
}
if (!testId) loadTestsOverview()

// ---- Weekday checkboxes (Monday first, all on by default) ----
const WEEKDAYS = [
  ['mon', 'Ma'], ['tue', 'Di'], ['wed', 'Wo'], ['thu', 'Do'],
  ['fri', 'Vr'], ['sat', 'Za'], ['sun', 'Zo'],
]
const weekdayPicker = document.getElementById('weekday-picker')
weekdayPicker.innerHTML = WEEKDAYS.map(([key, label]) => `
  <label>
    <input type="checkbox" name="weekday" value="${key}" checked>
    <span>${label}</span>
  </label>`).join('')

// ---- Days off chips ----
let daysOff = []
const daysOffList = document.getElementById('days-off-list')
const dayOffInput = document.getElementById('day-off-input')

function renderDaysOff() {
  daysOffList.innerHTML = daysOff.map(d => `
    <span class="chip">${formatDMY(new Date(d + 'T00:00:00'))} <button type="button" data-date="${d}" aria-label="Verwijder vrije dag ${formatDMY(new Date(d + 'T00:00:00'))}">×</button></span>
  `).join('')
  daysOffList.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      daysOff = daysOff.filter(d => d !== btn.dataset.date)
      renderDaysOff()
    })
  })
}

document.getElementById('add-day-off').addEventListener('click', () => {
  const val = dayOffInput.value
  if (val && !daysOff.includes(val)) {
    daysOff.push(val)
    daysOff.sort()
    renderDaysOff()
  }
  dayOffInput.value = ''
})

// ---- Live "estimated total time" preview ----
// Informational only: computed live from whatever's currently typed
// into the materials list, using the same estimateMinutes /
// getSecondsPerUnit functions the real plan uses once generated --
// but this never calls computePlanning, never touches the generated
// items, and is never sent to the server. Just a preview while the
// student is still filling in the form.
const estimatePreviewEl = document.getElementById('estimate-preview')
const subjectInput = document.getElementById('subject')

// Personal time samples for whichever subject is currently typed in.
// Starts empty, so the preview still works (default rates only)
// before a subject is filled in or while samples are still loading.
let previewSamplesByKind = {}
let previewSamplesRequestId = 0

function debounce(fn, waitMs) {
  let timeoutId
  return (...args) => {
    clearTimeout(timeoutId)
    timeoutId = setTimeout(() => fn(...args), waitMs)
  }
}

function updateEstimatePreview() {
  let totalMinutes = 0
  let estimatedCount = 0
  let unestimatedCount = 0

  for (const row of materialsEl.querySelectorAll('.material-row')) {
    const kind = row.querySelector('.m-kind').value
    const amount = Number(row.querySelector('.m-amount').value)
    if (!Number.isFinite(amount) || amount <= 0) continue // nothing entered for this row yet

    const minutes = estimateMinutes(previewSamplesByKind, kind, amount)
    if (minutes == null) {
      unestimatedCount++
    } else {
      totalMinutes += minutes
      estimatedCount++
    }
  }

  if (estimatedCount === 0 && unestimatedCount === 0) {
    estimatePreviewEl.classList.add('hidden')
    estimatePreviewEl.innerHTML = ''
    return
  }

  estimatePreviewEl.classList.remove('hidden')

  if (estimatedCount === 0) {
    estimatePreviewEl.innerHTML = `
      Nog geen tijdsinschatting beschikbaar voor de ingevulde stof.
      <span class="estimate-preview-note">(Alleen ter info: er verandert niets aan de planning.)</span>`
    return
  }

  const excludedNote = unestimatedCount > 0
    ? ` (${unestimatedCount} onderdeel${unestimatedCount === 1 ? '' : 'en'} nog zonder tijdsinschatting, niet meegeteld)`
    : ''
  estimatePreviewEl.innerHTML = `
    ⏱ Geschatte totale tijd: <strong>${formatMinutes(totalMinutes)}</strong>${excludedNote}
    <span class="estimate-preview-note">(Alleen ter info: er verandert niets aan de planning.)</span>`
}

async function refreshPreviewSamples() {
  const subject = normalizeSubject(subjectInput.value)
  const requestId = ++previewSamplesRequestId
  if (!subject) {
    previewSamplesByKind = {}
    updateEstimatePreview()
    return
  }
  try {
    const samples = await loadSamples(user.id, subject)
    if (requestId !== previewSamplesRequestId) return // superseded by a newer edit
    previewSamplesByKind = samples
  } catch (error) {
    if (requestId !== previewSamplesRequestId) return
    // Degrade to default-only estimates rather than blocking the
    // form -- this preview is informational, not required.
    previewSamplesByKind = {}
    console.warn('Kon tijdsinschattingen voor de preview niet laden:', error)
  }
  updateEstimatePreview()
}
const debouncedRefreshPreviewSamples = debounce(refreshPreviewSamples, 400)

subjectInput.addEventListener('input', () => {
  updateEstimatePreview() // instant refresh using whatever samples we already have
  debouncedRefreshPreviewSamples() // then refine once this subject's personal data loads
})

function wireMaterialRowPreview(row) {
  row.querySelector('.m-kind').addEventListener('change', updateEstimatePreview)
  row.querySelector('.m-amount').addEventListener('input', updateEstimatePreview)
}

// ---- Material rows ----
const materialsEl = document.getElementById('materials')

// Grouped by type so the dropdown itself shows the study vs
// one-off distinction, not just each kind's plain label.
const TYPE_GROUP_LABELS_NL = {
  study: 'Leren (herhalen om te onthouden)',
  do: 'Eenmalig (maken, schrijven, lezen)',
}
function buildKindOptionsHtml() {
  const kindsByType = new Map()
  for (const kind of MATERIAL_KINDS) {
    const type = materialKindType(kind)
    if (!kindsByType.has(type)) kindsByType.set(type, [])
    kindsByType.get(type).push(kind)
  }
  return [...kindsByType.entries()].map(([type, kinds]) => `
    <optgroup label="${TYPE_GROUP_LABELS_NL[type] || type}">
      ${kinds.map(k => `<option value="${k}">${materialKindLabel(k)}</option>`).join('')}
    </optgroup>`).join('')
}
const kindOptions = buildKindOptionsHtml()

// Short text under the dropdown, kept in sync with the selected
// kind, so the study/one-off tag is visible even once the
// dropdown is closed (not just inside the opened optgroups).
function kindHintText(kind) {
  return materialKindType(kind) === 'study' ? 'Leren' : 'Eenmalig'
}

function addMaterialRow() {
  const row = document.createElement('div')
  row.className = 'material-row'
  row.innerHTML = `
    <button type="button" class="remove-material" title="Stof verwijderen" aria-label="Stof verwijderen">×</button>
    <div class="material-grid">
      <div>
        <label>Onderdeel</label>
        <input type="text" class="m-topic" required placeholder="bijv. §1.4">
      </div>
      <div>
        <label>Hoeveelheid</label>
        <input type="number" min="1" max="${MAX_MATERIAL_AMOUNT}" step="1" class="m-amount" required placeholder="bijv. 120">
      </div>
      <div class="field-row-3" style="grid-template-columns: 1fr;">
        <div>
          <label>Soort stof</label>
          <select class="m-kind">${kindOptions}</select>
          <p class="m-kind-hint" aria-live="polite"></p>
        </div>
      </div>
    </div>`
  row.querySelector('.remove-material').addEventListener('click', () => {
    row.remove()
    // Always keep at least one row so the form has something to submit.
    if (materialsEl.children.length === 0) {
      addMaterialRow() // already refreshes the preview itself
    } else {
      updateEstimatePreview()
    }
  })
  const kindSelect = row.querySelector('.m-kind')
  const kindHint = row.querySelector('.m-kind-hint')
  const updateHint = () => { kindHint.textContent = kindHintText(kindSelect.value) }
  kindSelect.addEventListener('change', updateHint)
  updateHint()
  wireMaterialRowPreview(row)
  materialsEl.appendChild(row)
  updateEstimatePreview()
  return row
}

document.getElementById('add-material').addEventListener('click', () => addMaterialRow())
addMaterialRow() // start with one row

// ---- Submit: compute the plan, estimate time, then save ----
const status = document.getElementById('status')

document.getElementById('plan-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const generateBtn = document.getElementById('generate-btn')
  generateBtn.disabled = true
  status.textContent = 'Plan genereren...'
  try {
    const weeklyAvailable = Object.fromEntries(
      WEEKDAYS.map(([key]) => [key, weekdayPicker.querySelector(`input[value="${key}"]`).checked])
    )

    const materials = [...materialsEl.querySelectorAll('.material-row')].map(row => ({
      topic: row.querySelector('.m-topic').value.trim(),
      kind: row.querySelector('.m-kind').value,
      amount: Number(row.querySelector('.m-amount').value),
    }))

    const testName = document.getElementById('test-name').value.trim()
    const subject = normalizeSubject(document.getElementById('subject').value)
    const testDate = testDateInput.value
    const workOrder = document.querySelector('input[name="workOrder"]:checked').value
    const allocation = document.querySelector('input[name="allocation"]:checked').value
    const studyRepetitions = Math.min(10, Math.max(1, Number(document.getElementById('study-repetitions').value) || 1))
    const studyEndHeavy = document.getElementById('study-end-heavy').checked
    if (!subject || !testName) throw new PlanningError('Vul een vak en toetsnaam in.')

    const samplesByKind = await loadSamples(user.id, subject)
    for (const material of materials) {
      material.secondsPerUnit = getSecondsPerUnit(samplesByKind, material.kind)
    }

    const { items, availableDaysCount } = computePlanning({
      workOrder,
      allocation,
      studyRepetitions,
      studyEndHeavy,
      startDate: isoDate(new Date()),
      testDate,
      testName,
      weeklyAvailable,
      daysOff,
      materials,
    })

    const totalAmount = materials.reduce((sum, material) => sum + material.amount, 0)
    const confirmMsg = testId
      ? `Dit vervangt de ${items.length} resterende taken voor deze toets. Wil je doorgaan?`
      : `Dit maakt ${items.length} agenda-items aan over ${availableDaysCount} leerdagen voor ${totalAmount} eenheden stof. Wil je dit plan genereren?`
    if (!confirm(confirmMsg)) {
      status.textContent = 'Plan genereren geannuleerd.'
      return
    }

    let totalEstimatedMinutes = 0
    for (const item of items) {
      if (item.kind) {
        item.estimated_minutes = estimateMinutes(samplesByKind, item.kind, item.amount)
        if (item.estimated_minutes != null) totalEstimatedMinutes += item.estimated_minutes
      }
    }

    // Both create and edit go through a single RPC call
    // (create_test_plan / update_test_plan), each of which updates/
    // inserts the test row and its generated tasks inside one
    // database transaction. That keeps the save atomic in both
    // modes: there is no separate update-then-delete-then-insert
    // sequence on the client that a mid-flight failure could leave
    // half-applied.
    const { rpcName, rpcParams } = buildPlanSaveRequest(testId, {
      subject, testName, testDate, items,
      workOrder, allocation, studyRepetitions, studyEndHeavy,
      weeklyAvailable, daysOff,
    })
    const { error: saveError } = await supabase.rpc(rpcName, rpcParams)
    if (saveError) {
      throw new Error(testId
        ? `Kon de toets niet bijwerken: ${saveError.message}`
        : `Kon het plan niet opslaan: ${saveError.message}`)
    }

    const perDay = totalEstimatedMinutes / availableDaysCount
    const preview = totalEstimatedMinutes > 0
      ? ` Gemiddelde dag: ongeveer ${formatMinutes(perDay)}.`
      : ''
    status.textContent = `Plan opgeslagen | je wordt doorgestuurd naar je agenda.${preview}`
    setTimeout(() => { window.location.href = 'index.html' }, perDay > 0 ? 1400 : 200)
  } catch (err) {
    if (err instanceof PlanningError) {
      status.textContent = err.message
    } else {
      status.textContent = err.message || 'Kon het plan niet genereren. Probeer het opnieuw.'
    }
  } finally {
    generateBtn.disabled = false
  }
})

// ---- Recovery handling / test editing ----

if (testId) {
  document.getElementById('page-title').textContent = 'Toets aanpassen'
  document.getElementById('generate-btn').textContent = 'Plan bijwerken'

  async function loadTest() {
    try {
      const { data: testData, error: testErr } = await supabase
        .from('tests')
        .select('*')
        .eq('id', testId)
        .single()

      if (testErr) throw testErr

      const { data: taskData, error: taskErr } = await supabase
        .from('homework')
        .select('*')
        .eq('test_id', testId)

      if (taskErr) throw taskErr

      // Pre-fill form
      document.getElementById('subject').value = testData.vak
      document.getElementById('test-name').value = testData.naam_toets
      document.getElementById('test-date').value = testData.datum_toets

      // Restore the planner settings this test was generated with, so
      // editing doesn't silently reset work order / allocation /
      // repetitions / available days back to the form's defaults.
      if (testData.work_order) {
        const wo = document.querySelector(`input[name="workOrder"][value="${testData.work_order}"]`)
        if (wo) wo.checked = true
      }
      if (testData.allocation) {
        const al = document.querySelector(`input[name="allocation"][value="${testData.allocation}"]`)
        if (al) al.checked = true
      }
      if (testData.study_repetitions != null) {
        document.getElementById('study-repetitions').value = testData.study_repetitions
      }
      document.getElementById('study-end-heavy').checked = !!testData.study_end_heavy

      if (testData.weekly_available) {
        WEEKDAYS.forEach(([key]) => {
          const cb = weekdayPicker.querySelector(`input[value="${key}"]`)
          if (cb) cb.checked = testData.weekly_available[key] !== false
        })
      }

      if (Array.isArray(testData.days_off)) {
        daysOff = [...testData.days_off].sort()
        renderDaysOff()
      }

      // Figure out the materials (from all generated tasks).
      // Titles look like "5 woorden leren | §1.4" (see makeItem in
      // planning.js) — extract the topic after the pipe so chunks
      // of the same material collapse into one row.
      function extractTopic(title) {
        const sep = title.indexOf(' | ')
        return sep === -1 ? title : title.slice(sep + 3)
      }
      const materialsMap = new Map()

      for (const task of taskData) {
        if (task.type === 'do' || task.type === 'study') {
          const topic = extractTopic(task.title)
          const key = `${task.kind}|${topic}`
          if (!materialsMap.has(key)) {
            materialsMap.set(key, { topic, kind: task.kind, totalAmount: 0, completedAmount: 0 })
          }
          const mat = materialsMap.get(key)
          mat.totalAmount += task.amount || 0
          if (task.completed_at) {
            mat.completedAmount += task.amount || 0
          }
        }
      }

      // Render materials with remaining amounts
      const materialsArray = Array.from(materialsMap.values())
      if (materialsArray.length > 0) {
        materialsEl.innerHTML = ''
        materialsArray.forEach(mat => {
          const remaining = Math.max(0, mat.totalAmount - mat.completedAmount)
          if (remaining > 0) {
            const row = addMaterialRow()
            row.querySelector('.m-topic').value = mat.topic
            row.querySelector('.m-kind').value = mat.kind
            row.querySelector('.m-amount').value = remaining
            // Trigger change event to update hint
            row.querySelector('.m-kind').dispatchEvent(new Event('change'))
          }
        })
        // If all tasks were completed, we still need at least one row
        if (materialsEl.children.length === 0) {
          addMaterialRow()
        }
      }

      // Check for affected tasks
      const hasOverdue = taskData.some(t => !t.completed_at && t.due_date < isoDate(today))
      const hasIncomplete = materialsArray.some(mat => mat.completedAmount < mat.totalAmount)

      if (hasOverdue || (hasIncomplete && taskData.some(t => t.completed_at))) {
        document.getElementById('recovery-banner').classList.remove('hidden')
      }

      // Only show the reschedule button when we have a specific task to move
      const rescheduleBtn = document.getElementById('recovery-reschedule')
      if (!taskId) {
        rescheduleBtn.style.display = 'none'
      }

      // Reschedule action: move just the clicked task to today
      rescheduleBtn.addEventListener('click', async () => {
        try {
          const { error } = await supabase
            .from('homework')
            .update({ due_date: isoDate(new Date()) })
            .eq('id', taskId)
          if (error) throw error
          window.location.href = 'index.html'
        } catch (err) {
          alert('Kon taak niet verzetten: ' + err.message)
        }
      })

      // Replan action (delete all incomplete tasks and submit the new plan)
      document.getElementById('recovery-replan').addEventListener('click', async () => {
        if (!confirm('Dit verwijdert al je geplande (maar onvoltooide) taken voor deze toets, en genereert een nieuw plan met de resterende stof. Doorgaan?')) return
        document.getElementById('plan-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
      })

    } catch (error) {
      console.error(error)
      alert('Kon de toets niet laden.')
    }
  }
  loadTest()
}
