/** One average price for every Fortress price. Low and high prices are kept only as the source. */

export const USER_PRICE = "USER PRICE"
export const PRICE_BASIS = "average"

/** Round money to 2 decimals, half up, without floating-point drift (0.825 -> 0.83). */
export function roundMoney(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const cents = Math.round(Number((Math.abs(n) * 100).toPrecision(12)))
  return (n < 0 ? -cents : cents) / 100
}

/** 1200 -> "1,200.00" */
export function formatAmount(value) {
  return roundMoney(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 1200 -> "$1,200.00" */
export function formatMoney(value) {
  return `$${formatAmount(value)}`
}

const AMOUNT = String.raw`(?:US\$|USD|\$)?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)`
const RANGE = new RegExp(String.raw`^${AMOUNT}\s*(?:-|–|—|to)\s*${AMOUNT}$`, "i")
const SINGLE = new RegExp(String.raw`^${AMOUNT}$`, "i")
const toNumber = (text) => Number(String(text).replace(/,/g, ""))

/** A single amount, or null when the value holds no price. */
function amountOf(value) {
  if (value == null || typeof value === "boolean" || typeof value === "object") return null
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null
  const match = String(value).trim().match(SINGLE)
  return match ? toNumber(match[1]) : null
}

/** Build { low_price, high_price, average_price }. One known price is its own average. */
export function priceFromRange(low, high) {
  const a = amountOf(low)
  const b = amountOf(high)
  const first = a ?? b ?? 0
  const second = b ?? a ?? 0
  const lowPrice = Math.min(first, second)
  const highPrice = Math.max(first, second)
  return {
    low_price: lowPrice,
    high_price: highPrice,
    average_price: roundMoney((lowPrice + highPrice) / 2),
  }
}

export const isUserPrice = (record) => record?.price_status === USER_PRICE

/**
 * Read any price: 12, "12", "$10-$14", or a stored { low_price, high_price, average_price }.
 * The average is recalculated from the range unless the user set the price.
 */
export function parsePrice(value) {
  if (value && typeof value === "object") {
    const low = amountOf(value.low_price ?? value.priceMin)
    const high = amountOf(value.high_price ?? value.priceMax)
    const stored = amountOf(value.average_price)
    if (low == null && high == null) {
      const single = priceFromRange(stored ?? 0)
      return isUserPrice(value) ? { ...single, price_status: USER_PRICE } : single
    }
    const range = priceFromRange(low, high)
    return isUserPrice(value) && stored != null ? { ...range, average_price: roundMoney(stored), price_status: USER_PRICE } : range
  }
  if (typeof value === "string") {
    const match = value.trim().match(RANGE)
    if (match) return priceFromRange(toNumber(match[1]), toNumber(match[2]))
  }
  return priceFromRange(amountOf(value) ?? 0)
}

export function hasPrice(value) {
  if (value && typeof value === "object") {
    return [value.low_price, value.high_price, value.average_price, value.priceMin, value.priceMax].some((v) => amountOf(v) != null)
  }
  if (typeof value === "string" && RANGE.test(value.trim())) return true
  return amountOf(value) != null
}

/** The only price used in calculations. */
export function averagePrice(value) {
  if (value && typeof value === "object" && amountOf(value.average_price) != null) return roundMoney(amountOf(value.average_price))
  return parsePrice(value).average_price
}

export function withUserPrice(record, price) {
  const { low_price, high_price } = parsePrice(record)
  return { low_price, high_price, average_price: averagePrice(price), price_status: USER_PRICE }
}

/** Re-read a price from the pricing file. A user price survives. */
export function rereadPrice(current, incoming) {
  const next = parsePrice(incoming)
  if (!isUserPrice(current)) return next
  return withUserPrice(next, current.average_price)
}

export function lineTotal(quantity, price) {
  return roundMoney((Number(quantity) || 0) * averagePrice(price))
}

const owns = (map, id) => Boolean(map) && Object.prototype.hasOwnProperty.call(map, id)

/**
 * Price one quotation row. `userPrices` holds edits made by the user.
 * `legacyPrices` holds older saved values, which also contain seeded defaults.
 */
export function priceRow({ id, quantity, source, userPrices, legacyPrices, legacyDefaults = [] }) {
  const record = parsePrice(source)
  let edited = owns(userPrices, id)
  let raw = edited ? userPrices[id] : undefined
  if (!edited && owns(legacyPrices, id)) {
    const legacy = amountOf(legacyPrices[id])
    const defaults = [record.low_price, record.average_price, ...legacyDefaults].map(Number)
    if (legacy != null && legacy > 0 && !defaults.some((d) => Math.abs(d - legacy) < 0.0005)) {
      edited = true
      raw = legacyPrices[id]
    }
  }
  const unitPrice = edited ? averagePrice(raw) : record.average_price
  const userPrice = edited || isUserPrice(record)
  const totalPrice = lineTotal(quantity, unitPrice)
  return {
    low_price: record.low_price,
    high_price: record.high_price,
    average_price: unitPrice,
    unitPrice,
    unitPriceInput: edited ? String(raw ?? "") : unitPrice ? unitPrice.toFixed(2) : "",
    totalPrice,
    totalPriceLabel: formatMoney(totalPrice),
    userPrice,
    userEdited: edited,
  }
}

/** Keep digits and one decimal point while typing. */
export function cleanPriceInput(value) {
  const [whole, ...rest] = String(value ?? "").replace(/[^\d.]/g, "").split(".")
  return rest.length ? `${whole}.${rest.join("")}` : whole
}
