/** Leading bill number: 1.26 and 1.6ii both belong to bill 1. */
export function billSectionKey(itemNo) {
  const match = String(itemNo ?? "")
    .trim()
    .match(/^(\d+)/)
  return match ? match[1] : ""
}

export function sectionTotalLabel(sectionKey) {
  if (sectionKey === "1") return "Total for roads and stormwater"
  if (sectionKey === "2") return "Total for Junction, Bus Bays and Nirvana Road Upgrade"
  return sectionKey ? `Total for bill ${sectionKey}` : "Total"
}

export function sectionSummaryLabel(sectionKey) {
  if (sectionKey === "1") return "Internal roads & storm water drainage"
  if (sectionKey === "2") return "Junction, Bus Bays and Nirvana Road Upgrade"
  return sectionKey ? `Bill ${sectionKey}` : "Bill"
}

function addCost(total, value) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return total
  return (total ?? 0) + numeric
}

function roundCost(value) {
  if (value == null) return null
  return Math.round(value * 100) / 100
}

/**
 * Insert a section total after each bill group, then a Bill Summary and the project Total.
 * Total and summary rows are display lines. They are not BOQ activities.
 */
export function withBillSectionTotals(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : []
  const billOf = options.billOf ?? ((row) => row?.itemNo ?? row?.billNo ?? "")
  const isActivity = options.isActivity ?? ((row) => !row?.isSectionTotal && !row?.isBillSummary && !row?.isProjectTotal)
  const costOf = options.costOf ?? ((row) => row)
  const output = []
  const sections = []
  let currentKey = ""
  let bucket = []

  const flush = () => {
    if (!currentKey || bucket.length === 0) {
      bucket = []
      return
    }
    const costs = {
      billCost: null,
      allowableCost: null,
      actualCost: null,
      directCost: null,
    }
    for (const row of bucket) {
      const cost = costOf(row) || {}
      costs.billCost = addCost(costs.billCost, cost.billCost)
      costs.allowableCost = addCost(costs.allowableCost, cost.allowableCost)
      costs.actualCost = addCost(costs.actualCost, cost.actualCost)
      costs.directCost = addCost(costs.directCost, cost.directCost)
    }
    const totals = {
      billCost: roundCost(costs.billCost),
      allowableCost: roundCost(costs.allowableCost),
      actualCost: roundCost(costs.actualCost),
      directCost: roundCost(costs.directCost),
    }
    sections.push({ key: currentKey, ...totals })
    output.push({
      id: `section-total-${currentKey}`,
      isSectionTotal: true,
      sectionKey: currentKey,
      itemName: sectionTotalLabel(currentKey),
      activityDescription: sectionTotalLabel(currentKey),
      billNo: "",
      itemNo: "",
      ...totals,
    })
    bucket = []
  }

  for (const row of list) {
    if (!isActivity(row)) {
      output.push(row)
      continue
    }
    const key = billSectionKey(billOf(row))
    if (key && currentKey && key !== currentKey) flush()
    if (key) currentKey = key
    output.push(row)
    if (key) bucket.push(row)
  }
  flush()

  if (sections.length === 0) return output

  output.push({
    id: "bill-summary-heading",
    isBillSummary: true,
    isBillSummaryHeading: true,
    itemName: "Bill Summary",
    activityDescription: "Bill Summary",
    billNo: "",
    itemNo: "",
  })

  const project = { billCost: null, allowableCost: null, actualCost: null, directCost: null }
  for (const section of sections) {
    project.billCost = addCost(project.billCost, section.billCost)
    project.allowableCost = addCost(project.allowableCost, section.allowableCost)
    project.actualCost = addCost(project.actualCost, section.actualCost)
    project.directCost = addCost(project.directCost, section.directCost)
    output.push({
      id: `bill-summary-${section.key}`,
      isBillSummary: true,
      sectionKey: section.key,
      itemName: sectionSummaryLabel(section.key),
      activityDescription: sectionSummaryLabel(section.key),
      billNo: "",
      itemNo: "",
      billCost: section.billCost,
      allowableCost: section.allowableCost,
      actualCost: section.actualCost,
      directCost: section.directCost,
    })
  }

  output.push({
    id: "project-total",
    isProjectTotal: true,
    itemName: "Total",
    activityDescription: "Total",
    billNo: "",
    itemNo: "",
    billCost: roundCost(project.billCost),
    allowableCost: roundCost(project.allowableCost),
    actualCost: roundCost(project.actualCost),
    directCost: roundCost(project.directCost),
  })

  return output
}

export function isBillDisplayRow(row) {
  return Boolean(row?.isSectionTotal || row?.isBillSummary || row?.isProjectTotal)
}
