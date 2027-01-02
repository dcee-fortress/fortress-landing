/**
 * Quiet placeholder while a page opens. Saved pages open within moments, so the
 * spinner only appears when loading takes noticeably longer.
 */
export default function DataEntrySkeleton({ className = "" }) {
  return (
    <div
      role="status"
      className={`app-page-frame flex min-h-[calc(100dvh-var(--app-header-height,3.5rem))] items-start justify-center text-zinc-900 ${className}`}
      aria-busy="true"
      aria-label="Loading saved data"
    >
      <span className="app-loading-delayed mt-24 block h-6 w-6">
        <span className="block h-6 w-6 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-700" />
      </span>
    </div>
  )
}
