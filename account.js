// Account page script for account.html: shows the signed-in user's
// info, their timing-history corrections, data export, and account
// deletion.
//
// Pulled out of account.html's inline <script type="module"> into its
// own file (same reasoning as calendar.js/plan.js/login.js: keeps the
// page's Content-Security-Policy from needing a per-page inline-script
// hash) -- no behavior change from the inline version.

import { supabase, requireAuth, formatDMY, initThemeToggle } from './app.js'
import { materialKindLabel } from './planning.js'

initThemeToggle()

const user = await requireAuth()
const timeSampleList = document.getElementById('time-sample-list')
const downloadButton = document.getElementById('download-data')
const downloadStatus = document.getElementById('download-status')
if (user) {
  document.getElementById('email').textContent = user.email
  document.getElementById('joined').textContent = formatDMY(new Date(user.created_at))
}

function minutesPerUnit(seconds) {
  return Math.round((Number(seconds) / 60) * 10) / 10
}

function csvCell(value) {
  const normalized = String(value ?? '')
  return `"${normalized.replace(/"/g, '""')}"`
}

function obfuscateRecord(record) {
  const entries = Object.entries(record).sort(([a], [b]) => a.localeCompare(b))
  return entries.reduce((masked, [, value], index) => {
    masked[`veld_${index + 1}`] = value
    return masked
  }, {})
}

async function fetchAllRows(tableName) {
  const pageSize = 1000
  const rows = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(tableName)
      .select('*')
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1)
    if (error) throw error
    rows.push(...data)
    if (data.length < pageSize) break
  }
  return rows
}

async function downloadPortableData() {
  downloadButton.disabled = true
  downloadStatus.textContent = 'Gegevens worden verzameld…'
  try {
    const [tests, homework, timeSamples] = await Promise.all([
      fetchAllRows('tests'),
      fetchAllRows('homework'),
      fetchAllRows('time_samples'),
    ])

    const groups = [
      { id: 'groep_1', rows: [{ email: user.email, aangemaakt_op: user.created_at }] },
      { id: 'groep_2', rows: tests },
      { id: 'groep_3', rows: homework },
      { id: 'groep_4', rows: timeSamples },
    ]

    const lines = ['segment,record,payload']
    for (const group of groups) {
      group.rows.forEach((row, index) => {
        lines.push([
          csvCell(group.id),
          csvCell(index + 1),
          csvCell(JSON.stringify(obfuscateRecord(row))),
        ].join(','))
      })
    }

    const file = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `toetsplanner-gegevens-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    downloadStatus.textContent = 'Download gestart.'
  } catch (error) {
    downloadStatus.textContent = `Kon gegevens niet exporteren: ${error.message || 'Probeer het opnieuw.'}`
  } finally {
    downloadButton.disabled = false
  }
}

async function loadTimeSamples() {
  try {
    const { data, error } = await supabase
      .from('time_samples')
      .select('id, subject, kind, seconds_per_unit, created_at')
      .order('created_at', { ascending: false })
    if (error) throw error

    timeSampleList.replaceChildren()
    if (data.length === 0) {
      timeSampleList.textContent = 'Nog geen tijdsmetingen.'
      return
    }

    for (const sample of data) {
      const row = document.createElement('div')
      row.className = 'time-sample-row'

      const summary = document.createElement('p')
      summary.className = 'time-sample-summary'
      summary.textContent = `${sample.subject} · ${materialKindLabel(sample.kind)} · geregistreerd op ${formatDMY(new Date(sample.created_at))}`

      const controls = document.createElement('div')
      controls.className = 'time-sample-controls'
      const label = document.createElement('label')
      label.textContent = 'Minuten per eenheid'
      const input = document.createElement('input')
      input.type = 'number'
      input.min = '0.1'
      input.max = '600'
      input.step = '0.1'
      input.value = String(minutesPerUnit(sample.seconds_per_unit))
      input.dataset.sampleInput = sample.id
      input.setAttribute('aria-label', `Minuten per eenheid voor ${sample.subject}, ${materialKindLabel(sample.kind)}`)
      label.appendChild(input)

      const save = document.createElement('button')
      save.type = 'button'
      save.className = 'btn-secondary'
      save.dataset.action = 'save-sample'
      save.dataset.id = sample.id
      save.textContent = 'Correctie opslaan'

      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'btn-danger btn-danger-outline'
      remove.dataset.action = 'delete-sample'
      remove.dataset.id = sample.id
      remove.textContent = 'Verwijderen'

      controls.append(label, save, remove)
      row.append(summary, controls)
      timeSampleList.appendChild(row)
    }
  } catch (error) {
    timeSampleList.textContent = `Kon tijdsmetingen niet laden: ${error.message || 'Probeer het opnieuw.'}`
  }
}

timeSampleList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const sampleId = button.dataset.id
  button.disabled = true
  try {
    if (button.dataset.action === 'delete-sample') {
      if (!confirm('Deze tijdsmeting verwijderen? Dit kan niet ongedaan worden gemaakt.')) return
      const { error } = await supabase.from('time_samples').delete().eq('id', sampleId)
      if (error) throw error
    } else {
      const input = timeSampleList.querySelector(`input[data-sample-input="${sampleId}"]`)
      const minutes = Number(input.value)
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 600) {
        throw new Error('Minuten per eenheid moet tussen 0,1 en 600 liggen.')
      }
      const { error } = await supabase
        .from('time_samples')
        .update({ seconds_per_unit: minutes * 60 })
        .eq('id', sampleId)
      if (error) throw error
    }
    await loadTimeSamples()
  } catch (error) {
    alert(`Kon tijdsmeting niet bijwerken: ${error.message || 'Probeer het opnieuw.'}`)
  } finally {
    button.disabled = false
  }
})

loadTimeSamples()

document.getElementById('logout').addEventListener('click', async () => {
  await supabase.auth.signOut()
  window.location.href = 'login.html'
})

downloadButton.addEventListener('click', downloadPortableData)

document.getElementById('delete-account').addEventListener('click', async () => {
  if (!confirm('Je account en alle bijbehorende gegevens permanent verwijderen? Dit kan niet ongedaan worden gemaakt.')) return
  const button = document.getElementById('delete-account')
  button.disabled = true
  try {
    const { error } = await supabase.rpc('delete_my_account')
    if (error) throw error
    await supabase.auth.signOut()
    window.location.href = 'login.html'
  } catch (error) {
    alert(`Kon account niet verwijderen: ${error.message || 'Probeer het opnieuw.'}`)
    button.disabled = false
  }
})
