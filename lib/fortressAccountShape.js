/** Fields sent to Supabase. The password stays out of the stored account document. */
export function accountForSync(account) {
  if (!account || typeof account !== "object") return null
  const next = { ...account }
  delete next.password
  return next
}

const MAX_ACCOUNT_CHARS = 3_500_000

function stripDataUrls(value) {
  if (typeof value === "string") return value.startsWith("data:") ? "" : value
  if (Array.isArray(value)) return value.map(stripDataUrls)
  if (!value || typeof value !== "object") return value
  const next = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === "password") continue
    next[key] = stripDataUrls(item)
  }
  return next
}

/** Keep the account record. Drop embedded photos only when the document is too large to store. */
export function prepareAccountData(account) {
  const clean = accountForSync(account)
  if (!clean) return null
  if (JSON.stringify(clean).length <= MAX_ACCOUNT_CHARS) return clean
  return stripDataUrls(clean)
}
