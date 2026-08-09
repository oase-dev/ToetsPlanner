import { supabase, requireAuth, subjectColor, isoDate, formatShortDay, formatLongDay, formatMonthYear, daysSinceMonday, normalizeSubject, initThemeToggle } from './app.js'
import { recordActualTime } from './estimates.js'
import { TYPE_LABELS_NL } from './planning.js'

initThemeToggle()

const user = await requireAuth()
if (!user) throw new Error('redirecting to login')

// ------------------------------------------------------------------
// State
// ------------------------------------------------------------------
let view = 'day'          // 'day' | 'week' | 'month'
let anchor = startOfDay(new Date())  // the date currently in focus

// Indexed once per load, not recomputed on every render/click. A
// student's own homework realistically stays in the hundreds of rows
// because RLS already scopes this query to just their data,
// so this isn't solving a scale problem so much as just avoiding
// repeated array scans for the same lookups.
let itemsById = new Map()      // id -> item, for O(1) checkbox lookups
let itemsByDate = new Map()    // 'YYYY-MM-DD' -> items due that day, pre-sorted
let knownSubjects = []         // unique subjects, for the add-homework autocomplete

const viewEl = document.getElementById('calendar-view')
const rangeLabel = document.getElementById('range-label')

// ------------------------------------------------------------------
// Data
// ------------------------------------------------------------------
async function loadHomework() {
  let data
  try {
    const result = await supabase
      .from('homework')
      .select('*')
      .order('due_date', { ascending: true })
    if (result.error) throw result.error
    data = result.data || []
  } catch (error) {
    viewEl.innerHTML = `<p class="agenda-empty">Kon huiswerk niet laden: ${escapeHtml(error.message || 'Probeer het opnieuw.')}</p>`
    return
  }

  itemsById = new Map(data.map(item => [item.id, item]))

  itemsByDate = new Map()
  for (const item of data) {
    if (!itemsByDate.has(item.due_date)) itemsByDate.set(item.due_date, [])
    itemsByDate.get(item.due_date).push(item)
  }
  for (const dayItems of itemsByDate.values()) {
    dayItems.sort((a, b) => (a.due_time || '99:99').localeCompare(b.due_time || '99:99'))
  }

  knownSubjects = [...new Set(data.map(i => normalizeSubject(i.subject)))].filter(Boolean)

  updateRecoveryBanner(data)
  render()
}

// ------------------------------------------------------------------
// "Aanpassing nodig" banner: surfaces tests with overdue, unfinished
// planner tasks so a student notices without having to open every
// test individually. Mirrors the recovery flow in plan.html, but this
// view is read-only — it just links into plan.html?test_id=... for
// the actual reschedule/replan actions.
// ------------------------------------------------------------------
const recoveryBanner = document.getElementById('calendar-recovery-banner')
const recoveryMessage = document.getElementById('calendar-recovery-message')
const recoveryLinks = document.getElementById('calendar-recovery-links')

function updateRecoveryBanner(data) {
  if (!recoveryBanner) return
  const todayIso = isoDate(new Date())

  // Only planner-generated 'do'/'study' tasks represent schedulable
  // material; the 'test' marker row itself isn't "work" that can fall behind.
  const overdueByTest = new Map()
  for (const item of data) {
    if (!item.test_id) continue
    if (item.type !== 'do' && item.type !== 'study') continue
    if (item.completed_at) continue
    if (item.due_date >= todayIso) continue
    if (!overdueByTest.has(item.test_id)) overdueByTest.set(item.test_id, { count: 0, subject: item.subject })
    overdueByTest.get(item.test_id).count++
  }

  if (overdueByTest.size === 0) {
    recoveryBanner.classList.add('hidden')
    return
  }

  const totalOverdue = [...overdueByTest.values()].reduce((sum, t) => sum + t.count, 0)
  recoveryMessage.textContent = `Je hebt ${totalOverdue} gemiste taak${totalOverdue === 1 ? '' : 'en'} voor ${overdueByTest.size} toets${overdueByTest.size === 1 ? '' : 'en'}. Pas het plan aan zodat de resterende stof weer haalbaar is.`
  recoveryLinks.innerHTML = [...overdueByTest.entries()].map(([testId, info]) =>
    `<a class="btn-secondary" style="text-decoration:none; display:inline-block;" href="plan.html?test_id=${testId}">${escapeHtml(info.subject)} (${info.count})</a>`
  ).join('')
  recoveryBanner.classList.remove('hidden')
}

function itemsOnDate(date) {
  return itemsByDate.get(isoDate(date)) || []
}

// ------------------------------------------------------------------
// Rendering
// ------------------------------------------------------------------
function render() {
  if (view === 'month') renderMonth()
  else if (view === 'week') renderWeek()
  else renderDay()
}

function renderMonth() {
  const year = anchor.getFullYear()
  const month = anchor.getMonth()
  rangeLabel.textContent = formatMonthYear(anchor)

  const firstOfMonth = new Date(year, month, 1, 12, 0, 0)
  const gridStart = new Date(firstOfMonth)
  gridStart.setDate(gridStart.getDate() - daysSinceMonday(firstOfMonth)) // back up to Monday

  const weekdayLabels = ['Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za', 'Zo']
    .map(d => `<div class="weekday-label">${d}</div>`).join('')

  let cells = ''
  const cursor = new Date(gridStart)
  for (let i = 0; i < 42; i++) {
    const inMonth = cursor.getMonth() === month
    const isToday = isSameDay(cursor, new Date())
    const dayItems = itemsOnDate(cursor)
    const shown = dayItems.slice(0, 3)
    const extra = dayItems.length - shown.length

    cells += `
      <div class="day-cell ${isToday ? 'today' : ''} ${inMonth ? '' : 'outside'}">
        <div class="day-number">${cursor.getDate()}</div>
        ${shown.map(hwTab).join('')}
        ${extra > 0 ? `<div class="agenda-empty">+${extra} meer</div>` : ''}
      </div>`
    cursor.setDate(cursor.getDate() + 1)
  }

  viewEl.innerHTML = `<div class="month-grid">${weekdayLabels}${cells}</div>`
}

function renderWeek() {
  const weekStart = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 12, 0, 0)
  weekStart.setDate(weekStart.getDate() - daysSinceMonday(weekStart))
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)

  rangeLabel.textContent = `${formatShortDay(weekStart)} – ${formatShortDay(weekEnd)}, ${weekEnd.getFullYear()}`

  let html = ''
  const cursor = new Date(weekStart)
  for (let i = 0; i < 7; i++) {
    html += agendaDayBlock(cursor)
    cursor.setDate(cursor.getDate() + 1)
  }
  viewEl.innerHTML = html
}

function renderDay() {
  rangeLabel.textContent = formatLongDay(anchor)
  viewEl.innerHTML = agendaDayBlock(anchor)
}

function agendaDayBlock(date) {
  const dayItems = itemsOnDate(date)
  return `
    <div class="agenda-day ${isSameDay(date, new Date()) ? 'today' : ''}">
      <h3>${formatShortDay(date)}</h3>
      ${dayItems.length === 0
      ? '<p class="agenda-empty">Niets gepland</p>'
      : dayItems.map(agendaItem).join('')}
    </div>`
}

function hwTab(item) {
  const checkbox = item.type !== 'test'
    ? `<input type="checkbox" class="task-check" data-id="${item.id}" aria-label="${escapeHtml(item.completed_at ? `Markeer ${item.title} als niet klaar` : `Markeer ${item.title} als klaar`)}" ${item.completed_at ? 'checked' : ''}>`
    : ''
  return `
    <div class="hw-tab ${item.type} ${item.completed_at ? 'done' : ''}" style="background:${subjectColor(item.subject)}" title="${escapeHtml(item.title)}" data-id="${item.id}">
      ${checkbox}<span class="hw-tab-label" data-id="${item.id}">${TYPE_ICON[item.type] || ''} ${escapeHtml(item.title)}</span>
    </div>`
}

const TYPE_ICON = { test: '📝', study: '📚', do: '✏️' }

function formatShortTime(minutes) {
  const mins = Math.round(minutes)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h === 0) return `${m}min`
  if (m === 0) return `${h}u`
  return `${h}u ${m}min`
}

function timeLabel(item) {
  if (item.actual_minutes != null) return ` · ${formatShortTime(item.actual_minutes)}`
  if (item.estimated_minutes != null) return ` · ~${formatShortTime(item.estimated_minutes)}`
  return ''
}

function agendaItem(item) {
  const checkbox = item.type !== 'test'
    ? `<input type="checkbox" class="task-check" data-id="${item.id}" aria-label="${escapeHtml(item.completed_at ? `Markeer ${item.title} als niet klaar` : `Markeer ${item.title} als klaar`)}" ${item.completed_at ? 'checked' : ''}>`
    : `<span class="checkbox-spacer"></span>`
  return `
    <div class="agenda-item ${item.completed_at ? 'done' : ''}" data-id="${item.id}">
      ${checkbox}
      <span class="subject-chip" style="background:${subjectColor(item.subject)}"></span>
      <span class="time">${item.due_time ? item.due_time.slice(0, 5) : ''}</span>
      <span class="agenda-item-label" data-id="${item.id}">${escapeHtml(item.subject)}: ${escapeHtml(item.title)} ${TYPE_ICON[item.type] || ''}${timeLabel(item)}</span>
    </div>`
}

// Small lookup table beats creating a DOM node just to escape text.
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, ch => HTML_ESCAPES[ch])
}

// ------------------------------------------------------------------
// Navigation & view toggle
// ------------------------------------------------------------------
document.getElementById('prev').addEventListener('click', () => shift(-1))
document.getElementById('next').addEventListener('click', () => shift(1))
document.getElementById('today').addEventListener('click', () => { anchor = startOfDay(new Date()); render() })

const viewToggleButtons = document.querySelectorAll('.view-toggle button')
viewToggleButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    view = btn.dataset.view
    viewToggleButtons.forEach(b => b.classList.toggle('active', b === btn))
    render()
  })
})

function shift(dir) {
  if (view === 'month') anchor.setMonth(anchor.getMonth() + dir)
  else if (view === 'week') anchor.setDate(anchor.getDate() + dir * 7)
  else anchor.setDate(anchor.getDate() + dir)
  anchor = startOfDay(anchor)
  render()
}

function startOfDay(d) { const c = new Date(d); c.setHours(0, 0, 0, 0); return c }
function isSameDay(a, b) { return isoDate(a) === isoDate(b) }

// ------------------------------------------------------------------
// Marking tasks done, with an optional "how long did this take?"
// prompt for planner-generated tasks (so the estimator can learn).
// ------------------------------------------------------------------
let pendingItem = null
const completeBackdrop = document.getElementById('complete-modal-backdrop')
const completeForm = document.getElementById('complete-form')
const completeTitle = document.getElementById('complete-modal-title')
const completeEstimate = document.getElementById('complete-modal-estimate')
const actualMinutesInput = document.getElementById('actual-minutes')
const actualMinutesLabel = document.getElementById('actual-minutes-label')
const skipTimeBtn = document.getElementById('skip-time')
const completeSaveBtn = completeForm.querySelector('button[type="submit"]')

// Checkboxes are re-created on every render(), so we listen once on
// the container and figure out what was clicked, rather than
// re-attaching a listener to every checkbox each time.
viewEl.addEventListener('click', (e) => {
  // Checkbox clicks: toggle completion (existing behavior)
  const checkbox = e.target.closest('.task-check')
  if (checkbox) {
    e.preventDefault() // we control the checked state via re-render, not the native click
    const item = itemsById.get(checkbox.dataset.id)
    if (!item) return
    if (item.completed_at) markIncomplete(item)
    else openCompleteModal(item)
    return
  }

  // Label clicks: open edit or detail modal
  const label = e.target.closest('.hw-tab-label, .agenda-item-label')
  if (label) {
    const item = itemsById.get(label.dataset.id)
    if (!item) return
    // Quick-add items (no test_id) → open the add/edit modal pre-filled
    if (!item.test_id) openEditModal(item)
    // Planner-generated items → open the read-only detail modal
    else openDetailModal(item)
  }
})

function openCompleteModal(item) {
  pendingItem = item
  completeTitle.textContent = `Markeer als klaar: ${item.title}`
  const canLogTime = Boolean(item.kind)
  actualMinutesLabel.style.display = canLogTime ? '' : 'none'
  actualMinutesInput.style.display = canLogTime ? '' : 'none'
  skipTimeBtn.style.display = canLogTime ? '' : 'none'
  completeEstimate.textContent = item.estimated_minutes != null
    ? `Geschat: ongeveer ${Math.round(item.estimated_minutes * 10) / 10} minuten.`
    : ''
  actualMinutesInput.value = ''
  completeBackdrop.classList.remove('hidden')
}

function closeCompleteModal() {
  completeBackdrop.classList.add('hidden')
  pendingItem = null
}

completeBackdrop.addEventListener('click', e => { if (e.target === completeBackdrop) closeCompleteModal() })
skipTimeBtn.addEventListener('click', () => finishComplete(null))

completeForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  const val = actualMinutesInput.value
  await finishComplete(val ? parseFloat(val) : null)
})

async function finishComplete(actualMinutes) {
  if (!pendingItem) return
  const item = pendingItem

  // Guards against a double-click firing this twice while the first
  // request is still in flight, which would otherwise be a race
  // between two "mark done" updates (harmless here, but the second
  // recordActualTime call would double-count the same completion).
  completeSaveBtn.disabled = true
  skipTimeBtn.disabled = true
  try {
    const { error } = await supabase
      .from('homework')
      .update({ completed_at: new Date().toISOString(), actual_minutes: actualMinutes })
      .eq('id', item.id)
    if (error) throw error

    // Completion has been saved even if estimator maintenance fails. Surface
    // that separately so the student knows their answer was not learned.
    let timeTrackingError = null
    if (actualMinutes != null && item.kind) {
      try {
        await recordActualTime(item.kind, item.subject, item.amount, actualMinutes)
      } catch (error) {
        timeTrackingError = error
      }
    }

    closeCompleteModal()
    await loadHomework()
    if (timeTrackingError) {
      alert(`Taak gemarkeerd als klaar, maar we konden je tijdsinschatting niet bijwerken: ${timeTrackingError.message}`)
    }
  } catch (error) {
    alert(`Kon niet opslaan: ${error.message || 'Probeer het opnieuw.'}`)
  } finally {
    completeSaveBtn.disabled = false
    skipTimeBtn.disabled = false
  }
}

async function markIncomplete(item) {
  try {
    const { error } = await supabase
      .from('homework')
      .update({ completed_at: null, actual_minutes: null })
      .eq('id', item.id)
    if (error) throw error
    await loadHomework()
  } catch (error) {
    alert(`Kon niet bijwerken: ${error.message || 'Probeer het opnieuw.'}`)
  }
}

// ------------------------------------------------------------------
// Add / Edit homework modal
// ------------------------------------------------------------------
const backdrop = document.getElementById('modal-backdrop')
const form = document.getElementById('hw-form')
const hwSaveBtn = document.getElementById('hw-save-btn')
const hwModalTitle = document.getElementById('hw-modal-title')
const hwDeleteBtn = document.getElementById('hw-delete')
let editingItemId = null // null = insert mode, uuid = update mode

function openAddModal() {
  editingItemId = null
  form.reset()
  hwModalTitle.textContent = 'Huiswerk of toets toevoegen'
  hwSaveBtn.textContent = 'Opslaan'
  hwDeleteBtn.style.display = 'none'
  document.getElementById('due-date').value = isoDate(anchor)
  populateSubjectSuggestions()
  backdrop.classList.remove('hidden')
}

function openEditModal(item) {
  editingItemId = item.id
  hwModalTitle.textContent = item.type === 'test' ? 'Toets bewerken' : 'Huiswerk bewerken'
  hwSaveBtn.textContent = 'Bijwerken'
  hwDeleteBtn.style.display = ''

  // Pre-fill the form with the item's current values
  document.getElementById('subject').value = item.subject
  document.getElementById('title').value = item.title
  document.getElementById('description').value = item.description || ''
  document.getElementById('due-date').value = item.due_date
  document.getElementById('due-time').value = item.due_time ? item.due_time.slice(0, 5) : ''
  form.type.value = item.type

  populateSubjectSuggestions()
  backdrop.classList.remove('hidden')
}

document.getElementById('open-add').addEventListener('click', openAddModal)

function closeHwModal() {
  backdrop.classList.add('hidden')
  editingItemId = null
}

document.getElementById('cancel-add').addEventListener('click', closeHwModal)
backdrop.addEventListener('click', e => { if (e.target === backdrop) closeHwModal() })

function populateSubjectSuggestions() {
  document.getElementById('subject-list').innerHTML =
    knownSubjects.map(s => `<option value="${escapeHtml(s)}">`).join('')
}

// Delete button inside the add/edit modal (only visible in edit mode)
hwDeleteBtn.addEventListener('click', async () => {
  if (!editingItemId) return
  if (!confirm('Dit item verwijderen?')) return
  hwDeleteBtn.disabled = true
  try {
    const { error } = await supabase.from('homework').delete().eq('id', editingItemId)
    if (error) throw error
    closeHwModal()
    await loadHomework()
  } catch (error) {
    alert(`Kon niet verwijderen: ${error.message || 'Probeer het opnieuw.'}`)
  } finally {
    hwDeleteBtn.disabled = false
  }
})

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  hwSaveBtn.disabled = true // avoid duplicate rows from a double-click/tap

  const payload = {
    subject: normalizeSubject(document.getElementById('subject').value),
    title: document.getElementById('title').value.trim(),
    description: document.getElementById('description').value.trim() || null,
    due_date: document.getElementById('due-date').value,
    due_time: document.getElementById('due-time').value || null,
    type: form.type.value,
  }

  try {
    if (!payload.subject) throw new Error('Vul een vak in.')
    let error
    if (editingItemId) {
      // Update existing item
      ; ({ error } = await supabase.from('homework').update(payload).eq('id', editingItemId))
    } else {
      // Insert new item
      ; ({ error } = await supabase.from('homework').insert({ user_id: user.id, ...payload }))
    }
    if (error) throw error
    closeHwModal()
    await loadHomework()
  } catch (error) {
    alert(`Kon niet opslaan: ${error.message || 'Probeer het opnieuw.'}`)
  } finally {
    hwSaveBtn.disabled = false
  }
})

// ------------------------------------------------------------------
// Detail modal for planner-generated items
// ------------------------------------------------------------------
const detailBackdrop = document.getElementById('detail-modal-backdrop')
const detailTitle = document.getElementById('detail-modal-title')
const detailInfo = document.getElementById('detail-modal-info')
const detailDeleteTaskBtn = document.getElementById('detail-delete-task')
const detailDeleteTestBtn = document.getElementById('detail-delete-test')
const detailCloseBtn = document.getElementById('detail-close')
let detailItem = null

function openDetailModal(item) {
  detailItem = item
  detailTitle.textContent = item.title
  const parts = [`Vak: ${item.subject}`, `Type: ${TYPE_LABELS_NL[item.type] || item.type}`]
  if (item.estimated_minutes != null) parts.push(`Geschat: ~${item.estimated_minutes} min`)
  if (item.actual_minutes != null) parts.push(`Werkelijk: ${item.actual_minutes} min`)
  if (item.due_time) parts.push(`Tijd: ${item.due_time.slice(0, 5)}`)
  detailInfo.textContent = parts.join(' · ')

  detailDeleteTestBtn.style.display = item.test_id ? '' : 'none'
  const editPlanBtn = document.getElementById('detail-edit-plan')
  if (editPlanBtn) {
    editPlanBtn.style.display = item.test_id ? '' : 'none'
    editPlanBtn.onclick = () => {
      window.location.href = `plan.html?test_id=${item.test_id}&task_id=${item.id}`
    }
  }
  detailBackdrop.classList.remove('hidden')
}

function closeDetailModal() {
  detailBackdrop.classList.add('hidden')
  detailItem = null
}

detailCloseBtn.addEventListener('click', closeDetailModal)
detailBackdrop.addEventListener('click', e => { if (e.target === detailBackdrop) closeDetailModal() })

detailDeleteTaskBtn.addEventListener('click', async () => {
  if (!detailItem) return
  if (!confirm('Deze taak verwijderen?')) return
  detailDeleteTaskBtn.disabled = true
  try {
    const { error } = await supabase.from('homework').delete().eq('id', detailItem.id)
    if (error) throw error
    closeDetailModal()
    await loadHomework()
  } catch (error) {
    alert(`Kon niet verwijderen: ${error.message || 'Probeer het opnieuw.'}`)
  } finally {
    detailDeleteTaskBtn.disabled = false
  }
})

detailDeleteTestBtn.addEventListener('click', async () => {
  if (!detailItem || !detailItem.test_id) return
  if (!confirm('Deze hele toets en ALLE bijbehorende taken verwijderen? Dit kan niet ongedaan worden gemaakt.')) return
  detailDeleteTestBtn.disabled = true
  try {
    // Deleting the test row cascades to all homework rows linked via test_id
    const { error } = await supabase.from('tests').delete().eq('id', detailItem.test_id)
    if (error) throw error
    closeDetailModal()
    await loadHomework()
  } catch (error) {
    alert(`Kon de toets niet verwijderen: ${error.message || 'Probeer het opnieuw.'}`)
  } finally {
    detailDeleteTestBtn.disabled = false
  }
})

// ------------------------------------------------------------------
// Boot
// ------------------------------------------------------------------
loadHomework()
