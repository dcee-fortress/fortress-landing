import { APP_BRAND } from "@/lib/appBrand"
import DataEntrySkeleton from "@/components/project/DataEntrySkeleton"

/**
 * Instant loading shell. Data-entry routes use a table skeleton so the page
 * feels open from cache while background sync finishes.
 */
export default function PageLoadingShell({
  className = "",
  variant = "data-entry",
  rows,
  columns,
}) {
  if (variant === "brand") {
    return (
      <div
        className={`flex min-h-[calc(100dvh-var(--app-header-height,3.5rem))] items-center justify-center bg-zinc-50 ${className}`}
      >
        <p
          className="brand-wordmark brand-wordmark--pulse"
          aria-label={APP_BRAND}
          suppressHydrationWarning
        >
          {APP_BRAND}
        </p>
      </div>
    )
  }

  return <DataEntrySkeleton className={className} rows={rows} columns={columns} />
}
