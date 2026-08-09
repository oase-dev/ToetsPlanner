// -----------------------------------------------------------------
// A simplified JS port of the original Python planning algorithm
// (berekening.py). Given a test's materials and the days a student
// is free to work, it spreads the material evenly across the
// available days.
//
// Kept deliberately simple for now: each material item just gets
// divided evenly across the available days, remainder on day one.
// No time-based scheduling (that needs per-student reading/writing
// speed data, which isn't part of this app yet) and no spaced
// repetition for "study" items — just even division.
// -----------------------------------------------------------------

export class PlanningError extends Error {}

// Hard caps keep a mistyped date or an extra zero from generating an
// impractical number of calendar rows. The UI repeats these limits for fast
// feedback; validation here protects every caller of the planner.
export const MAX_PLANNING_DAYS = 365
export const MAX_MATERIAL_AMOUNT = 10000
export const MAX_TOTAL_MATERIAL = 25000
export const MAX_GENERATED_ITEMS = 2000

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] // matches Date#getDay()

function addDays(date, n) {
  const d = new Date(date)
  d.setDate(d.getDate() + n)
  return d
}

function toIso(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// The material catalogue: every kind the planner understands, plus the
// type every material explicitly declares:
//
//   type   'study' — memorize/review work, repeated recall (e.g.
//                    vocabulary). Matches the calendar's "leren" icon.
//          'do'    — one-off production/consumption work: write it,
//                    read it, solve it once (e.g. an essay,
//                    summarizing a chapter). Matches "doen".
//
// These are internal data keys (stored in the `kind` column and used
// for lookups/comparisons) and are kept in English on purpose — `label`
// is what's actually shown to the user.
//
// Adding a new material kind means adding one entry here; every other
// module (makeItem's use of materialKindType, the add-test form's
// dropdown) reads from this catalogue rather than keeping its own copy.
export const MATERIAL_CATALOG = {
  'words to learn': { label: 'woordjes leren', type: 'study' },
  'problems to solve': { label: 'sommen maken', type: 'do' },
  'words to write': { label: 'woorden schrijven', type: 'do' },
  'pages to read': { label: 'bladzijdes lezen', type: 'do' },
  'pages to summarize': { label: 'bladzijdes samenvatten', type: 'do' },
}

// Kept as a flat list/lookup for existing callers (and it's still the
// natural shape for "loop over every kind" / "look up one label").
export const MATERIAL_KINDS = Object.keys(MATERIAL_CATALOG)

export const MATERIAL_KIND_LABELS_NL = Object.fromEntries(
  Object.entries(MATERIAL_CATALOG).map(([kind, info]) => [kind, info.label])
)

export function materialKindLabel(kind) {
  return MATERIAL_CATALOG[kind]?.label || kind
}

// 'study' or 'do' for a known kind; unrecognized kinds default to 'do'
// (the more common case, and the safer one — no spaced-repetition
// treatment is applied to a kind we don't have data on).
export function materialKindType(kind) {
  return MATERIAL_CATALOG[kind]?.type || 'do'
}

// Dutch labels for the generated item's `type` ('study' | 'do' | 'test'),
// another internal data key kept in English.
export const TYPE_LABELS_NL = {
  study: 'leren',
  do: 'doen',
  test: 'toets',
}

/**
 * @param {Object} test
 * @param {string} test.startDate  'YYYY-MM-DD' — usually today, the day the plan begins
 * @param {string} test.testDate   'YYYY-MM-DD'
 * @param {string} test.testName
 * @param {Record<'sun'|'mon'|'tue'|'wed'|'thu'|'fri'|'sat', boolean>} test.weeklyAvailable
 * @param {string[]} test.daysOff  extra one-off 'YYYY-MM-DD' dates the student is unavailable
 * @param {{topic:string, kind:string, amount:number}[]} test.materials
 * @returns {{ items: {due_date:string, type:'do'|'study'|'test', title:string, kind?:string, amount?:number}[], availableDaysCount: number }}
 */
export function computePlanning(test) {
  const start = new Date(test.startDate + 'T00:00:00')
  const end = new Date(test.testDate + 'T00:00:00')
  const totalDays = Math.round((end - start) / 86400000)

  if (!Number.isFinite(totalDays) || totalDays < 1) {
    throw new PlanningError('De toetsdatum moet na de startdatum liggen.')
  }
  if (totalDays > MAX_PLANNING_DAYS) {
    throw new PlanningError(`De toetsdatum moet binnen ${MAX_PLANNING_DAYS} dagen liggen.`)
  }
  if (!Array.isArray(test.materials) || test.materials.length === 0) {
    throw new PlanningError('Voeg minstens één stofonderdeel toe.')
  }

  let totalMaterial = 0
  for (const material of test.materials) {
    if (!Number.isInteger(material.amount) || material.amount < 1 || material.amount > MAX_MATERIAL_AMOUNT) {
      throw new PlanningError(`Elke hoeveelheid stof moet een heel getal zijn tussen 1 en ${MAX_MATERIAL_AMOUNT}.`)
    }
    totalMaterial += material.amount
  }
  if (totalMaterial > MAX_TOTAL_MATERIAL) {
    throw new PlanningError(`De totale hoeveelheid stof mag niet meer zijn dan ${MAX_TOTAL_MATERIAL}.`)
  }

  const daysOffSet = new Set(test.daysOff || [])

  // Walk every day from start up to (but not including) the test day.
  // A day counts as available unless its weekday is switched off, or
  // it's one of the specific days off. This single pass replaces the
  // original's two separately-offset lists, which is what caused the
  // date-alignment bug described above.
  const availableDays = []
  let cumulativeCapacity = 0
  for (let i = 0; i < totalDays; i++) {
    const day = addDays(start, i)
    const key = DAY_KEYS[day.getDay()]
    const iso = toIso(day)
    const val = test.weeklyAvailable[key]
    if (val && !daysOffSet.has(iso)) {
      const capacity = val === true ? 1 : Number(val)
      cumulativeCapacity += capacity
      availableDays.push({ 
        date: iso, 
        capacity,
        cumulativeCapacity
      })
    }
  }

  if (availableDays.length < 1) {
    throw new PlanningError(`Er zijn geen beschikbare dagen om je voor te bereiden op "${test.testName}".`)
  }

  function makeItem(date, material, amount) {
    return {
      due_date: date,
      type: materialKindType(material.kind),
      title: `${amount} ${materialKindLabel(material.kind)} | ${material.topic}`,
      kind: material.kind,
      amount,
    }
  }

  const items = []

  const studyMaterials = test.materials.filter(m => materialKindType(m.kind) === 'study')
  const doMaterials = test.materials.filter(m => materialKindType(m.kind) === 'do')

  const studyRepetitions = test.studyRepetitions || 1
  const studyEndHeavy = !!test.studyEndHeavy

  // Track 1: Study materials
  const studyDays = availableDays.map((d, i) => {
    const multiplier = studyEndHeavy ? (i + 1) : 1
    return { ...d, capacity: d.capacity * multiplier }
  })

  for (const material of studyMaterials) {
    const totalAmount = material.amount * studyRepetitions
    for (const { date, amount } of splitAcrossDays(totalAmount, studyDays)) {
      items.push(makeItem(date, material, amount))
    }
  }

  const workOrder = test.workOrder || (test.mode === 'sequential' ? 'sequential' : 'parallel')
  const allocation = test.allocation || (test.mode === 'sequential' ? 'time-based' : 'chunk-based')

  // Track 2: Do materials
  if (allocation === 'time-based') {
    const unknownPaceKinds = [...new Set(
      doMaterials.filter(m => m.secondsPerUnit == null).map(m => m.kind)
    )]
    if (unknownPaceKinds.length > 0) {
      throw new PlanningError(
        `Plannen op basis van tijd heeft voor elk stofonderdeel een tijdsinschatting nodig. Gebruik plannen op basis van hoeveelheid voor: ${unknownPaceKinds.map(materialKindLabel).join(', ')}.`
      )
    }
  }

  if (workOrder === 'sequential') {
    const totalWeight = doMaterials.reduce((sum, m) => {
      const weight = allocation === 'time-based' ? m.secondsPerUnit : 1
      return sum + m.amount * weight
    }, 0)

    if (totalWeight > 0) {
      const totalCapacity = availableDays[availableDays.length - 1].cumulativeCapacity
      let currentDayIdx = 0
      let accumulatedWeight = 0

      for (const material of doMaterials) {
        let remainingAmount = material.amount
        const weight = allocation === 'time-based' ? material.secondsPerUnit : 1

        while (remainingAmount > 0) {
          if (currentDayIdx >= availableDays.length) {
            // Ran out of days — pile the rest on the last available day.
            items.push(makeItem(availableDays[availableDays.length - 1].date, material, remainingAmount))
            accumulatedWeight += remainingAmount * weight
            remainingAmount = 0
            break
          }

          const targetCumulativeWeight = totalWeight * (availableDays[currentDayIdx].cumulativeCapacity / totalCapacity)
          const weightNeeded = targetCumulativeWeight - accumulatedWeight

          if (weightNeeded <= 0) {
            currentDayIdx++
            continue
          }

          let units = Math.round(weightNeeded / weight)
          if (units === 0) {
            currentDayIdx++
            continue
          }

          units = Math.min(remainingAmount, units)
          items.push(makeItem(availableDays[currentDayIdx].date, material, units))
          accumulatedWeight += units * weight
          remainingAmount -= units
        }
      }
    }
  } else {
    // parallel
    if (allocation === 'chunk-based') {
      for (const material of doMaterials) {
        for (const { date, amount } of splitAcrossDays(material.amount, availableDays)) {
          items.push(makeItem(date, material, amount))
        }
      }
    } else {
      // parallel + time-based
      const doMatrix = doMaterials.map(m => new Array(availableDays.length).fill(0))
      const dayTimes = new Array(availableDays.length).fill(0)
      const totalCapacity = availableDays[availableDays.length - 1].cumulativeCapacity
      const remainders = [] // { matIdx, weight }
      
      for (let mIdx = 0; mIdx < doMaterials.length; mIdx++) {
        const material = doMaterials[mIdx]
        const weight = material.secondsPerUnit
        
        let allocated = 0
        for (let dIdx = 0; dIdx < availableDays.length; dIdx++) {
          const cap = availableDays[dIdx].capacity
          const exact = material.amount * (cap / totalCapacity)
          const base = Math.floor(exact)
          
          doMatrix[mIdx][dIdx] += base
          dayTimes[dIdx] += base * weight
          allocated += base
        }
        
        const remainder = material.amount - allocated
        for (let i = 0; i < remainder; i++) {
          remainders.push({ matIdx: mIdx, weight })
        }
      }
      
      remainders.sort((a, b) => b.weight - a.weight)
      
      for (const r of remainders) {
        let minIdx = 0
        let minRatio = dayTimes[0] / availableDays[0].capacity
        for (let i = 1; i < availableDays.length; i++) {
          const ratio = dayTimes[i] / availableDays[i].capacity
          if (ratio < minRatio) {
            minRatio = ratio
            minIdx = i
          }
        }
        doMatrix[r.matIdx][minIdx] += 1
        dayTimes[minIdx] += r.weight
      }
      
      for (let mIdx = 0; mIdx < doMaterials.length; mIdx++) {
        for (let dIdx = 0; dIdx < availableDays.length; dIdx++) {
          const amount = doMatrix[mIdx][dIdx]
          if (amount > 0) {
            items.push(makeItem(availableDays[dIdx].date, doMaterials[mIdx], amount))
          }
        }
      }
    }
  }

  // The test day itself always gets its own marker.
  items.push({
    due_date: test.testDate,
    type: 'test',
    title: `Toets: ${test.testName}`,
  })

  if (items.length > MAX_GENERATED_ITEMS) {
    throw new PlanningError(`Dit plan zou meer dan ${MAX_GENERATED_ITEMS} taken aanmaken. Verklein de omvang of verkort het plan.`)
  }

  return { items, availableDaysCount: availableDays.length }
}

// Builds the RPC name + params for saving a plan, for both create and
// edit. Both modes persist the test row and its generated tasks through
// a single database transaction (create_test_plan / update_test_plan
// in supabase-setup.sql), so there is no separate update/delete/insert
// sequence on the client that could fail halfway and leave the test and
// its tasks out of sync — either everything is saved, or nothing is.
// Keeping this in one place also guarantees create and edit send the
// same shape of data with the same validation guarantees.
//
// @param {string|null|undefined} testId  Falsy for create mode.
// @param {Object} params
// @param {string} params.subject
// @param {string} params.testName
// @param {string} params.testDate
// @param {{title:string, due_date:string, type:string, kind?:string, amount?:number, estimated_minutes?:number}[]} params.items
// @param {string} params.workOrder
// @param {string} params.allocation
// @param {number} params.studyRepetitions
// @param {boolean} params.studyEndHeavy
// @param {Record<string, boolean>} params.weeklyAvailable
// @param {string[]} params.daysOff
// @returns {{ rpcName: 'create_test_plan'|'update_test_plan', rpcParams: Object }}
export function buildPlanSaveRequest(testId, params) {
  const {
    subject, testName, testDate, items,
    workOrder, allocation, studyRepetitions, studyEndHeavy,
    weeklyAvailable, daysOff,
  } = params

  const rpcItems = items.map(item => ({
    title: item.title,
    due_date: item.due_date,
    type: item.type,
    kind: item.kind || null,
    amount: item.amount ?? null,
    estimated_minutes: item.estimated_minutes ?? null,
  }))

  const rpcParams = {
    p_subject: subject,
    p_test_name: testName,
    p_test_date: testDate,
    p_items: rpcItems,
    p_work_order: workOrder,
    p_allocation: allocation,
    p_study_repetitions: studyRepetitions,
    p_study_end_heavy: studyEndHeavy,
    p_weekly_available: weeklyAvailable,
    p_days_off: daysOff,
  }

  if (testId) {
    return { rpcName: 'update_test_plan', rpcParams: { p_test_id: testId, ...rpcParams } }
  }
  return { rpcName: 'create_test_plan', rpcParams }
}

/**
 * Spreads `amount` units across `days` as evenly as possible.
 * The remainder from integer division goes on the first day.
 *
 * If there's less material than available days, not every day can
 * get a whole unit — rather than erroring (as the original did),
 * this just gives 1 unit/day across the first `amount` days.
 */
function splitAcrossDays(amount, days) {
  const totalCapacity = days.reduce((sum, d) => sum + d.capacity, 0)
  if (totalCapacity === 0) return []

  let allocated = 0
  const allocations = days.map((d, i) => {
    const exact = amount * (d.capacity / totalCapacity)
    const base = Math.floor(exact)
    allocated += base
    return { index: i, date: d.date, amount: base, fraction: exact - base, capacity: d.capacity }
  })

  let remainder = amount - allocated
  // Sort by fraction descending, if tied, by capacity descending, then by original order
  const sortedIndices = allocations
    .map((a, i) => i)
    .sort((i, j) => {
      const diff = allocations[j].fraction - allocations[i].fraction
      if (Math.abs(diff) > 1e-9) return diff
      const capDiff = allocations[j].capacity - allocations[i].capacity
      if (capDiff !== 0) return capDiff
      return i - j
    })

  for (let k = 0; k < remainder; k++) {
    allocations[sortedIndices[k]].amount += 1
  }

  return allocations
    .filter(a => a.amount > 0)
    .map(a => ({ date: a.date, amount: a.amount }))
}
