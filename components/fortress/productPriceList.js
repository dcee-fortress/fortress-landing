/**
 * Default fabrication material prices from Pricing files/product price list1.xlsx
 * (Zantac Engineering — Product Price List).
 * Stock-length rows keep the sheet's unit price (per 13m or per 6m), not a per-metre rate.
 */

import { averagePrice, hasPrice, parsePrice, priceFromRange } from '../../lib/averagePrice.js'

export const PRODUCT_PRICE_LIST = [
  { priceKey: 'ms2mm', name: '2mm ms', price: 60, kind: 'sheet', thickness: 2 },
  { priceKey: 'ms3mm', name: '3mm ms', price: 70, kind: 'sheet', thickness: 3 },
  { priceKey: 'ms4mm', name: '4mm ms', price: 120, kind: 'sheet', thickness: 4 },
  { priceKey: 'ms4_5mm', name: '4.5mm ms', price: 135, kind: 'sheet', thickness: 4.5 },
  { priceKey: 'ms6mm', name: '6mm ms', price: 190, kind: 'sheet', thickness: 6 },
  { priceKey: 'ms8mm', name: '8mm ms', price: 230, kind: 'sheet', thickness: 8 },
  { priceKey: 'ms10mm', name: '10mm ms', price: 280, kind: 'sheet', thickness: 10 },
  { priceKey: 'ms12mm', name: '12mm ms', price: 350, kind: 'sheet', thickness: 12 },
  { priceKey: 'ms16mm', name: '16mm ms', price: 580, kind: 'sheet', thickness: 16 },
  { priceKey: 'ms20mm', name: '20mm ms', price: 780, kind: 'sheet', thickness: 20 },
  {
    priceKey: 'ub254x146x31',
    name: '254x146x31 kg/m',
    price: 565,
    kind: 'section',
    unit: '13m length',
    stockM: 13,
    test: /254\s*[x×]\s*146/,
  },
  {
    priceKey: 'ub203x133x25',
    name: '203x133x25 kg/m',
    price: 456,
    kind: 'section',
    unit: '13m length',
    stockM: 13,
    test: /203\s*[x×]\s*133/,
  },
  {
    priceKey: 'uc152x152x20',
    name: '152x152x20 UC',
    price: 457,
    kind: 'section',
    unit: '13m length',
    stockM: 13,
    test: /152\s*[x×]\s*152/,
  },
  {
    priceKey: 'angle70x70x6',
    name: '70x70x6 Angle',
    price: 51,
    kind: 'section',
    unit: '6m length',
    stockM: 6,
    test: /70\s*[x×]\s*70/,
  },
  {
    priceKey: 'tube40x40x1_5',
    name: '40x40x1.5 tube',
    price: 18,
    kind: 'section',
    unit: 'each',
    test: /40\s*[x×]\s*40/,
  },
].map((item) => {
  const record = priceFromRange(item.price, item.price)
  return { ...item, ...record, price: record.average_price }
})

export const productPricingDefaults = () =>
  Object.fromEntries(PRODUCT_PRICE_LIST.map((item) => [item.priceKey, String(item.average_price)]))

const normalizeMaterialText = (text = '') =>
  String(text)
    .toLowerCase()
    .replace(/×/g, 'x')
    .replace(/\s+/g, ' ')
    .trim()

const sheetThicknesses = (text) =>
  [...text.matchAll(/(\d+(?:\.\d+)?)\s*mm/g)].map((match) => Number(match[1]))

const looksLikeSheet = (text) =>
  (/\bms\b|mild steel|\bsheet\b/.test(text) || /\d+(?:\.\d+)?\s*mm\s*ms/.test(text)) &&
  !/tube|angle|beam|channel|\bub\b|\buc\b/.test(text)

/** Match a material description to a product on the price list. */
export const matchProductPrice = (text = '') => {
  const hay = normalizeMaterialText(text)
  if (!hay) return null
  const section = PRODUCT_PRICE_LIST.find((item) => item.kind === 'section' && item.test?.test(hay))
  if (section) return section
  if (!looksLikeSheet(hay)) return null
  const thicknesses = sheetThicknesses(hay)
  if (!thicknesses.length) return null
  return (
    PRODUCT_PRICE_LIST.find(
      (item) => item.kind === 'sheet' && thicknesses.some((value) => value === item.thickness),
    ) || null
  )
}

/** Catalog price, unless this product's saved price has been edited. */
export const resolveMaterialRate = (material = '', priceKey = '', pricing = {}) => {
  const product = matchProductPrice(material)
  if (product) {
    const saved = pricing?.[product.priceKey]
    const source = parsePrice(hasPrice(saved) ? saved : product)
    return { price: averagePrice(source), source, product, priceKey: product.priceKey }
  }
  const source = parsePrice(pricing?.[priceKey])
  return {
    price: averagePrice(source),
    source,
    product: null,
    priceKey: priceKey || '',
  }
}

/** Turn a metre take-off into stock lengths when the list price is per 13m or per 6m. */
export const stockLengthQuantity = (meters, product) => {
  const length = Number(meters)
  if (!(product?.stockM > 0) || !Number.isFinite(length)) return null
  const count = length / product.stockM
  const rounded = Math.round(count * 100) / 100
  return {
    quantity: rounded,
    quantityLabel: `${rounded} × ${product.stockM}m`,
    priceUnit: product.unit,
  }
}
