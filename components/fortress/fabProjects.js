import { storage } from './storage'

export const FAB_PROJECTS_KEY = 'fortress-fab-projects-v1'

/** Quotations saved before accounts were separated belong to the Ancel fabrication account. */
const ORIGINAL_FAB_ACCOUNT = 'account-ancel'

export const fabProjectsStorageKey = (accountId) =>
  accountId ? `${FAB_PROJECTS_KEY}::${accountId}` : ''

const parseRows = (raw) => {
  try {
    const rows = JSON.parse(raw || '[]')
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

const readBucket = (accountId) => {
  if (!accountId) return []
  return parseRows(storage.getItem(fabProjectsStorageKey(accountId))).filter((row) => row?.id)
}

const writeBucket = (accountId, rows) => {
  if (!accountId) return
  const stamped = (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.id)
    .map((row) => ({ ...row, accountId }))
  storage.setItem(fabProjectsStorageKey(accountId), JSON.stringify(stamped))
}

const listAccountIds = () => {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const prefix = `${FAB_PROJECTS_KEY}::`
  const ids = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (!key || !key.startsWith(prefix)) continue
    const accountId = key.slice(prefix.length)
    if (!accountId || accountId === 'device') continue
    ids.push(accountId)
  }
  return ids
}

/** Keep one copy of a shared quotation. New accounts do not inherit another account's files. */
function isolateSharedQuotations() {
  if (typeof window === 'undefined') return
  const legacy = [
    ...parseRows(storage.getItem(FAB_PROJECTS_KEY)),
    ...readBucket('device'),
  ]
  if (legacy.length) {
    const grouped = new Map()
    legacy.forEach((row) => {
      if (!row?.id) return
      const owner = row.accountId && row.accountId !== 'device' ? row.accountId : ORIGINAL_FAB_ACCOUNT
      const current = grouped.get(owner) || []
      current.push({ ...row, accountId: owner })
      grouped.set(owner, current)
    })
    grouped.forEach((rows, owner) => {
      const existing = readBucket(owner)
      const seen = new Set(existing.map((row) => row.id))
      writeBucket(owner, [...existing, ...rows.filter((row) => !seen.has(row.id))])
    })
    storage.removeItem(FAB_PROJECTS_KEY)
    storage.removeItem(`${FAB_PROJECTS_KEY}::device`)
  }

  const owners = listAccountIds()
  const seenIn = new Map()
  owners.forEach((accountId) => {
    readBucket(accountId).forEach((row) => {
      const list = seenIn.get(row.id) || []
      list.push(accountId)
      seenIn.set(row.id, list)
    })
  })

  const removeFrom = new Map()
  seenIn.forEach((accountIds, projectId) => {
    const unique = [...new Set(accountIds)]
    if (unique.length < 2 || !unique.includes(ORIGINAL_FAB_ACCOUNT)) return
    unique.forEach((accountId) => {
      if (accountId === ORIGINAL_FAB_ACCOUNT) return
      const ids = removeFrom.get(accountId) || new Set()
      ids.add(projectId)
      removeFrom.set(accountId, ids)
    })
  })

  removeFrom.forEach((ids, accountId) => {
    writeBucket(
      accountId,
      readBucket(accountId).filter((row) => !ids.has(row.id)),
    )
  })
}

/** Quotations saved for this Fortress account only. */
export function loadFabProjects(accountId) {
  if (typeof window === 'undefined') return []
  isolateSharedQuotations()
  if (!accountId) return []
  return readBucket(accountId).filter((row) => row.accountId === accountId)
}

export function saveFabProjects(rows, accountId) {
  if (!accountId) return []
  const stamped = (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.id && (!row.accountId || row.accountId === accountId))
    .map((row) => ({ ...row, accountId }))
  try {
    storage.setItem(fabProjectsStorageKey(accountId), JSON.stringify(stamped))
  } catch {
    /* Keep the list on screen if this phone cannot store it. */
  }
  return stamped
}
