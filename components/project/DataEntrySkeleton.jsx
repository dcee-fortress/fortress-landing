/**
 * Instant shell for data-entry pages while cached UI paints and live sync finishes.
 * Prefer this over a blank brand pulse when the page layout is table / form shaped.
 */
export default function DataEntrySkeleton({
  rows = 8,
  columns = 5,
  title = true,
  className = "",
}) {
  return (
    <div
      className={`app-page-frame min-h-[calc(100dvh-var(--app-header-height,3.5rem))] bg-zinc-50 text-zinc-900 ${className}`}
      aria-busy="true"
      aria-label="Loading saved data"
    >
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {title ? (
          <div className="mb-6 space-y-2">
            <div className="h-3 w-24 animate-pulse rounded bg-zinc-200" />
            <div className="h-8 w-64 max-w-full animate-pulse rounded bg-zinc-200" />
            <div className="h-4 w-40 max-w-full animate-pulse rounded bg-zinc-100" />
          </div>
        ) : null}

        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
          <div className="grid gap-0 border-b border-zinc-100 bg-zinc-50 px-3 py-3 sm:grid-cols-[repeat(var(--skel-cols),minmax(0,1fr))]"
            style={{ ["--skel-cols"]: columns }}
          >
            {Array.from({ length: columns }).map((_, index) => (
              <div
                key={`h-${index}`}
                className="mb-2 h-3 w-[70%] animate-pulse rounded bg-zinc-200 sm:mb-0"
              />
            ))}
          </div>

          <div className="divide-y divide-zinc-100">
            {Array.from({ length: rows }).map((_, rowIndex) => (
              <div
                key={`r-${rowIndex}`}
                className="grid gap-2 px-3 py-3 sm:grid-cols-[repeat(var(--skel-cols),minmax(0,1fr))] sm:gap-3"
                style={{ ["--skel-cols"]: columns }}
              >
                {Array.from({ length: columns }).map((__, colIndex) => (
                  <div
                    key={`c-${rowIndex}-${colIndex}`}
                    className="h-4 animate-pulse rounded bg-zinc-100"
                    style={{ width: `${55 + ((rowIndex + colIndex) % 4) * 10}%` }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-zinc-500">
          Opening saved copy on this device… syncing in the background.
        </p>
      </div>
    </div>
  )
}
