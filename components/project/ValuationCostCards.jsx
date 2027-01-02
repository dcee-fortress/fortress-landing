import { formatQsOverviewCell, marginToneClassFromPercent } from "@/lib/qsOverview"

const COST_CARDS = [
  { label: "Bill cost", key: "billCost" },
  { label: "Allowable cost", key: "allowableCost" },
  { label: "Direct cost", key: "directCost" },
  { label: "Actual cost", key: "actualCost" },
]

export default function ValuationCostCards({ totals }) {
  const marginPercent = totals?.marginPercent
  const tone = marginToneClassFromPercent(marginPercent)
  const marginSurface = tone.includes("bg-") ? tone : `bg-white ${tone}`

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {COST_CARDS.map((card) => (
        <article
          key={card.key}
          className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-zinc-900 shadow-sm"
        >
          <p className="text-xs font-medium uppercase tracking-wide">{card.label}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">
            {formatQsOverviewCell(card.key, totals?.[card.key])}
          </p>
        </article>
      ))}
      <article
        className={`rounded-xl border border-zinc-200 px-4 py-3 shadow-sm sm:col-span-2 xl:col-span-1 ${marginSurface}`}
      >
        <p className="text-xs font-medium uppercase tracking-wide">Margin</p>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {formatQsOverviewCell("margin", totals?.margin)}
        </p>
        {marginPercent != null && marginPercent !== "" ? (
          <p className="mt-0.5 text-sm font-medium tabular-nums">
            {formatQsOverviewCell("marginPercent", marginPercent)}
          </p>
        ) : null}
      </article>
    </div>
  )
}
