import {
  flushGroveStoreSnapshot,
  getGroveItem,
  removeGroveItem,
  setGroveItem,
} from "@/lib/groveClientStore"
import { keywordScore } from "@/lib/textMatch"
import { rememberBoqDescriptions } from "@/lib/boqDescriptionMemory"
import { mergeBoqSourceDescriptionContinuations } from "@/lib/boqDescriptionRows.mjs"
import { calculateBoqBillCost } from "@/lib/boqBillCost.mjs"
import { applyHeadingTextToSubItems } from "@/lib/boqSubItemDescriptions"
import {
  assembleNumberedBoqItems,
  isBoqItemNumberToken,
  matchBoqItemNumberAtStart,
  sanitizeBoqItemDescription,
  stampBillNumbersOnBoqItems,
} from "@/lib/boqNumberedRows"

export const BOQ_STORAGE_KEY = "grove-boq"

const ITEM_HEADER_HINTS = ["item", "description", "activity", "work", "boq"]
const UNIT_HEADER_HINTS = ["unit", "uom"]

let parsedBoqStore = { raw: null, store: {} }
const projectBoqCache = new Map()
const boqLookupCache = new Map()

function readStore() {
  if (typeof window === "undefined") return {}

  try {
    const raw = getGroveItem(BOQ_STORAGE_KEY)
    if (parsedBoqStore.raw === raw) return parsedBoqStore.store
    const store = raw ? JSON.parse(raw) : {}
    parsedBoqStore = { raw, store }
    projectBoqCache.clear()
    boqLookupCache.clear()
    return store
  } catch {
    return {}
  }
}

function writeStore(store, options = {}) {
  if (typeof window === "undefined") return Promise.resolve()
  // Update the in-memory grove cache immediately so Remove BOQ disappears on confirm
  // before the async Postgres write finishes.
  const raw = JSON.stringify(store)
  setGroveItem(BOQ_STORAGE_KEY, raw)
  flushGroveStoreSnapshot()
  return import("@/lib/saveToPostgres")
    .then(({ writeGroveJson }) =>
      writeGroveJson(BOQ_STORAGE_KEY, store, {
        replace: true,
        allowEmptyBoq: options.allowEmptyBoq === true,
      }),
    )
    .then((value) => {
      flushGroveStoreSnapshot()
      return value
    })
}

function createBoqId() {
  return `boq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeProjectBoqs(stored) {
  if (!stored) return []
  if (Array.isArray(stored.boqs)) return stored.boqs
  if (Array.isArray(stored)) return stored

  if (stored.items && Array.isArray(stored.items)) {
    if (stored.items.length === 0 && !stored.fileName) return []

    return [
      {
        id: stored.id ?? "boq-legacy",
        name: stored.name ?? stored.fileName?.replace(/\.[^.]+$/, "") ?? "BOQ",
        fileName: stored.fileName ?? "",
        uploadedAt: stored.uploadedAt ?? null,
        items: stored.items,
      },
    ]
  }

  return []
}

const CHADCOMBE_PROJECT_ID = "p-1789313935790"

/** Keep the uploaded Chadcombe bill order when a stale copy appended bill 1.10 after 2.15. */
function repairChadcombeBoqItems(projectId, items) {
  if (projectId !== CHADCOMBE_PROJECT_ID) return items
  const next = (items ?? []).map((item) => {
    const name = String(item?.itemName ?? "")
    if (/100mm to 50mm/i.test(name)) return { ...item, itemNo: "1.6.1" }
    if (/40mm to 20mm/i.test(name)) return { ...item, itemNo: "1.6.2" }
    if (String(item?.itemNo ?? "").trim() === "2" && /resident engineer/i.test(name)) {
      return {
        ...item,
        itemNo: "2.10iii",
        itemName:
          "Provide and erect traffic signs such as iii) Allow for any other traffic signs as directed by the Resident Engineer. (PROVISIONAL)",
      }
    }
    if (
      boqBillKey(item?.itemNo) === "2.10iii" &&
      /resident engineer/i.test(name) &&
      !/provide and erect traffic signs/i.test(name)
    ) {
      return {
        ...item,
        itemName:
          "Provide and erect traffic signs such as iii) Allow for any other traffic signs as directed by the Resident Engineer. (PROVISIONAL)",
      }
    }
    if (boqBillKey(item?.itemNo) === "2.10i" && /^i\)\s*bus stop signs$/i.test(name.trim())) {
      return {
        ...item,
        itemName: "Provide and erect traffic signs such as i) Bus Stop SIGNS",
      }
    }
    return item
  })
  const restored = restoreMissingChadcombeSignRows(next)
  const moved = restored.filter((item) => String(item?.itemNo ?? "").startsWith("1.10"))
  if (moved.length === 0) return restored
  const rest = restored.filter((item) => !String(item?.itemNo ?? "").startsWith("1.10"))
  const insertAt = rest.findIndex((item) => String(item?.itemNo ?? "").replace(/\.+$/g, "") === "1.11")
  if (insertAt < 0) return restored
  rest.splice(insertAt, 0, ...moved)
  return rest
}

function restoreMissingChadcombeSignRows(items) {
  const list = Array.isArray(items) ? [...items] : []
  const insertAfter = (pattern, row) => {
    const text = normalizeBoqDescription(row.itemName)
    const present = list.some(
      (item) => item?.id === row.id || normalizeBoqDescription(item?.itemName) === text
    )
    if (present) return
    const at = list.findIndex((item) => pattern.test(String(item?.itemName ?? "")))
    if (at < 0) list.push(row)
    else list.splice(at + 1, 0, row)
  }
  insertAfter(/give way|yield signs/i, {
    id: "boq-146-i)-stop-signs",
    itemNo: "1.21i",
    itemName: "Provide and erect traffic signs such as: i) STOP SIGNS",
    unit: "No",
    quantity: 1,
  })
  insertAfter(/2\.10ii|ii\) STOP SIGNS/i, {
    id: "boq-227-ii)-road-widens-ahead",
    itemNo: "2.10ii",
    itemName: "Provide and erect traffic signs such as ii) Road Widens ahead",
    unit: "No",
    quantity: 2,
  })
  return list
}

export function getProjectBoqs(projectId) {
  const store = readStore()
  const raw = typeof window === "undefined" ? null : getGroveItem(BOQ_STORAGE_KEY)
  const cached = projectBoqCache.get(projectId)
  if (cached && cached.raw === raw) return cached.boqs

  const boqs = normalizeProjectBoqs(store[projectId])
    .filter((boq) => boq && typeof boq === "object")
    .map((boq) => ({
      ...boq,
      items: repairChadcombeBoqItems(
        projectId,
        normalizeBoqItems(boq.items ?? [], {
          name: boq.name,
          fileName: boq.fileName,
        })
      ).map((item) => ({
        ...item,
        boqId: boq.id,
        boqItemId: item.id,
      })),
    }))
  projectBoqCache.set(projectId, { raw, boqs })
  return boqs
}

/** Every uploaded/saved BOQ across projects — for Rate build-up copy/paste library. */
export function listAllSavedBoqs() {
  if (typeof window === "undefined") return []
  const store = readStore()
  const list = []
  for (const [projectId, raw] of Object.entries(store ?? {})) {
    if (!projectId) continue
    for (const boq of normalizeProjectBoqs(raw)) {
      if (!boq || typeof boq !== "object") continue
      const items = normalizeBoqItems(boq.items ?? [], {
        name: boq.name,
        fileName: boq.fileName,
      })
      const fileName = String(boq.fileName ?? "").trim()
      const name = String(boq.name ?? "").trim()
      if (!fileName && !name && items.length === 0) continue
      list.push({
        projectId,
        boqId: boq.id,
        name: name || fileName.replace(/\.[^.]+$/, "") || "BOQ",
        fileName,
        displayName: fileName || name || "BOQ",
        itemCount: items.length,
        uploadedAt: boq.uploadedAt ?? null,
      })
    }
  }
  return list.sort((a, b) => {
    const aTime = a.uploadedAt ? Date.parse(a.uploadedAt) : 0
    const bTime = b.uploadedAt ? Date.parse(b.uploadedAt) : 0
    return bTime - aTime || String(a.displayName).localeCompare(String(b.displayName))
  })
}

export function getBoqById(projectId, boqId) {
  return getProjectBoqs(projectId).find((boq) => boq.id === boqId) ?? null
}

/** @deprecated Use getProjectBoqs */
export function getProjectBoq(projectId) {
  const boqs = getProjectBoqs(projectId)
  const first = boqs[0]

  return first ?? { fileName: "", uploadedAt: null, items: [] }
}

function looksLikeAllowableBoqName(...values) {
  return values.some((value) => /\ballowable\b/i.test(String(value ?? "")))
}

/** Keep explicit allowable rates (including 0). Do not invent them from bill rate. */
export function ensureAllowableRatesOnItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => {
    const allowableRate = parseRateValue(item?.allowableRate)
    if (allowableRate === null) return item
    return { ...item, allowableRate }
  })
}

function normalizeBoqItems(items, { name = "", fileName = "" } = {}) {
  void name
  void fileName
  const normalized = ensureAllowableRatesOnItems(items)
    .map((item, index) => {
      if (!item || typeof item !== "object") return null
      const itemName = String(item.itemName ?? "").trim()
      const allowableRate = parseRateValue(item.allowableRate)
      let billRate = parseRateValue(item.billRate)
      const fallbackRate = parseRateValue(item.rate)

      // Only use generic `rate` as bill when no bill/allowable fields were stored.
      if (billRate === null && allowableRate === null) {
        billRate = fallbackRate
      }

      const rate = billRate ?? allowableRate ?? fallbackRate
      const quantity = parseBoqQuantity(item.quantity)
      const cost = calculateBoqBillCost(billRate, quantity)
      const allowableCost = calculateBoqBillCost(allowableRate, quantity)

      const itemNo =
        String(item.itemNo ?? "").trim() ||
        matchBoqItemNumberAtStart(itemName)?.itemNo ||
        ""
      const isBillHeading =
        Boolean(item.isBillHeading) || /^bill\s*no\.?\s*\d+/i.test(itemName)
      const userAdded = Boolean(item.userAdded)
      const unitText = String(item.unit ?? "").trim()
      // Numbered title-only lines (e.g. "3.0 Cutting operations") stay in the BOQ
      // viewer but must not become Rate build-up activities.
      const headingLetters = itemName.replace(/[^A-Za-z]/g, "")
      const allCapsTitle =
        headingLetters.length >= 3 &&
        headingLetters === headingLetters.toUpperCase() &&
        !/[a-z]/.test(itemName)
      const isSectionHeader =
        Boolean(item.isSectionHeader) ||
        (!isBillHeading &&
          !userAdded &&
          quantity === null &&
          !unitText &&
          (allCapsTitle || (rate === null && Boolean(itemNo))))

      // Keep every numbered BOQ line (including section headers with no qty/rate).
      if (!itemName) return null
      // Bill No. headings and user-added rows stay even without qty/rate/item no.
      if (
        rate === null &&
        quantity === null &&
        !itemNo &&
        !unitText &&
        !isBillHeading &&
        !isSectionHeader &&
        !userAdded
      ) {
        return null
      }

      return {
        id:
          item.id ??
          `boq-${index}-${itemName.slice(0, 24).replace(/\s+/g, "-").toLowerCase()}`,
        itemName,
        ...(userAdded ? { userAdded: true } : {}),
        ...(isBillHeading ? { isBillHeading: true } : {}),
        ...(isSectionHeader ? { isSectionHeader: true } : {}),
        ...(!isSectionHeader && !isBillHeading && rate !== null
          ? { rate: Math.round(rate * 10000) / 10000 }
          : {}),
        ...(!isSectionHeader && !isBillHeading && billRate !== null
          ? { billRate: Math.round(billRate * 10000) / 10000 }
          : {}),
        ...(!isSectionHeader && !isBillHeading && allowableRate !== null
          ? { allowableRate: Math.round(allowableRate * 10000) / 10000 }
          : {}),
        ...(itemNo ? { itemNo } : {}),
        ...(unitText ? { unit: unitText } : {}),
        ...(quantity !== null ? { quantity } : {}),
        ...(cost !== null ? { cost } : {}),
        ...(allowableCost !== null ? { allowableCost } : {}),
      }
    })
    .filter(Boolean)
  return stampBillNumbersOnBoqItems(
    dedupeBoqItemsInBillOrder(applyHeadingTextToSubItems(normalized))
  )
}

/** One row per bill line, in the uploaded order. A repeated bill number stays when the description differs. */
function dedupeBoqItemsInBillOrder(items) {
  const seen = new Set()
  const kept = []
  for (const item of items) {
    const bill = String(item?.itemNo ?? "")
      .trim()
      .replace(/\.+$/g, "")
      .replace(/\s+/g, "")
      .toLowerCase()
    const text = normalizeBoqDescription(item?.itemName)
    const identity = `${item?.isBillHeading || item?.isSectionHeader ? "heading" : "line"}\u0001${bill}\u0001${text}`
    if (!text || seen.has(identity)) continue
    seen.add(identity)
    kept.push(item)
  }
  return kept
}

/**
 * Measurable BOQ activities only — section titles / Bill headings are excluded.
 * Rate build-up must mirror these, never PDF chrome or work-section headings.
 */
export function isMeasurableBoqActivity(item) {
  if (!item) return false
  if (item.userAdded) return true
  const name = String(item.itemName ?? "").trim()
  if (!name) return false
  if (item.isBillHeading || /^bill\s*no\.?\s*\d+/i.test(name)) return false
  if (item.isSectionHeader) return false
  const hasQty = item.quantity != null && String(item.quantity).trim() !== ""
  const hasUnit = Boolean(String(item.unit ?? "").trim())
  const hasRate =
    item.billRate != null || item.allowableRate != null || item.rate != null
  return hasQty || hasUnit || hasRate
}

function parseMatrixLineAsBoqFields(cells, columnIndexes) {
  const {
    itemIndex = 0,
    billIndex = -1,
    allowableIndex = -1,
    rateIndex = -1,
    quantityIndex = -1,
    unitIndex = -1,
    itemNoIndex = -1,
    amountIndex = -1,
  } = columnIndexes ?? {}

  const itemName = descriptionFromRow(cells, itemIndex)
  let billRate = billIndex >= 0 ? parseRateValue(cells[billIndex]) : null
  let allowableRate = allowableIndex >= 0 ? parseRateValue(cells[allowableIndex]) : null
  const genericRate = rateIndex >= 0 ? parseRateValue(cells[rateIndex]) : null
  if (allowableRate === null && billRate === null && genericRate !== null) billRate = genericRate
  const amount = amountIndex >= 0 ? parseRateValue(cells[amountIndex]) : null

  const rawQuantity = quantityIndex >= 0 ? cells[quantityIndex] : null
  const quantity = quantityIndex >= 0 ? parseBoqQuantity(rawQuantity) : null
  const unit = unitForBoqQuantity(
    rawQuantity,
    unitIndex >= 0 ? String(cells[unitIndex] ?? "").replace(/\s+/g, " ").trim() : ""
  )
  billRate = rateFromAmount(billRate, amount, quantity)
  const codedItem = itemNoIndex >= 0 ? String(cells[itemNoIndex] ?? "").trim() : ""
  const itemNo =
    codedItem ||
    (isBoqItemNumberToken(cells[itemIndex]) ? String(cells[itemIndex]).trim() : "") ||
    matchBoqItemNumberAtStart(itemName)?.itemNo ||
    ""

  if (!itemName && !itemNo) return null

  return {
    itemName: itemName || itemNo,
    itemNo,
    unit,
    quantity,
    billRate,
    allowableRate,
    rate: billRate ?? allowableRate ?? genericRate,
  }
}

export function updateProjectBoqItems(projectId, boqId, items) {
  const store = readStore()
  const boqs = normalizeProjectBoqs(store[projectId])
  const index = boqs.findIndex((boq) => boq.id === boqId)

  if (index === -1) {
    return null
  }

  const current = boqs[index]
  const normalizedItems = normalizeBoqItems(items, {
    name: current?.name,
    fileName: current?.fileName,
  })
  boqs[index] = { ...current, items: normalizedItems }
  store[projectId] = writeProjectBoqBucket(store[projectId], boqs, {
    lastTemplate: snapshotBoqTemplate(boqs[index]),
  })
  writeStore(store)
  rememberBoqDescriptions(
    projectId,
    normalizedItems.map((item) => item.itemName)
  )
  return boqs[index]
}

export function addProjectBoq(projectId, { name, fileName, items, demo = false }) {
  const store = readStore()
  const boqs = normalizeProjectBoqs(store[projectId])
  const trimmedName = String(name ?? "").trim()

  const resolvedName = trimmedName || fileName?.replace(/\.[^.]+$/, "") || "BOQ"
  const newBoq = {
    id: createBoqId(),
    name: resolvedName,
    fileName: fileName ?? "",
    uploadedAt: new Date().toISOString(),
    items: normalizeBoqItems(items, { name: resolvedName, fileName: fileName ?? "" }),
    demo: Boolean(demo),
  }

  const restoredItems = restoreBoqItemsFromTemplate(store[projectId]?.lastTemplate, newBoq.items)
  newBoq.items = restoredItems
  store[projectId] = writeProjectBoqBucket(store[projectId], [...boqs, newBoq], {
    lastTemplate: snapshotBoqTemplate(newBoq),
    historyMatch: {
      boqId: newBoq.id,
      pending: true,
      confirmedAt: null,
    },
  })
  writeStore(store)
  rememberBoqDescriptions(
    projectId,
    newBoq.items.map((item) => item.itemName)
  )
  return newBoq
}

function writeProjectBoqBucket(previous, boqs, extras = {}) {
  const bucket =
    previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {}
  return {
    ...bucket,
    ...extras,
    boqs,
  }
}

function snapshotBoqTemplate(boq) {
  if (!boq) return null
  return {
    name: String(boq.name ?? "").trim(),
    fileName: String(boq.fileName ?? "").trim(),
    savedAt: new Date().toISOString(),
    items: Array.isArray(boq.items) ? boq.items : [],
  }
}

function restoreBoqItemsFromTemplate(template, uploadedItems) {
  const previous = Array.isArray(template?.items) ? template.items : []
  if (previous.length === 0) return uploadedItems
  const used = new Set()
  const takeSaved = (item) => {
    const bill = boqBillKey(item?.itemNo)
    const text = normalizeBoqDescription(item?.itemName)
    const exact = previous.findIndex((saved, index) => {
      if (used.has(index)) return false
      return boqBillKey(saved?.itemNo) === bill && normalizeBoqDescription(saved?.itemName) === text
    })
    if (exact >= 0) {
      used.add(exact)
      return previous[exact]
    }
    if (!bill) return null
    const sameBill = previous
      .map((saved, index) => ({ saved, index }))
      .filter(({ saved, index }) => !used.has(index) && boqBillKey(saved?.itemNo) === bill)
    if (sameBill.length !== 1) return null
    used.add(sameBill[0].index)
    return sameBill[0].saved
  }
  return (uploadedItems ?? []).map((item) => {
    const saved = takeSaved(item)
    if (!saved) return item
    return {
      ...item,
      itemName: String(saved.itemName ?? item.itemName ?? "").trim() || item.itemName,
      unit: String(saved.unit ?? item.unit ?? "").trim() || item.unit,
      quantity: saved.quantity ?? item.quantity,
    }
  })
}

export function rememberProjectBoqTemplate(projectId) {
  if (!projectId || typeof window === "undefined") return
  const store = readStore()
  const boqs = normalizeProjectBoqs(store[projectId])
  const current = boqs[0]
  if (!current) return
  store[projectId] = writeProjectBoqBucket(store[projectId], boqs, {
    lastTemplate: snapshotBoqTemplate(current),
  })
  writeStore(store)
}

export function readProjectBoqHistoryMatch(projectId) {
  if (!projectId) return null
  const stored = readStore()[projectId]
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored.historyMatch ?? null : null
}

export function writeProjectBoqHistoryMatch(projectId, historyMatch) {
  if (!projectId || typeof window === "undefined") return
  const store = readStore()
  const boqs = normalizeProjectBoqs(store[projectId])
  store[projectId] = writeProjectBoqBucket(store[projectId], boqs, { historyMatch })
  writeStore(store)
}

export function listHistoryBoqItems({ excludeProjectId = "" } = {}) {
  if (typeof window === "undefined") return []
  const store = readStore()
  const list = []
  for (const [projectId, raw] of Object.entries(store ?? {})) {
    if (!projectId) continue
    const files = [...normalizeProjectBoqs(raw)]
    if (raw?.lastTemplate?.items?.length) {
      files.push({
        id: `last-template-${projectId}`,
        name: raw.lastTemplate.name,
        fileName: raw.lastTemplate.fileName,
        items: raw.lastTemplate.items,
      })
    }
    for (const boq of files) {
      const items = normalizeBoqItems(boq.items ?? [], {
        name: boq.name,
        fileName: boq.fileName,
      })
      for (const item of items) {
        if (!isMeasurableBoqActivity(item)) continue
        const description = String(item.itemName ?? "").trim()
        if (!description) continue
        list.push({
          projectId,
          boqId: boq.id,
          billNo: String(item.itemNo ?? "").trim(),
          description,
          unit: String(item.unit ?? "").trim(),
          quantity: item.quantity ?? null,
          currentProject: projectId === excludeProjectId,
        })
      }
    }
  }
  return list
}

export function updateProjectBoqName(projectId, boqId, name) {
  const store = readStore()
  const boqs = normalizeProjectBoqs(store[projectId])
  const index = boqs.findIndex((boq) => boq.id === boqId)
  if (index === -1) return null

  const trimmedName = String(name ?? "").trim()
  boqs[index] = { ...boqs[index], name: trimmedName || boqs[index].name }
  store[projectId] = writeProjectBoqBucket(store[projectId], boqs)
  writeStore(store)
  return boqs[index]
}

/** @deprecated Use addProjectBoq — replaces all BOQs with a single entry */
export function saveProjectBoq(projectId, boq) {
  const store = readStore()
  store[projectId] = {
    boqs: [
      {
        id: boq.id ?? createBoqId(),
        name: boq.name ?? boq.fileName?.replace(/\.[^.]+$/, "") ?? "BOQ",
        fileName: boq.fileName ?? "",
        uploadedAt: boq.uploadedAt ?? new Date().toISOString(),
        items: boq.items ?? [],
      },
    ],
  }
  writeStore(store)
}

export function getAllBoqItemNames(projectId) {
  return getProjectBoqs(projectId).flatMap((boq) => boq.items.map((item) => item.itemName))
}

export function formatBoqRateAnalysisHeading(boqName) {
  return `${boqName} rate analysis`
}

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
}

function findHeaderIndex(headers, hints, excluded = [], { skipAmount = false } = {}) {
  return headers.findIndex((header, index) => {
    if (excluded.includes(index)) return false
    const normalized = normalizeHeader(header)
    if (skipAmount && normalized.includes("amount")) return false
    return hints.some((hint) => normalized.includes(hint))
  })
}

function findBoqHeaderRowIndex(matrix) {
  let bestIndex = -1
  let bestScore = 0

  for (let index = 0; index < (matrix ?? []).length; index += 1) {
    const headers = matrix[index].map(normalizeHeader)
    const hasDescription = headers.some((header) =>
      /\b(description|particulars?|activity|work)\b/.test(header)
    )
    if (!hasDescription) continue

    const columnCount = headers.filter((header) =>
      /\b(quantity|qty|measured|volume|unit|uom|rate|amount|bill no|item no|item number|item code|pay item)\b/.test(
        header
      )
    ).length
    if (columnCount === 0) continue

    const score = columnCount + 2
    if (score > bestScore) {
      bestIndex = index
      bestScore = score
    }
  }

  return bestIndex
}

function isAllowRateHeader(header) {
  const normalized = normalizeHeader(header)
  if (!normalized || normalized.includes("amount")) return false
  return (
    normalized.includes("allowable rate") ||
    normalized.includes("allow rate") ||
    normalized === "allowable" ||
    normalized === "allow" ||
    (/\ballow(able)?\b/.test(normalized) && normalized.includes("rate"))
  )
}

function detectColumnIndexes(headers) {
  let itemIndex = findHeaderIndex(headers, ["description", "activity"])
  if (itemIndex === -1) itemIndex = findHeaderIndex(headers, ["work", "boq", "item"])

  const excludedForRate = itemIndex === -1 ? [] : [itemIndex]
  let allowableIndex = headers.findIndex((header, index) => {
    if (excludedForRate.includes(index)) return false
    return isAllowRateHeader(header)
  })
  const excludedForBill = [...excludedForRate, allowableIndex].filter((index) => index >= 0)
  let billIndex = findHeaderIndex(
    headers,
    ["bill rate", "boq rate", "contract rate", "tender rate"],
    excludedForBill,
    { skipAmount: true }
  )
  let rateIndex = findHeaderIndex(headers, ["unit rate", "rate"], excludedForBill, { skipAmount: true })
  if (rateIndex === -1) {
    rateIndex = findHeaderIndex(headers, ["price", "cost"], excludedForBill, { skipAmount: true })
  }
  if (billIndex === -1) billIndex = rateIndex

  const excludedForQty = [itemIndex, rateIndex, billIndex, allowableIndex].filter((index) => index >= 0)
  let quantityIndex = findHeaderIndex(headers, ["boq qty", "boq quantity"], excludedForQty)
  if (quantityIndex === -1) {
    quantityIndex = headers.findIndex((header, index) => {
      if (excludedForQty.includes(index)) return false
      const normalized = normalizeHeader(header)
      if (/\bcum/.test(normalized)) return false
      return ["quantity", "qty", "measured", "volume"].some((hint) => normalized.includes(hint))
    })
  }
  const amountIndex = headers.findIndex((header, index) => {
    if (excludedForQty.includes(index) || index === quantityIndex) return false
    const normalized = normalizeHeader(header)
    return normalized.includes("boq amount") || normalized === "amount"
  })

  const unitIndex = findHeaderIndex(
    headers,
    UNIT_HEADER_HINTS,
    [itemIndex, rateIndex, billIndex, allowableIndex, quantityIndex].filter((index) => index >= 0)
  )

  const excludedForItemNo = [itemIndex, allowableIndex, billIndex, rateIndex, quantityIndex, unitIndex].filter(
    (index) => index >= 0
  )
  let itemNoIndex = findHeaderIndex(
    headers,
    ["bill no", "bill number", "item no", "item number", "item code", "pay item"],
    excludedForItemNo
  )
  if (itemNoIndex === -1) {
    itemNoIndex = headers.findIndex((header, index) => {
      if (excludedForItemNo.includes(index)) return false
      const normalized = normalizeHeader(header)
      return normalized === "no" || normalized === "no." || normalized === "#"
    })
  }
  if (itemNoIndex === -1) {
    itemNoIndex = findHeaderIndex(headers, ["item"], excludedForItemNo)
  }

  if (itemIndex === -1) itemIndex = 0
  // Do not fall back to a random trailing column (often Amount).
  if (billIndex === -1 && rateIndex >= 0) billIndex = rateIndex

  return { itemIndex, rateIndex, billIndex, allowableIndex, quantityIndex, unitIndex, itemNoIndex, amountIndex }
}

function looksLikeItemCode(value) {
  return isBoqItemNumberToken(value) || /^[\d.]+$/.test(String(value ?? "").trim())
}

function looksLikePlainNumber(value) {
  return /^\$?\d[\d,]*(\.\d+)?$/.test(String(value ?? "").trim())
}

function descriptionFromRow(row, itemIndex) {
  const primary = String(row[itemIndex] ?? "").trim()
  if (primary && !looksLikeItemCode(primary)) return primary

  const alternate = row.find((cell, index) => {
    if (index === itemIndex) return false
    const text = String(cell ?? "").trim()
    if (!text || looksLikeItemCode(text) || looksLikePlainNumber(text)) return false
    return text.length > primary.length
  })

  return alternate ? String(alternate).trim() : primary
}

export function parseBoqRateInput(value) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null

  const cleaned = String(value).replace(/[^0-9.-]/g, "").trim()
  if (!cleaned || cleaned === "-" || cleaned === "." || cleaned === "-.") return null

  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

function parseRateValue(value) {
  return parseBoqRateInput(value)
}

/** "sum" is a BOQ quantity of 1, not a blank cell. */
function parseBoqQuantity(value) {
  const text = String(value ?? "").trim()
  if (/^sum$/i.test(text)) return 1
  return parseRateValue(typeof value === "string" ? value.replace(/[a-z²³]/gi, " ") : value)
}

function unitForBoqQuantity(rawQuantity, unit) {
  const unitText = String(unit ?? "").replace(/\s+/g, " ").trim()
  if (unitText) return unitText
  if (/^sum$/i.test(String(rawQuantity ?? "").trim())) return "sum"
  return ""
}

function rateFromAmount(rate, amount, quantity) {
  if (rate !== null) return rate
  if (amount === null || quantity === null || quantity === 0) return null
  return Math.round((amount / quantity) * 10000) / 10000
}

function isBoqTotalOrSummaryText(text) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim()
  if (!value) return false
  return (
    /^total\b/i.test(value) ||
    /\bbill\s+[a-z0-9]*\s*summary\b/i.test(value) ||
    /^progress for the reporting period\b/i.test(value) ||
    /^actual progress\b/i.test(value) ||
    /^planned target\b/i.test(value)
  )
}

function isPlaceholderZeroBoqRow({ hasQuantityCell, unit, billRate, allowableRate }) {
  // Wrapped description lines and section headers often repeat 0 under ALLOW RATE
  // with no qty / unit / bill rate. Keep real measured items (including allow = 0).
  if (hasQuantityCell) return false
  if (unit) return false
  if (billRate !== null) return false
  if (!(allowableRate === null || allowableRate === 0)) return false
  return true
}

export function parseBoqRows(matrix, { preferAllowable = false, preserveSourceRows = false } = {}) {
  if (!matrix?.length) return []

  const scoredHeaderIndex = findBoqHeaderRowIndex(matrix)
  const fallbackHeaderIndex = matrix.findIndex((row) =>
    row.some((cell) => ITEM_HEADER_HINTS.some((hint) => normalizeHeader(cell).includes(hint)))
  )
  const headerRowIndex = scoredHeaderIndex >= 0 ? scoredHeaderIndex : fallbackHeaderIndex

  const headers = matrix[headerRowIndex >= 0 ? headerRowIndex : 0] ?? []
  const columnIndexes = detectColumnIndexes(headers)
  const {
    itemIndex,
    billIndex,
    allowableIndex,
    rateIndex,
    quantityIndex,
    unitIndex,
    itemNoIndex,
    amountIndex,
  } = columnIndexes
  const dataRows = matrix.slice(headerRowIndex >= 0 ? headerRowIndex + 1 : 1)
  const hasAllowableColumn = allowableIndex >= 0
  const numberedBill =
    itemNoIndex >= 0 &&
    dataRows.some((row) => /^\d+(?:\.\d+)*/.test(String(row?.[itemNoIndex] ?? "").trim()))

  const numbered = preserveSourceRows && !numberedBill
    ? []
    : assembleNumberedBoqItems(dataRows, (row) => {
    const fields = parseMatrixLineAsBoqFields(row, {
      itemIndex,
      billIndex,
      allowableIndex,
      rateIndex,
      quantityIndex,
      unitIndex,
      itemNoIndex,
      amountIndex,
    })
    if (!fields) return null
    if (isBoqTotalOrSummaryText(fields.itemName)) return null

    let billRate = fields.billRate
    let allowableRate = fields.allowableRate
    if (preferAllowable && !hasAllowableColumn && allowableRate === null) {
      allowableRate = fields.rate ?? billRate
      if (billIndex === rateIndex) billRate = null
    }

    return {
      ...fields,
      billRate,
      allowableRate,
      rate: billRate ?? allowableRate ?? fields.rate,
    }
    })

  if (numbered.length > 0) {
    return stampBillNumbersOnBoqItems(
      numbered.filter((item) => {
        if (isBoqTotalOrSummaryText(item.itemName)) return false
        const hasQuantityCell = item.quantity != null
        if (item.isBillHeading || item.isSectionHeader) return true
        if (
          isPlaceholderZeroBoqRow({
            hasQuantityCell,
            unit: item.unit,
            billRate: item.billRate ?? null,
            allowableRate: item.allowableRate ?? null,
          })
        ) {
          // Keep numbered section / description rows even when rates are blank.
          return Boolean(item.itemNo)
        }
        return true
      })
    )
  }

  const sourceRows = dataRows
    .map((row, index) => {
      const sourceItemName = descriptionFromRow(row, itemIndex)
      let billRate = billIndex >= 0 ? parseRateValue(row[billIndex]) : null
      let allowableRate = hasAllowableColumn ? parseRateValue(row[allowableIndex]) : null
      const genericRate = rateIndex >= 0 ? parseRateValue(row[rateIndex]) : null

      if (preferAllowable && !hasAllowableColumn && allowableRate === null) {
        allowableRate = genericRate ?? billRate
        if (billIndex === rateIndex) billRate = null
      } else if (allowableRate === null && billRate === null && genericRate !== null) {
        billRate = genericRate
      }

      const rate = billRate ?? allowableRate ?? genericRate
      const rawQuantity = quantityIndex >= 0 ? row[quantityIndex] : null
      const hasQuantityCell =
        rawQuantity !== null &&
        rawQuantity !== undefined &&
        String(rawQuantity).trim() !== ""
      const quantity = parseBoqQuantity(rawQuantity)
      const unit = unitForBoqQuantity(
        rawQuantity,
        unitIndex >= 0 ? String(row[unitIndex] ?? "").replace(/\s+/g, " ").trim() : ""
      )
      const codedItem = itemNoIndex >= 0 ? String(row[itemNoIndex] ?? "").trim() : ""
      const itemNo =
        codedItem ||
        (looksLikeItemCode(row[itemIndex]) ? String(row[itemIndex]).trim() : "") ||
        matchBoqItemNumberAtStart(sourceItemName)?.itemNo ||
        ""
      const itemName = sourceItemName

      if (!itemName) return null

      return {
        sourceIndex: index,
        itemNo,
        itemName,
        rate,
        billRate,
        allowableRate,
        quantity,
        unit,
        hasQuantityCell,
      }
    })

  const rowsToReturn = preserveSourceRows
    ? mergeBoqSourceDescriptionContinuations(sourceRows)
    : sourceRows

  return stampBillNumbersOnBoqItems(
    rowsToReturn
    .filter((item) => item && (item.rate !== null || item.quantity !== null || item.itemNo))
    .filter((item) => {
      if (
        !item.itemNo &&
        isPlaceholderZeroBoqRow({
          hasQuantityCell: item.hasQuantityCell,
          unit: item.unit,
          billRate: item.billRate,
          allowableRate: item.allowableRate,
        })
      ) {
        return null
      }
      return true
    })
    .map((item) => ({
      id: `boq-${item.sourceIndex}-${item.itemName.slice(0, 24).replace(/\s+/g, "-").toLowerCase()}`,
      itemName: item.itemName,
      ...(item.rate !== null ? { rate: item.rate } : {}),
      ...(item.billRate !== null ? { billRate: item.billRate } : {}),
      ...(item.allowableRate !== null ? { allowableRate: item.allowableRate } : {}),
      ...(item.quantity !== null ? { quantity: item.quantity } : {}),
      ...(item.unit ? { unit: item.unit } : {}),
      ...(item.itemNo ? { itemNo: item.itemNo } : {}),
    }))
  )
}

const normalizeBoqCache = new Map()
const compactBoqCache = new Map()

function rememberNormalized(cache, key, value) {
  if (cache.size > 4000) cache.clear()
  cache.set(key, value)
  return value
}

export function normalizeBoqDescription(value) {
  const key = String(value ?? "")
  const cached = normalizeBoqCache.get(key)
  if (cached !== undefined) return cached
  return rememberNormalized(
    normalizeBoqCache,
    key,
    key
      .toLowerCase()
      .replace(/^\s*\d+(?:\.\d+)*\s*[-.:)]*\s*/, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
  )
}

/** Same wording after spaces are removed, so 600x600x600 matches 600x 600 x 600. */
export function compactBoqDescription(value) {
  const key = String(value ?? "")
  const cached = compactBoqCache.get(key)
  if (cached !== undefined) return cached
  return rememberNormalized(compactBoqCache, key, normalizeBoqDescription(value).replace(/\s+/g, ""))
}

function descriptionsMatchLoosely(leftText, rightText) {
  const left = normalizeBoqDescription(leftText)
  const right = normalizeBoqDescription(rightText)
  if (!left || !right) return false
  if (left === right) return true
  const compactLeft = compactBoqDescription(leftText)
  const compactRight = compactBoqDescription(rightText)
  if (compactLeft && compactLeft === compactRight) return true
  const shorter = left.length <= right.length ? left : right
  const longer = shorter === left ? right : left
  if (shorter.length >= 24 && longer.startsWith(shorter)) return true
  const compactShorter = compactLeft.length <= compactRight.length ? compactLeft : compactRight
  const compactLonger = compactShorter === compactLeft ? compactRight : compactLeft
  return compactShorter.length >= 24 && compactLonger.startsWith(compactShorter)
}

export function boqBillKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/\.+$/g, "")
    .toLowerCase()
}

function boqLookupKey(projectId, ...parts) {
  return [projectId, ...parts].join("\u0001")
}

function rememberBoqLookup(key, value) {
  if (boqLookupCache.size > 2000) boqLookupCache.clear()
  boqLookupCache.set(key, value)
  return value
}

export function findBoqItemForBill(projectId, billNo, description = "") {
  const bill = boqBillKey(billNo)
  if (!projectId || !bill) return null
  const cacheKey = boqLookupKey(projectId, "bill", bill, description)
  if (boqLookupCache.has(cacheKey)) return boqLookupCache.get(cacheKey)
  const items = getProjectBoqs(projectId).flatMap((boq) => boq.items ?? [])
  const matches = items.filter((item) => boqBillKey(item.itemNo) === bill)
  let found = null
  if (matches.length === 1) found = matches[0]
  else {
    const needle = normalizeBoqDescription(description)
    if (needle) {
      const byText = matches.find((item) => normalizeBoqDescription(item.itemName) === needle)
      if (byText) found = byText
      else {
        const prefixed = matches.filter((item) => descriptionsMatchLoosely(item.itemName, description))
        if (prefixed.length === 1) found = prefixed[0]
      }
    }
    if (!found && matches.length <= 1) {
      found = matches.find((item) => isMeasurableBoqActivity(item)) ?? matches[0] ?? null
    }
  }
  return rememberBoqLookup(cacheKey, found)
}

export function findBoqItemForDescription(projectId, description, source = null) {
  const cacheKey = boqLookupKey(
    projectId,
    "desc",
    description,
    source?.billNo || source?.itemNo || "",
    source?.boqId || "",
    source?.boqItemId || ""
  )
  if (boqLookupCache.has(cacheKey)) return boqLookupCache.get(cacheKey)

  const needle = normalizeBoqDescription(description)
  const boqs = getProjectBoqs(projectId)
  const items = boqs.flatMap((boq) => boq.items ?? [])
  const sourceBill = boqBillKey(source?.billNo || source?.itemNo)
  if (sourceBill) {
    const byBill = findBoqItemForBill(projectId, sourceBill, description)
    if (byBill) return rememberBoqLookup(cacheKey, byBill)
  }

  // Only use boqItemId here. `source.id` is often the valuations row id, not a BOQ item id.
  const sourceBoqItemId = source?.boqItemId ? String(source.boqItemId) : ""
  if (sourceBoqItemId) {
    const pool = source?.boqId
      ? boqs.find((item) => item.id === source.boqId)?.items ?? items
      : items
    const byIdAndName = pool.find((item) => {
      const itemId = String(item.boqItemId ?? item.id ?? "")
      return itemId === sourceBoqItemId && (!needle || normalizeBoqDescription(item.itemName) === needle)
    })
    if (byIdAndName) return rememberBoqLookup(cacheKey, byIdAndName)

    const byId = pool.find(
      (item) => String(item.boqItemId ?? item.id ?? "") === sourceBoqItemId
    )
    if (byId) return rememberBoqLookup(cacheKey, byId)
  }

  if (!needle) return rememberBoqLookup(cacheKey, null)
  const exact = items.filter((item) => normalizeBoqDescription(item.itemName) === needle)
  if (exact.length === 1) return rememberBoqLookup(cacheKey, exact[0])
  const compactNeedle = compactBoqDescription(description)
  const compactExact = items.filter((item) => compactBoqDescription(item.itemName) === compactNeedle)
  if (compactExact.length === 1) return rememberBoqLookup(cacheKey, compactExact[0])
  if (needle.length < 24) return rememberBoqLookup(cacheKey, null)
  const prefixed = items.filter((item) => descriptionsMatchLoosely(item.itemName, description))
  return rememberBoqLookup(cacheKey, prefixed.length === 1 ? prefixed[0] : null)
}

export function listBoqItemsMatchingDescription(projectId, description) {
  const needle = normalizeBoqDescription(description)
  if (!projectId || !needle) return []
  const items = getProjectBoqs(projectId).flatMap((boq) => boq.items ?? [])
  const exact = items.filter((item) => normalizeBoqDescription(item.itemName) === needle)
  if (exact.length > 0) return exact
  const compactNeedle = compactBoqDescription(description)
  const compactExact = items.filter((item) => compactBoqDescription(item.itemName) === compactNeedle)
  if (compactExact.length > 0) return compactExact
  if (needle.length < 24) return []
  return items.filter((item) => descriptionsMatchLoosely(item.itemName, description))
}

export function searchBoqDescriptions(projectId, query, limit = 40) {
  const needle = String(query ?? "").trim().toLowerCase()

  const seen = new Set()
  const matches = []

  for (const item of getProjectBoqs(projectId).flatMap((boq) => boq.items ?? [])) {
    const name = String(item.itemName ?? "").trim()
    if (!name) continue
    const key = normalizeBoqDescription(name)
    const itemKey = `${item.boqId ?? ""}::${item.boqItemId ?? item.id ?? ""}`
    if (!key || seen.has(itemKey)) continue

    const itemNo = String(item.itemNo ?? "").trim()
    const haystack = `${itemNo} ${name}`.toLowerCase()
    // Empty query lists BOQ descriptions so Tab can fill the first one.
    if (needle && !haystack.includes(needle)) continue

    seen.add(itemKey)
    const billRate = item.billRate ?? item.rate
    const hint = [
      itemNo ? `Bill ${itemNo}` : "",
      item.allowableRate != null ? `Allowable ${formatBoqRate(item.allowableRate)}` : "",
      billRate != null ? `Bill ${formatBoqRate(billRate)}` : "",
    ]
      .filter(Boolean)
      .join(" · ")
    matches.push({
      key: itemKey,
      value: name,
      boqId: item.boqId,
      boqItemId: item.boqItemId || item.id,
      itemNo,
      itemName: name,
      unit: String(item.unit ?? "").trim(),
      ...(hint ? { hint } : {}),
    })
    if (matches.length >= limit) break
  }

  return matches
}

export async function parseBoqFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase()
  const preferAllowable = looksLikeAllowableBoqName(file?.name)
  const stampAllowable = (items) => ensureAllowableRatesOnItems(items)

  if (extension === "pdf") {
    const body = new FormData()
    body.append("file", file)
    const response = await fetch("/api/boq/parse-pdf", { method: "POST", body })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(data.error || "Could not read that PDF. Use a text BOQ, not a scanned picture, or upload the Excel file.")
    }
    return stampAllowable(Array.isArray(data.items) ? data.items : [])
  }

  if (extension === "csv" || extension === "txt") {
    const text = await file.text()
    const matrix = text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((cell) => cell.replace(/^"|"$/g, "").trim()))

    return stampAllowable(parseBoqRows(matrix, { preferAllowable, preserveSourceRows: true }))
  }

  try {
    const XLSX = await import("xlsx")
    const buffer = await file.arrayBuffer()
    const workbook = XLSX.read(buffer, { type: "array" })
    const sheets = workbook.SheetNames.map((sheetName) => ({
      sheetName,
      matrix: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
        header: 1,
        defval: "",
        raw: false,
      }),
    }))
    const boqSheets = sheets.filter(({ matrix }) => findBoqHeaderRowIndex(matrix) >= 0)
    const selectedSheets = boqSheets.length > 0 ? boqSheets : sheets.slice(0, 1)
    const items = selectedSheets.flatMap(({ matrix }) =>
      parseBoqRows(matrix, { preferAllowable, preserveSourceRows: true })
    )
    return stampAllowable(
      items.map((item, index) => ({
        ...item,
        id: `boq-${index}-${String(item.itemName ?? "")
          .slice(0, 24)
          .replace(/\s+/g, "-")
          .toLowerCase()}`,
      }))
    )
  } catch {
    throw new Error("Could not read that file. Upload a PDF or Excel BOQ with description and rate columns.")
  }
}

function buildSearchText(rateRow) {
  return [rateRow.activityDescription, ...(rateRow.plantNames ?? [])]
    .filter(Boolean)
    .join(" ")
}

export function compareValuationRatesWithBoq(projectId, dayIds, rateRows, boqItems, period = "daily") {
  void projectId
  void dayIds
  const hasBoq = boqItems?.length > 0

  return rateRows.map((rateRow) => {
    const actualRate = rateRow.actualRate
    let bestMatch = null
    let bestScore = 0

    if (hasBoq) {
      const searchText = buildSearchText(rateRow)

      for (const boqItem of boqItems) {
        const forwardScore = keywordScore(searchText, boqItem.itemName)
        const reverseScore = keywordScore(boqItem.itemName, searchText)
        const activityScore = keywordScore(rateRow.activityDescription || "", boqItem.itemName)
        const score = Math.max(forwardScore, reverseScore, activityScore)

        if (score > bestScore) {
          bestScore = score
          bestMatch = boqItem
        }
      }
    }

    const exactMatch = hasBoq
      ? boqItems.find(
          (item) =>
            normalizeBoqDescription(item.itemName) ===
            normalizeBoqDescription(rateRow.activityDescription)
        )
      : null
    const matched = exactMatch ?? (bestScore >= 0.2 ? bestMatch : null)
    const allowableRate = matched?.allowableRate ?? null
    const billRate = matched?.billRate ?? matched?.rate ?? null
    const boqRate = billRate
    const actualProduction = rateRow.production ?? null
    const variance =
      typeof actualRate === "number" && typeof billRate === "number"
        ? Math.round((actualRate - billRate) * 10000) / 10000
        : null

    return {
      activityDescription: rateRow.activityDescription,
      actualRate,
      actualProduction,
      unit: rateRow.unit ?? "",
      boqItemName: matched?.itemName ?? "—",
      allowableRate,
      billRate,
      boqRate,
      boqUnit: matched?.unit ?? "",
      matchScore: exactMatch ? 100 : Math.round(bestScore * 100),
      variance,
      period,
    }
  })
}

/** @deprecated Use compareValuationRatesWithBoq with valuation rate rows */
export function compareRatesWithBoq(projectId, dayIds, rateRows, boqItems, period = "daily") {
  void projectId
  void dayIds

  const valuationRows = rateRows.map((row) => ({
    activityDescription: row.activityOnSite || row.plantName || "—",
    actualRate: row.dailyRate ?? row.scheduleRate ?? null,
    plantNames: row.plantName ? [row.plantName] : [],
  }))

  return compareValuationRatesWithBoq(projectId, dayIds, valuationRows, boqItems, period)
}

export function formatBoqRate(value) {
  if (value === "N/A") return "N/A"
  if (value === null || value === undefined || value === "") return "—"

  const number = typeof value === "number" ? value : Number(String(value).replace(/[^0-9.-]/g, ""))
  if (!Number.isFinite(number)) return "—"

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(number)
}

export function removeProjectBoq(projectId, boqId) {
  if (typeof window === "undefined") return false

  const store = readStore()
  const previousBoqs = normalizeProjectBoqs(store[projectId])
  const removed = previousBoqs.find((boq) => boq.id === boqId)
  const boqs = previousBoqs.filter((boq) => boq.id !== boqId)

  if (boqs.length === previousBoqs.length) {
    return false
  }

  const lastTemplate = snapshotBoqTemplate(removed) || store[projectId]?.lastTemplate || null
  if (boqs.length === 0) {
    store[projectId] = lastTemplate
      ? writeProjectBoqBucket(store[projectId], [], { lastTemplate })
      : undefined
    if (!store[projectId]) delete store[projectId]
  } else {
    store[projectId] = writeProjectBoqBucket(store[projectId], boqs, { lastTemplate })
  }

  writeStore(store, { allowEmptyBoq: true })
  return true
}

export function removeBoqsForProject(projectId) {
  if (typeof window === "undefined") return

  const store = readStore()
  delete store[projectId]
  writeStore(store, { allowEmptyBoq: Object.keys(store).length === 0 })
}

export function clearAllBoqs() {
  if (typeof window === "undefined") return
  removeGroveItem(BOQ_STORAGE_KEY)
}
