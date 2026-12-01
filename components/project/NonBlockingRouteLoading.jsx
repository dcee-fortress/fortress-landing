/**
 * Next.js route `loading.jsx` fallback.
 * Return null so soft navigations never tear down the open Rodcroft UI
 * (WhatsApp-style: keep the shell interactive while the next page paints).
 */
export default function NonBlockingRouteLoading() {
  return null
}
