import { APP_BRAND } from "@/lib/appBrand"
import DataEntrySkeleton from "@/components/project/DataEntrySkeleton"

/** Quiet loading shell shown only until the saved page can paint. */
export default function PageLoadingShell({ className = "", variant = "data-entry" }) {
  if (variant === "brand") {
    return (
      <div
        className={`flex min-h-[calc(100dvh-var(--app-header-height,3.5rem))] items-center justify-center bg-zinc-50 ${className}`}
      >
        <p
          className="brand-wordmark"
          aria-label={APP_BRAND}
          suppressHydrationWarning
        >
          {APP_BRAND}
        </p>
      </div>
    )
  }

  return <DataEntrySkeleton className={className} />
}
