export function parseHoursValue(value) {
  if (value === null || value === undefined || value === "") return null

  const asString = String(value).trim()
  if (!asString) return null

  if (asString.includes(":")) {
    const [hoursPart, minutesPart = "0"] = asString.split(":")
    const hours = Number(hoursPart)
    const minutes = Number(minutesPart)

    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null

    return Math.round((hours + minutes / 60) * 100) / 100
  }

  const parsed = Number(asString.replace(/,/g, ""))
  return Number.isFinite(parsed) ? parsed : null
}

export function calculateOperatingHours(startHours, finishHours) {
  const start = parseHoursValue(startHours)
  const finish = parseHoursValue(finishHours)

  if (start === null || finish === null) {
    return null
  }

  const diff = Math.round((finish - start) * 100) / 100
  return diff >= 0 ? diff : null
}

export function formatOperatingHours(hours) {
  if (hours === null || hours === undefined) return "—"
  const rounded = Math.round(hours * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)
}
