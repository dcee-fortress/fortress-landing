import { getGroveItem, removeGroveItem, setGroveItem } from "@/lib/groveClientStore"
import { resolveMonthlyFiles, shouldShowMonthlyFile } from "@/lib/periodFiles"
import { getCustomProjectFiles } from "@/lib/projectRegistry"
import { buildCarriedOverRows, isUntouchedRegister } from "@/lib/registerCarryOver"
import { markSharedStorageLocalWrite } from "@/lib/sharedStorageGuard"

function monthlyFilesForProject(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const base = getCustomProjectFiles(projectId)?.monthly ?? []
  return resolveMonthlyFiles(projectId, base).filter((file) => shouldShowMonthlyFile(projectId, file))
}

const PROJECTS_REGISTRY_KEY = "grove-projects-registry"

export const PLANT_OPERATOR_REGISTER_STORAGE_KEY = "grove-plant-operator-registers"

const IDENTITY_FIELDS = ["supplier", "plant", "plantNumber", "operatorName"]

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

export function parseMonthId(monthId) {
  const [year, month] = monthId.split("-").map(Number)
  return { year, month }
}

export function getMonthRegisterMeta(monthId) {
  const { year, month } = parseMonthId(monthId)
  const daysInMonth = new Date(year, month, 0).getDate()
  const monthName = `${MONTHS[month - 1]} ${year}`

  return { year, month, daysInMonth, monthName }
}

function readStore() {
  if (typeof window === "undefined") return {}

  try {
    const raw = getGroveItem(PLANT_OPERATOR_REGISTER_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function writeStore(store) {
  if (typeof window === "undefined") return Promise.resolve()

  const serialized = JSON.stringify(store)
  setGroveItem(PLANT_OPERATOR_REGISTER_STORAGE_KEY, serialized)
  markSharedStorageLocalWrite(PLANT_OPERATOR_REGISTER_STORAGE_KEY)

  // Notify immediately so deletes/edits refresh equipment + site report before Postgres returns.
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("grove-shared-storage-change"))
  }

  // Force a live replace flush so local deletes/de-clones appear on Rodcroft immediately.
  return import("@/lib/saveToPostgres").then(({ writeGroveJson }) =>
    writeGroveJson(PLANT_OPERATOR_REGISTER_STORAGE_KEY, store, {
      replace: true,
      awaitFlush: true,
    })
  )
}

/** Collapse duplicate people (same supplier/plant/number/name) into one row. */
function dedupeRegisterRowsByIdentity(rows) {
  const list = Array.isArray(rows) ? rows : []
  const byKey = new Map()
  const blanks = []

  for (const row of list) {
    if (!row) continue
    if (!rowHasIdentity(row)) {
      blanks.push(row)
      continue
    }
    const key = identityKey(row)
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, row)
      continue
    }
    // Keep the earliest id; merge attendance ticks so nothing is lost.
    const attendance = { ...(existing.attendance ?? {}) }
    for (const [day, value] of Object.entries(row.attendance ?? {})) {
      if (value !== "present" && value !== "absent") continue
      if (attendance[day] === "present" || attendance[day] === "absent") continue
      attendance[day] = value
    }
    byKey.set(key, { ...existing, attendance })
  }

  return [...byKey.values(), ...blanks]
}

function createEmptyAttendance(daysInMonth) {
  const attendance = {}
  for (let day = 1; day <= daysInMonth; day += 1) {
    attendance[String(day)] = null
  }
  return attendance
}

export function createEmptyRegisterRow(daysInMonth) {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

  return {
    id,
    supplier: "",
    plant: "",
    plantNumber: "",
    operatorName: "",
    attendance: createEmptyAttendance(daysInMonth),
  }
}

export function createEmptyRegister(monthId) {
  const { daysInMonth, monthName } = getMonthRegisterMeta(monthId)

  return {
    monthId,
    monthName,
    daysInMonth,
    rows: [],
    updatedAt: new Date().toISOString(),
  }
}

function normalizeRegisterRow(row, daysInMonth) {
  const id =
    row?.id ||
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)

  return {
    id,
    supplier: row?.supplier ?? "",
    plant: row?.plant ?? "",
    plantNumber: row?.plantNumber ?? "",
    operatorName: row?.operatorName ?? "",
    attendance: {
      ...createEmptyAttendance(daysInMonth),
      ...(row?.attendance ?? {}),
    },
  }
}

/** New month register pre-filled with last month's plant and operators, or null if there is none. */
function createCarriedOverRegister(projectRegisters, monthId) {
  const { daysInMonth } = getMonthRegisterMeta(monthId)
  const carried = buildCarriedOverRows(projectRegisters, monthId, {
    identityFields: IDENTITY_FIELDS,
    daysInMonth,
  })
  if (!carried) return null

  const existing = projectRegisters[monthId] ?? {}
  const removed = new Set(
    Array.isArray(existing.removedIdentityKeys) ? existing.removedIdentityKeys : []
  )

  return {
    ...createEmptyRegister(monthId),
    ...existing,
    rows: dedupeRegisterRowsByIdentity(carried.rows).filter((row) => {
      if (!rowHasIdentity(row)) return true
      return !removed.has(identityKey(row))
    }),
    carriedOverFrom: carried.sourceMonthId,
  }
}

export function getPlantOperatorRegisterData(projectId, monthId) {
  if (typeof window === "undefined") {
    return createEmptyRegister(monthId)
  }

  const store = readStore()
  const projectRegisters = store[projectId] ?? {}
  const existing =
    (isUntouchedRegister(projectRegisters[monthId]) &&
      createCarriedOverRegister(projectRegisters, monthId)) ||
    projectRegisters[monthId]

  if (!existing) {
    return createEmptyRegister(monthId)
  }

  const { daysInMonth, monthName } = getMonthRegisterMeta(monthId)
  const removedIdentityKeys = Array.isArray(existing.removedIdentityKeys)
    ? existing.removedIdentityKeys
    : []
  const removed = new Set(removedIdentityKeys)

  return {
    ...createEmptyRegister(monthId),
    ...existing,
    monthId,
    monthName,
    daysInMonth,
    removedIdentityKeys,
    rows: dedupeRegisterRowsByIdentity(
      (existing.rows ?? []).map((row) => normalizeRegisterRow(row, daysInMonth))
    ).filter((row) => {
      if (!rowHasIdentity(row)) return true
      return !removed.has(identityKey(row))
    }),
  }
}

export function savePlantOperatorRegisterData(projectId, monthId, register) {
  const store = readStore()
  const projectRegisters = { ...(store[projectId] ?? {}) }
  const previous = projectRegisters[monthId]
  const previousRows = Array.isArray(previous?.rows) ? previous.rows : []
  // Incoming rows are source of truth — never resurrect deleted rows by preferring a longer list.
  const nextRows = dedupeRegisterRowsByIdentity(
    Array.isArray(register?.rows) ? register.rows : []
  )

  const previousKeys = previousRows.filter(rowHasIdentity).map((row) => identityKey(row))
  const nextKeys = new Set(nextRows.filter(rowHasIdentity).map((row) => identityKey(row)))
  const newlyRemoved = previousKeys.filter((key) => !nextKeys.has(key))
  const removedIdentityKeys = [
    ...new Set([
      ...(Array.isArray(previous?.removedIdentityKeys) ? previous.removedIdentityKeys : []),
      ...(Array.isArray(register?.removedIdentityKeys) ? register.removedIdentityKeys : []),
      ...newlyRemoved,
    ]),
  ].filter((key) => !nextKeys.has(key))

  projectRegisters[monthId] = {
    ...createEmptyRegister(monthId),
    ...previous,
    ...register,
    monthId,
    rows: nextRows,
    removedIdentityKeys,
    userEdited: true,
    updatedAt: new Date().toISOString(),
  }

  store[projectId] = projectRegisters
  writeStore(store)
}

function blankIdentity(value) {
  const text = String(value ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .trim()
  if (!text || text === "—" || text === "-" || text === "–") return ""
  return text
}

function identityKey(row) {
  return IDENTITY_FIELDS.map((field) => String(row?.[field] ?? "").trim().toLowerCase()).join("|")
}

function registerHasNames(register) {
  return (register?.rows ?? []).some((row) =>
    IDENTITY_FIELDS.some((field) => String(row?.[field] ?? "").trim())
  )
}

/** Daily progress reports keep a copy of each ticked operator row. */
export function collectTickedPlantOperators(reports, monthPrefix) {
  const people = new Map()

  for (const report of reports ?? []) {
    const dayId = String(report?.id ?? "")
    if (!dayId.startsWith(monthPrefix)) continue
    const day = Number(dayId.slice(monthPrefix.length))
    if (!Number.isInteger(day) || day < 1 || day > 31) continue

    const html = String(report?.progressUpdate?.content ?? "")
    const headingAt = html.search(/OPERATOR REGISTER/i)
    if (headingAt < 0) continue
    const tableMatch = html.slice(headingAt).match(/<tbody>([\s\S]*?)<\/tbody>/i)
    if (!tableMatch || !/Attendance/i.test(html.slice(headingAt, headingAt + 1800))) continue

    for (const rowMatch of tableMatch[1].matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
      const cells = [...rowMatch[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) =>
        blankIdentity(cell[1])
      )
      if (cells.length < 5) continue
      const attendance = cells[4].toLowerCase()
      if (attendance !== "present" && attendance !== "absent") continue

      const row = {
        supplier: cells[0],
        plant: cells[1],
        plantNumber: cells[2],
        operatorName: cells[3],
      }
      if (!IDENTITY_FIELDS.some((field) => row[field])) continue

      const key = identityKey(row)
      const existing = people.get(key) ?? {
        ...row,
        attendance: {},
      }
      existing.attendance[String(day)] = attendance
      people.set(key, existing)
    }
  }

  const monthId = monthPrefix.slice(0, 7)
  const meta = getMonthRegisterMeta(monthId)

  return [...people.values()].map((row) => ({
    id: `restored-${identityKey(row).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "operator"}`,
    supplier: row.supplier,
    plant: row.plant,
    plantNumber: row.plantNumber,
    operatorName: row.operatorName,
    attendance: {
      ...createEmptyAttendance(meta.daysInMonth),
      ...row.attendance,
    },
  }))
}

function readDailyProgressReports(projectId) {
  try {
    const raw = getGroveItem(PROJECTS_REGISTRY_KEY)
    const registry = raw ? JSON.parse(raw) : {}
    const reports = registry?.files?.[projectId]?.dailyProgressReports
    return Array.isArray(reports) ? reports : []
  } catch {
    return []
  }
}

function rowHasIdentity(row) {
  return IDENTITY_FIELDS.some((field) => String(row?.[field] ?? "").trim())
}

/**
 * A later month may already have its own operators. Add anyone from the previous
 * month who is not listed yet, with blank attendance waiting to be marked.
 */
function appendMissingIdentities(projectRegisters, monthId) {
  const register = projectRegisters[monthId]
  if (!register) return false
  // After the user edits a month, never re-inject people they removed.
  if (register.userEdited) return false

  const sourceMonthId = Object.keys(projectRegisters)
    .filter((id) => id < monthId)
    .sort()
    .reverse()
    .find((id) => (projectRegisters[id]?.rows ?? []).some((row) => row?.id && rowHasIdentity(row)))
  if (!sourceMonthId) return false

  const removed = new Set(
    Array.isArray(register.removedIdentityKeys) ? register.removedIdentityKeys : []
  )
  const existing = new Set(
    (register.rows ?? []).filter(rowHasIdentity).map((row) => identityKey(row))
  )
  const { daysInMonth } = getMonthRegisterMeta(monthId)
  const extra = []

  for (const row of projectRegisters[sourceMonthId].rows ?? []) {
    if (!row?.id || !rowHasIdentity(row)) continue
    const key = identityKey(row)
    if (existing.has(key) || removed.has(key)) continue
    extra.push({
      id: `${String(row.id).split("--")[0]}--${monthId}`,
      supplier: row.supplier ?? "",
      plant: row.plant ?? "",
      plantNumber: row.plantNumber ?? "",
      operatorName: row.operatorName ?? "",
      attendance: createEmptyAttendance(daysInMonth),
    })
    existing.add(key)
  }

  if (extra.length === 0) return false

  const named = []
  const blank = []
  for (const row of register.rows ?? []) {
    if (rowHasIdentity(row)) named.push(row)
    else blank.push(row)
  }

  projectRegisters[monthId] = {
    ...register,
    rows: [...named, ...extra, ...blank],
    carriedOverFrom: sourceMonthId,
    updatedAt: new Date().toISOString(),
  }
  return true
}

/**
 * September ticks were copied into daily progress reports. Rebuild a wiped month,
 * and add any operator the reports still have who is missing from the saved month.
 * Existing ticks and crosses are left as they were saved.
 */
function restoreTickedSeptemberOperators(projectRegisters, projectId) {
  const monthId = "2026-09"
  const restoredRows = collectTickedPlantOperators(
    readDailyProgressReports(projectId),
    `${monthId}-`
  )
  if (restoredRows.length === 0) return false

  const register = projectRegisters[monthId]
  // Never invent people after the user has edited (deletes / de-clones must stick).
  if (register?.userEdited) {
    if (!registerHasNames(register)) return false
    const rows = [...(register.rows ?? [])]
    const byKey = new Map(rows.filter(rowHasIdentity).map((row) => [identityKey(row), row]))
    let changed = false
    for (const source of restoredRows) {
      const existing = byKey.get(identityKey(source))
      if (!existing) continue
      const attendance = { ...(existing.attendance ?? {}) }
      for (const [day, value] of Object.entries(source.attendance ?? {})) {
        if (value !== "present" && value !== "absent") continue
        if (attendance[day] === "present" || attendance[day] === "absent") continue
        attendance[day] = value
        changed = true
      }
      existing.attendance = attendance
    }
    if (!changed) return false
    projectRegisters[monthId] = {
      ...register,
      rows,
      restoredFrom: "progress-reports",
      updatedAt: new Date().toISOString(),
    }
    return true
  }

  if (!registerHasNames(register)) {
    projectRegisters[monthId] = {
      ...createEmptyRegister(monthId),
      rows: dedupeRegisterRowsByIdentity(restoredRows),
      userEdited: true,
      restoredFrom: "progress-reports",
      updatedAt: new Date().toISOString(),
    }
    return true
  }

  const rows = [...(register.rows ?? [])]
  const removed = new Set(
    Array.isArray(register.removedIdentityKeys) ? register.removedIdentityKeys : []
  )
  const byKey = new Map(rows.filter(rowHasIdentity).map((row) => [identityKey(row), row]))
  let changed = false

  for (const source of restoredRows) {
    const key = identityKey(source)
    if (removed.has(key)) continue
    const existing = byKey.get(key)
    if (!existing) {
      rows.push(source)
      byKey.set(key, source)
      changed = true
      continue
    }

    const attendance = { ...(existing.attendance ?? {}) }
    for (const [day, value] of Object.entries(source.attendance ?? {})) {
      if (value !== "present" && value !== "absent") continue
      if (attendance[day] === "present" || attendance[day] === "absent") continue
      attendance[day] = value
      changed = true
    }
    existing.attendance = attendance
  }

  if (!changed) return false

  projectRegisters[monthId] = {
    ...register,
    rows: dedupeRegisterRowsByIdentity(rows),
    userEdited: true,
    restoredFrom: "progress-reports",
    updatedAt: new Date().toISOString(),
  }
  return true
}

export function ensurePlantOperatorRegistersExist(projectId) {
  if (typeof window === "undefined") return false
  // Missing key means Postgres has not loaded yet. Writing now would publish an empty register.
  if (getGroveItem(PLANT_OPERATOR_REGISTER_STORAGE_KEY) == null) return false

  const store = readStore()
  const projectRegisters = store[projectId] ?? {}
  let changed = restoreTickedSeptemberOperators(projectRegisters, projectId)

  const monthIds = monthlyFilesForProject(projectId).map((file) => file.id).sort()
  for (const monthId of monthIds) {
    if (isUntouchedRegister(projectRegisters[monthId])) {
      const carried = createCarriedOverRegister(projectRegisters, monthId)
      if (carried) {
        projectRegisters[monthId] = {
          ...carried,
          rows: dedupeRegisterRowsByIdentity(carried.rows),
        }
        changed = true
      } else if (!projectRegisters[monthId]) {
        projectRegisters[monthId] = createEmptyRegister(monthId)
        changed = true
      }
      continue
    }

    // Never re-inject people into a month the user has edited (deletes must stick).
    if (!projectRegisters[monthId]?.userEdited) {
      if (appendMissingIdentities(projectRegisters, monthId)) changed = true
    }

    // Collapse any cloned identities already on disk and keep that cleanup after sync.
    const register = projectRegisters[monthId]
    if (register?.rows?.length) {
      const removed = new Set(
        Array.isArray(register.removedIdentityKeys) ? register.removedIdentityKeys : []
      )
      const deduped = dedupeRegisterRowsByIdentity(register.rows).filter((row) => {
        if (!rowHasIdentity(row)) return true
        return !removed.has(identityKey(row))
      })
      if (deduped.length !== register.rows.length) {
        projectRegisters[monthId] = {
          ...register,
          rows: deduped,
          userEdited: true,
          updatedAt: new Date().toISOString(),
        }
        changed = true
      }
    }
  }

  if (changed) {
    store[projectId] = projectRegisters
    writeStore(store)
  }

  return changed
}

export function cycleAttendanceValue(current) {
  if (current === "present") return "absent"
  return "present"
}

export function nextAttendanceFromClick(current) {
  return current === "present" ? "absent" : "present"
}

export function nextAttendanceFromDoubleClick(current) {
  return current === "absent" ? null : "absent"
}

export function removePlantOperatorRegistersForProject(projectId) {
  if (typeof window === "undefined") return

  const store = readStore()
  delete store[projectId]
  writeStore(store)
}

export function clearAllPlantOperatorRegisters() {
  if (typeof window === "undefined") return
  removeGroveItem(PLANT_OPERATOR_REGISTER_STORAGE_KEY)
}
