import { isRodcroftHost, isRodcroftProjectPath, isRodcroftShellHost, RODCROFT_PROJECT_PATH } from "@/lib/hostApps"
import {
  DASHBOARD_VIEWS,
  PROJECT_HOME_HUBS,
  getCashBookPeriodHref,
  getCeoWeeklyValuationsHref,
  getDashboardHref,
  getDailyFileHref,
  getEquipmentInUseHref,
  getGoodsAnalysisHref,
  getGoodsReceivedDailyHref,
  getInductionRegistersHref,
  getLaborRegistersHref,
  getMaterialAnalysisHref,
  getMaterialRegisterPeriodHref,
  getMaterialSiteHref,
  getMonthlyFileHref,
  getPlantCostHref,
  getPlantHoursHref,
  getPlantOperatorsHref,
  getPlantScheduleHref,
  getPpeIssuedHref,
  getPpeReceivedHref,
  getPpeRegistersHref,
  getProjectHomeHref,
  getQsOverviewHref,
  getSafetyHealthHref,
  getSafetyReportsHref,
  getSheqIncidentReportHref,
  getSheqSiteInspectionReportHref,
  getSheqWeeklyReportHref,
  getSiteStaffRegistersHref,
  getValuationsProjectToDateHref,
  getWeeklyFileHref,
  getWeeklyProgressReportsHref,
} from "@/lib/projectRoutes"

const WARM_KEY = "rodcroft-offline-shell-v2-at"
const FULL_WARM_MS = 6 * 60 * 60 * 1000
const PERIODS = ["daily", "weekly", "monthly", "project-to-date"]

function rodcroftShellHost(hostname) {
  return isRodcroftShellHost(hostname)
}

function projectIdFromPath(pathname) {
  const match = String(pathname || "").match(/^\/project\/([^/]+)/)
  return match ? match[1] : ""
}

function dateKey(path) {
  const matches = String(path || "").match(/\d{4}-\d{2}(?:-\d{2})?/g)
  return matches ? matches[matches.length - 1] : ""
}

function linksFromHtml(html, projectId) {
  const found = []
  const re = /href="(\/project\/[^"#?\s]+)/g
  let match = re.exec(html)
  while (match) {
    const path = match[1].replace(/\/$/, "")
    if (path.startsWith(`/project/${projectId}/`) || path === `/project/${projectId}`) {
      found.push(path)
    }
    match = re.exec(html)
  }
  return found
}

function interfaceSeeds(projectId) {
  const paths = new Set([getProjectHomeHref(projectId), "/~offline"])
  for (const hub of PROJECT_HOME_HUBS) paths.add(getDashboardHref(projectId, hub.view))
  for (const view of Object.keys(DASHBOARD_VIEWS)) paths.add(getDashboardHref(projectId, view))
  for (const period of PERIODS) {
    paths.add(`${getQsOverviewHref(projectId)}/${period}`)
    paths.add(`${getDashboardHref(projectId, "fuel-schedule")}/${period}`)
    paths.add(`${getDashboardHref(projectId, "site-reports")}/${period}`)
    paths.add(getCashBookPeriodHref(projectId, "petty-cash", period))
    paths.add(getCashBookPeriodHref(projectId, "food-cash", period))
    paths.add(getMaterialRegisterPeriodHref(projectId, "received", period))
    paths.add(getMaterialRegisterPeriodHref(projectId, "bulk", period))
    paths.add(`${getMaterialSiteHref(projectId)}/${period}`)
  }
  ;[
    getPlantHoursHref(projectId),
    getPlantCostHref(projectId),
    getEquipmentInUseHref(projectId),
    getWeeklyProgressReportsHref(projectId),
    getValuationsProjectToDateHref(projectId),
    getCeoWeeklyValuationsHref(projectId),
    getGoodsReceivedDailyHref(projectId),
    getMaterialAnalysisHref(projectId),
    getGoodsAnalysisHref(projectId),
    getSafetyHealthHref(projectId),
    getPpeRegistersHref(projectId),
    getSiteStaffRegistersHref(projectId),
    getLaborRegistersHref(projectId),
    getPlantScheduleHref(projectId),
    getPlantOperatorsHref(projectId),
    getSafetyReportsHref(projectId),
    getSheqSiteInspectionReportHref(projectId),
    getSheqIncidentReportHref(projectId),
    getSheqWeeklyReportHref(projectId),
    getInductionRegistersHref(projectId),
    getPpeReceivedHref(projectId),
    getPpeIssuedHref(projectId),
  ].forEach((path) => paths.add(path))
  return [...paths]
}

async function savedFilePaths(projectId) {
  try {
    const { getDailyFiles, getWeeklyFiles, getMonthlyFiles } = await import("@/lib/projectFiles")
    const days = (getDailyFiles(projectId) || [])
      .map((file) => file?.id)
      .filter(Boolean)
      .sort()
      .map((dayId) => getDailyFileHref(projectId, dayId))
    const weeks = (getWeeklyFiles(projectId) || [])
      .map((file) => file?.id)
      .filter(Boolean)
      .sort()
      .map((weekId) => getWeeklyFileHref(projectId, weekId))
    const months = (getMonthlyFiles(projectId) || [])
      .map((file) => file?.id)
      .filter(Boolean)
      .sort()
      .map((monthId) => getMonthlyFileHref(projectId, monthId))
    return [...days, ...weeks, ...months]
  } catch {
    return []
  }
}

function rememberLink(path, seen, extras, files, entries) {
  if (!path || seen.has(path)) return
  seen.add(path)
  if (/\/(hourly|entry)\//.test(path) || /\/material-schedule\//.test(path)) {
    entries.push(path)
    return
  }
  if (/\d{4}-\d{2}/.test(path)) {
    files.push(path)
    return
  }
  extras.push(path)
}

async function saveDocument(path) {
  const [htmlResult] = await Promise.allSettled([
    fetch(path, {
      credentials: "same-origin",
      headers: { Accept: "text/html" },
    }),
    fetch(path, {
      credentials: "same-origin",
      headers: {
        RSC: "1",
        Accept: "text/x-component",
      },
    }),
  ])
  if (htmlResult.status !== "fulfilled" || !htmlResult.value?.ok) return ""
  try {
    return await htmlResult.value.text()
  } catch {
    return ""
  }
}

async function savePaths(paths, isCancelled, onHtml) {
  for (const path of paths) {
    if (isCancelled()) return false
    let html = ""
    try {
      html = await saveDocument(path)
    } catch {
      html = ""
    }
    if (html && onHtml) onHtml(html)
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  return !isCancelled()
}

/**
 * While the phone is online, store the Rodcroft screens on the device.
 * After that, the installed app opens those screens with no internet.
 * Live sync stays on the data queue, not on opening the interface.
 */
export async function warmInstalledRodcroftApp({ isCancelled } = {}) {
  if (typeof window === "undefined") return
  if (
    !rodcroftShellHost(window.location.hostname) &&
    !isRodcroftProjectPath(window.location.pathname)
  ) {
    return
  }
  const projectId =
    projectIdFromPath(window.location.pathname) ||
    (isRodcroftHost(window.location.hostname) ? RODCROFT_PROJECT_PATH.split("/").pop() : "")
  if (!projectId) return

  const stop = () => Boolean(isCancelled?.()) || navigator.onLine === false
  if (stop()) return

  let last = 0
  try {
    last = Number(window.localStorage.getItem(WARM_KEY) || 0)
  } catch {
    last = 0
  }
  const full = Date.now() - last > FULL_WARM_MS
  // Screens already saved on this device stay put. Re-fetching every page on
  // each open saturated the network and made navigation stick.
  if (!full) return
  const seeds = interfaceSeeds(projectId)
  const saved = await savedFilePaths(projectId)
  const current = window.location.pathname
  const daily = saved.filter((path) => /\/daily-value\/\d{4}-\d{2}-\d{2}$/.test(path)).slice(-400)
  const listed = saved.filter((path) => !/\/daily-value\/\d{4}-\d{2}-\d{2}$/.test(path))
  const home = `/project/${projectId}`
  const first = [...new Set([current, home, "/", ...seeds, ...listed, ...daily])]

  const seen = new Set(first)
  const extras = []
  const files = []
  const entries = []
  const collect = (html) => {
    for (const path of linksFromHtml(html, projectId)) {
      rememberLink(path, seen, extras, files, entries)
    }
  }

  const finishedSeeds = await savePaths(first, stop, collect)
  if (!finishedSeeds || stop()) return

  if (full) {
    const finishedExtras = await savePaths(extras.slice(0, 400), stop, collect)
    if (!finishedExtras || stop()) return
    files.sort((a, b) => dateKey(b).localeCompare(dateKey(a)))
    const finishedFiles = await savePaths(files.slice(0, 400), stop, collect)
    if (!finishedFiles || stop()) return
  }

  entries.sort((a, b) => dateKey(b).localeCompare(dateKey(a)))
  const finishedEntries = await savePaths(entries.slice(0, full ? 400 : 80), stop)
  if (!full || !finishedEntries || stop()) return
  try {
    window.localStorage.setItem(WARM_KEY, String(Date.now()))
  } catch {
    /* the next online open will save again */
  }
}
