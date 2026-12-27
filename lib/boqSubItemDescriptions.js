/**
 * Fortress writing: a heading with sub-items keeps its own line, and that same
 * heading is written on every sub-item under it (pitches, pipe sizes, signs, kerbs).
 */

export function billKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/\.+$/g, "")
    .toLowerCase()
}

export function isAllCapsSectionTitle(text) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim()
  if (!value || /^bill\s*no/i.test(value)) return false
  const letters = value.replace(/[^A-Za-z]/g, "")
  return letters.length >= 4 && letters === letters.toUpperCase() && !/[a-z]/.test(value)
}

/** i) ii) a) a.) and "for Netball Pitch" lines are sub-items, not new headings. */
export function isBulletOrForSubItem(text) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim()
  if (!value) return false
  if (/^(?:[ivxlcdm]+|[a-z])\)/i.test(value)) return true
  if (/^[a-z]\.\)/i.test(value)) return true
  if (/^[a-z][.)]\s+/i.test(value)) return true
  if (/^for\s+/i.test(value)) return true
  return false
}

export function isStandaloneActivitySentence(text) {
  return /^(provide|excavate|clear|extra|remove|subgrade|sweep|supply|perform|allow|scarify|retro|anthills|unsuitable)\b/i.test(
    String(text ?? "").replace(/\s+/g, " ").trim()
  )
}

/**
 * The BOQ heading form wins when it is the stored line with the heading written in front.
 * A description the user rewrote to different words stays as they wrote it.
 */
export function preferHeadedDescription(stored, fromBoq) {
  const saved = String(stored ?? "").replace(/\s+/g, " ").trim()
  const next = String(fromBoq ?? "").replace(/\s+/g, " ").trim()
  if (!next) return saved
  if (!saved) return next
  const savedKey = saved.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  const nextKey = next.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  if (!savedKey || !nextKey) return saved || next
  if (savedKey === nextKey) return next
  if (nextKey.endsWith(savedKey) && next.length > saved.length) return next
  if (savedKey.endsWith(nextKey) && saved.length > next.length) return saved
  if (savedKey.length >= 8 && nextKey.includes(savedKey) && next.length > saved.length) return next
  if (nextKey.length >= 8 && savedKey.includes(nextKey) && saved.length > next.length) return saved
  return saved
}

/** Same as the heading rule, and a different saved wording from the other device is kept. */
export function keepExtendedDescription(existing, incoming) {
  const chosen = preferHeadedDescription(existing, incoming)
  const incomingText = String(incoming ?? "").replace(/\s+/g, " ").trim()
  if (!incomingText || chosen === incomingText) return chosen
  const existingKey = String(existing ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  const incomingKey = incomingText.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  const shorter = existingKey.length <= incomingKey.length ? existingKey : incomingKey
  const longer = shorter === existingKey ? incomingKey : existingKey
  if (shorter && (longer.endsWith(shorter) || longer.startsWith(shorter) || longer.includes(shorter))) {
    return chosen.length >= incomingText.length ? chosen : incomingText
  }
  return incomingText
}

export function descriptionsShareHeading(left, right) {
  const saved = String(left ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  const next = String(right ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  if (!saved || !next) return false
  if (saved === next) return true
  const shorter = saved.length <= next.length ? saved : next
  const longer = shorter === saved ? next : saved
  if (shorter.length < 8) return false
  return longer.startsWith(shorter) || longer.endsWith(shorter)
}

export function writeHeadingOnItem(heading, child) {
  const head = String(heading ?? "").replace(/\s+/g, " ").trim()
  const tail = String(child ?? "").replace(/\s+/g, " ").trim()
  if (!head) return tail
  if (!tail) return head
  if (tail.toLowerCase().startsWith(head.toLowerCase())) return tail
  return `${head} ${tail}`.replace(/\s+/g, " ").trim()
}

function descendsFrom(parent, child) {
  const parentKey = billKey(parent)
  const childKey = billKey(child)
  if (!parentKey || !childKey || childKey === parentKey) return false
  if (!childKey.startsWith(parentKey)) return false
  const next = childKey[parentKey.length]
  return next === "." || /[a-z]/i.test(next)
}

/**
 * Copy each heading onto the sub-items that sit under it.
 * A later numbered activity with its own sentence starts a new item and does not inherit the heading.
 */
export function applyHeadingTextToSubItems(items) {
  const list = Array.isArray(items) ? items : []
  let heading = null
  const out = []

  for (const item of list) {
    if (!item || typeof item !== "object") {
      out.push(item)
      continue
    }

    const name = String(item.itemName ?? "").replace(/\s+/g, " ").trim()
    const itemNo = String(item.itemNo ?? "").trim()

    if (item.isBillHeading || /^bill\s*no/i.test(name)) {
      heading = null
      out.push(item)
      continue
    }

    const bareSection = isAllCapsSectionTitle(name) && !itemNo
    if (item.isSectionHeader || bareSection) {
      if (bareSection) heading = null
      else if (name) heading = { bill: itemNo, text: name }
      else heading = null
      out.push(item)
      continue
    }

    if (!heading || !name) {
      if (!isBulletOrForSubItem(name)) heading = null
      out.push(item)
      continue
    }

    const subItem =
      isBulletOrForSubItem(name) ||
      !itemNo ||
      (descendsFrom(heading.bill, itemNo) && !isStandaloneActivitySentence(name))

    if (!subItem) {
      heading = null
      out.push(item)
      continue
    }

    out.push({
      ...item,
      itemName: writeHeadingOnItem(heading.text, name),
    })
  }

  return out
}
