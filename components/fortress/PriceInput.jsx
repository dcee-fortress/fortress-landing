import { useState } from 'react'
import { cleanPriceInput, formatMoney, hasPrice } from '@/lib/averagePrice'

/** Shows one price, such as $12.00. While focused it takes a plain number. */
export default function PriceInput({ value, onChange, label, disabled = false }) {
  const [draft, setDraft] = useState(null)
  const raw = value == null ? '' : String(value)
  const shown = hasPrice(raw) ? formatMoney(Number(raw)) : raw
  return (
    <input
      type="text"
      inputMode="decimal"
      className="price-input"
      value={draft ?? shown}
      disabled={disabled}
      aria-label={label}
      onFocus={() => setDraft(raw)}
      onChange={(event) => {
        const next = cleanPriceInput(event.target.value)
        setDraft(next)
        if (next !== raw) onChange?.(next)
      }}
      onBlur={() => {
        // Leaving the box empty returns to the library price.
        if (draft != null && !hasPrice(draft)) onChange?.(null)
        setDraft(null)
      }}
    />
  )
}
