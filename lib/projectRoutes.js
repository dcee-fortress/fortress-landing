export const DASHBOARD_VIEWS = {
  "project-to-date": {
    label: "Project to date valuations",
    description: "Cumulative cost incurred for the project to date",
    icon: "hard-hat",
  },
  "monthly-value": {
    label: "Monthly valuations",
    description: "Completed monthly valuation reports from project start",
    icon: "calendar-days",
  },
  "weekly-value": {
    label: "Weekly valuations",
    description: "Completed weekly valuation reports in 7-day periods",
    icon: "calendar-range",
  },
  "daily-value": {
    label: "Daily valuations",
    description: "Completed daily valuation reports from project start",
    icon: "clock",
  },
  "progress-reports": {
    label: "Progress Reports",
    description: "Weekly progress summaries with target plans and attachments",
    icon: "file-text",
  },
  "rate-analysis": {
    label: "Rate analysis",
    description: "Upload a BOQ from PDF or Excel and build actual cost from its descriptions",
    icon: "chart-bar",
  },
  valuations: {
    label: "Valuations",
    description: "Open earned value dashboards for monthly, weekly, and daily reports",
    icon: "chart-bar",
  },
  "plant-on-site": {
    label: "Plant on Site",
    description: "Register plant operators, record plant hours, and track fuel costs",
    icon: "truck",
  },
  "qs-engineering": {
    label: "Quantity Survey",
    description: "Valuations, QS schedules, plant on site, and site reports",
    icon: "hard-hat",
  },
  "site-reports": {
    label: "Site reports",
    description: "Daily, weekly, and monthly site reports rolled from site entries",
    icon: "file-text",
  },
  engineering: {
    label: "Engineering",
    description: "Progress reports for this project",
    icon: "file-text",
  },
  finance: {
    label: "Finance",
    description: "Cash books and purchases",
    icon: "wallet",
  },
  "cash-books": {
    label: "Cash books",
    description: "Petty cash and food cash",
    icon: "book-open",
  },
  "food-cash": {
    label: "Food cash",
    description: "Record and track food cash for this project",
    icon: "utensils",
  },
  "petty-cash": {
    label: "Petty cash",
    description: "Record and track petty cash for this project",
    icon: "banknote",
  },
  "goods-received": {
    label: "Goods received",
    description: "Record goods received for this project",
    icon: "package",
  },
  "goods-requested": {
    label: "Goods requested",
    description: "Record goods requested for this project",
    icon: "package",
  },
  purchases: {
    label: "Purchases",
    description: "Purchases for this project",
    icon: "package",
  },
  "goods-analysis": {
    label: "Fuel analysis",
    description: "Fuel left and the cost of fuel left from the live dashboards",
    icon: "chart-bar",
  },
  "qs-schedules": {
    label: "QS Schedules",
    description: "Material schedule and fuel schedule",
    icon: "table",
  },
  "qs-overview": {
    label: "HEAD QS OVERVIEW",
    description: "Head QS overview with daily, weekly, monthly, and project-to-date margins",
    icon: "chart-bar",
  },
  "fuel-schedule": {
    label: "Fuel schedule",
    description: "Fuel consumed project to date and daily files",
    icon: "table",
  },
  "material-schedule": {
    label: "Material schedule",
    description: "Material planned, material received, material on site, and material analysis",
    icon: "package",
  },
  "safety-health": {
    label: "Safety & Health",
    description: "Site staff attendance and safety modules",
    icon: "shield",
  },
}

export const PROJECT_HOME_HUBS = [
  {
    view: "ceo-dashboards",
    label: "Site control",
    description: "Project to date valuations and project to date status",
    icon: "chart-bar",
    iconClassName: "app-icon-tile--neutral",
  },
  {
    view: "qs-engineering",
    label: "Quantity Survey",
    description: "Valuations, QS schedules, plant on site, and site reports",
    icon: "hard-hat",
    iconClassName: "app-icon-tile--neutral",
  },
  {
    view: "safety-health",
    label: "Safety & Health",
    description: "Site staff attendance and safety modules",
    icon: "shield",
    iconClassName: "app-icon-tile--neutral",
  },
]

export const FINANCE_MODULES = [
  {
    view: "cash-books",
    label: "Cash books",
    description: "Petty cash and food cash for this project",
    icon: "book-open",
  },
  {
    view: "purchases",
    label: "Purchases",
    description: "Purchases for this project",
    icon: "package",
  },
]

export const PURCHASES_MODULES = []

export const CASH_BOOK_MODULES = [
  {
    view: "petty-cash",
    label: "Petty cash",
    description: "Record and track petty cash for this project",
    icon: "banknote",
  },
  {
    view: "food-cash",
    label: "Food cash",
    description: "Record and track food cash for this project",
    icon: "utensils",
  },
]

/** `name` is the lower-case book name, e.g. "petty cash". Project to date is Site control only. */
export function getCashBookPeriods(name) {
  return [
    {
      period: "daily",
      label: `Daily ${name}`,
      description: `Daily ${name} records from project start`,
      icon: "clock",
    },
    {
      period: "weekly",
      label: `Weekly ${name}`,
      description: `Weekly ${name} summaries in 7-day periods`,
      icon: "calendar-range",
    },
    {
      period: "monthly",
      label: `Monthly ${name}`,
      description: `Monthly ${name} summaries from project start`,
      icon: "calendar-days",
    },
  ]
}

export const GOODS_RECEIVED_PERIODS = [
  {
    period: "project-to-date",
    label: "Project to date",
    description: "Fuel consumed totals rolled up from the daily files",
    icon: "hard-hat",
  },
  {
    period: "daily",
    label: "Daily fuel consumed",
    description: "Daily files are created automatically from 26 Oct 2026",
    icon: "clock",
  },
]

export const GOODS_ACQUIRED_PERIODS = [
  {
    period: "project-to-date",
    label: "Project to date",
    description: "Bulk fuel inserted in tank totals rolled up from the daily files",
    icon: "hard-hat",
  },
  {
    period: "daily",
    label: "Daily bulk fuel inserted in tank",
    description: "Press + to create a daily file, then set its date inside the file",
    icon: "clock",
  },
]

export const PPE_RECEIVED_PERIODS = [
  {
    period: "daily",
    label: "Daily PPE received",
    description: "Create dated daily files with +, then enter PPE received for that day",
    icon: "clock",
  },
  {
    period: "project-to-date",
    label: "Project to date",
    description: "Cumulative PPE received quantities and costs for the whole project",
    icon: "hard-hat",
  },
]

export const PPE_ISSUED_PERIODS = [
  {
    period: "daily",
    label: "Daily PPE issued",
    description: "Create dated daily files with +, then enter PPE issued for that day",
    icon: "clock",
  },
  {
    period: "project-to-date",
    label: "Project to date",
    description: "Cumulative PPE issued quantities and costs for the whole project",
    icon: "hard-hat",
  },
]

export const QS_ENGINEERING_MODULES = [
  {
    view: "qs-overview",
    label: "HEAD QS OVERVIEW",
    description: "Head QS overview with planned/actual margins and period dashboards",
    icon: "chart-bar",
  },
  {
    view: "valuations",
    label: "Valuations",
    description: "Open earned value dashboards for monthly, weekly, and daily reports",
    icon: "chart-bar",
  },
  {
    view: "qs-schedules",
    label: "QS Schedules",
    description: "Material schedule and fuel schedule",
    icon: "table",
  },
  {
    view: "site-reports",
    label: "Site reports",
    description: "Daily, weekly, and monthly reports with weather, valuations, materials, plant, fuel, and incidents",
    icon: "file-text",
  },
]

export function getProjectHomeHref(projectId) {
  return `/project/${projectId}`
}

export function getDashboardHref(projectId, view) {
  return `/project/${projectId}/dashboard/${view}`
}

export function getQsEngineeringHref(projectId) {
  return getDashboardHref(projectId, "qs-engineering")
}

export function getQsSchedulesHref(projectId) {
  return getDashboardHref(projectId, "qs-schedules")
}

export function getQsOverviewHref(projectId) {
  return getDashboardHref(projectId, "qs-overview")
}

export const QS_SCHEDULE_MODULES = [
  {
    view: "material-schedule",
    label: "Material schedule",
    description: "Material planned, material received, material on site, and material analysis",
    icon: "package",
  },
  {
    view: "fuel-schedule",
    label: "Fuel schedule",
    description: "Fuel consumed project to date and daily files",
    icon: "table",
  },
]

export function getEngineeringHref(projectId) {
  return getDashboardHref(projectId, "engineering")
}

export const ENGINEERING_MODULES = [
  {
    view: "progress-reports",
    label: "Progress reports",
    description: "Weekly progress summaries with target plans and attachments",
    icon: "file-text",
  },
]

export function getFinanceHref(projectId) {
  return getDashboardHref(projectId, "finance")
}

export function getCeoDashboardsHref(projectId) {
  return getDashboardHref(projectId, "ceo-dashboards")
}

export function getCeoProjectStatusHref(projectId) {
  return `${getCeoDashboardsHref(projectId)}/status`
}

export function getCeoWorkValuedHref(projectId) {
  return `${getCeoDashboardsHref(projectId)}/work-valued`
}

export function getValuationsHref(projectId) {
  return getDashboardHref(projectId, "valuations")
}

export function getValuationsProjectToDateHref(projectId) {
  return `${getValuationsHref(projectId)}/project-to-date`
}

/** `bookId` is a cash book route root: "petty-cash" or "food-cash". */
export function getCeoCashBookHref(projectId, bookId) {
  return `${getCeoDashboardsHref(projectId)}/${bookId}`
}

export function getCeoWorkersHref(projectId) {
  return `${getCeoDashboardsHref(projectId)}/workers`
}

export function getCeoGoodsOverviewHref(projectId) {
  return `${getCeoDashboardsHref(projectId)}/goods-overview`
}

export function getCeoMaterialsOverviewHref(projectId) {
  return `${getCeoDashboardsHref(projectId)}/materials-overview`
}

export function getCeoFuelHref(projectId) {
  return `${getCeoDashboardsHref(projectId)}/fuel`
}

export function getCashBooksHref(projectId) {
  return getDashboardHref(projectId, "cash-books")
}

/** `bookId` is a cash book route root: "petty-cash" or "food-cash". */
export function getCashBookHref(projectId, bookId) {
  return getDashboardHref(projectId, bookId)
}

export function getCashBookPeriodHref(projectId, bookId, period) {
  return `${getCashBookHref(projectId, bookId)}/${period}`
}

export function getCashBookDailyHref(projectId, bookId) {
  return getCashBookPeriodHref(projectId, bookId, "daily")
}

export function getCashBookDailyFileHref(projectId, bookId, dayId) {
  return `${getCashBookDailyHref(projectId, bookId)}/${dayId}`
}

export function getCashBookEntryHref(projectId, bookId, dayId) {
  return `${getCashBookDailyFileHref(projectId, bookId, dayId)}/entry`
}

export function getGoodsReceivedHref(projectId) {
  return `${getMaterialSchedulesHref(projectId)}/fuel-received`
}

export function getGoodsReceivedPeriodHref(projectId, period) {
  return `${getGoodsReceivedHref(projectId)}/${period}`
}

export function getGoodsReceivedDailyHref(projectId) {
  return getGoodsReceivedPeriodHref(projectId, "daily")
}

export function getGoodsReceivedDailyFileHref(projectId, dayId) {
  return `${getGoodsReceivedDailyHref(projectId)}/${dayId}`
}

export function getGoodsReceivedEntryHref(projectId, dayId) {
  return `${getGoodsReceivedDailyFileHref(projectId, dayId)}/entry`
}

export function getGoodsAnalysisHref(projectId) {
  return `${getMaterialSchedulesHref(projectId)}/fuel-analysis`
}

export function getGoodsAnalysisDetailsHref(projectId) {
  return `${getGoodsAnalysisHref(projectId)}/details`
}

export function getMaterialSchedulesHref(projectId) {
  return getDashboardHref(projectId, "fuel-schedule")
}

export function getSiteMaterialScheduleHref(projectId) {
  return getDashboardHref(projectId, "material-schedule")
}

export function getMaterialRegisterHref(projectId, kind) {
  const segment = kind === "received" ? "material-received" : "bulk-material-request"
  return `${getSiteMaterialScheduleHref(projectId)}/${segment}`
}

export function getMaterialRegisterPeriodHref(projectId, kind, period) {
  return `${getMaterialRegisterHref(projectId, kind)}/${period}`
}

export function getMaterialRegisterDailyHref(projectId, kind) {
  return getMaterialRegisterPeriodHref(projectId, kind, "daily")
}

export function getMaterialRegisterDailyFileHref(projectId, kind, dayId) {
  return `${getMaterialRegisterDailyHref(projectId, kind)}/${dayId}`
}

export function getMaterialRegisterEntryHref(projectId, kind, dayId) {
  return `${getMaterialRegisterDailyFileHref(projectId, kind, dayId)}/entry`
}

export function getMaterialSiteHref(projectId) {
  return `${getSiteMaterialScheduleHref(projectId)}/on-site`
}

export function getMaterialSiteDailyHref(projectId) {
  return `${getMaterialSiteHref(projectId)}/daily`
}

export function getMaterialSiteDailyFileHref(projectId, dayId) {
  return `${getMaterialSiteDailyHref(projectId)}/${dayId}`
}

export function getMaterialSiteEntryHref(projectId, dayId) {
  return `${getMaterialSiteDailyFileHref(projectId, dayId)}/entry`
}

export function getMaterialSiteProjectHref(projectId) {
  return `${getMaterialSiteHref(projectId)}/project-to-date`
}

export function getMaterialAnalysisHref(projectId) {
  return `${getSiteMaterialScheduleHref(projectId)}/analysis`
}

export function getMaterialAnalysisDetailsHref(projectId) {
  return `${getMaterialAnalysisHref(projectId)}/details`
}

export function getMaterialOnSiteHref(projectId) {
  return `${getMaterialSchedulesHref(projectId)}/fuel-on-site`
}

export const MATERIAL_ON_SITE_PERIODS = [
  {
    period: "project-to-date",
    label: "Project to date",
    description: "Fuel on site totals for the whole project",
    icon: "hard-hat",
  },
  {
    period: "monthly",
    label: "Monthly fuel on site",
    description: "A new monthly file each month, with each good's cumulative quantity",
    icon: "calendar-days",
  },
  {
    period: "weekly",
    label: "Weekly fuel on site",
    description: "A new weekly file each week, rolled up from the daily fuel files",
    icon: "calendar-range",
  },
  {
    period: "daily",
    label: "Daily fuel on site",
    description: "Daily fuel on site dashboards from project start",
    icon: "clock",
  },
]

export function getMaterialOnSitePeriodHref(projectId, period) {
  return `${getMaterialOnSiteHref(projectId)}/${period}`
}

export function getMaterialOnSiteDailyHref(projectId) {
  return getMaterialOnSitePeriodHref(projectId, "daily")
}

export function getMaterialOnSiteDailyFileHref(projectId, dayId) {
  return `${getMaterialOnSiteDailyHref(projectId)}/${dayId}`
}

export function getMaterialOnSiteEntryHref(projectId, dayId) {
  return `${getMaterialOnSiteDailyFileHref(projectId, dayId)}/entry`
}

export function getMaterialOnSiteWeeklyHref(projectId) {
  return getMaterialOnSitePeriodHref(projectId, "weekly")
}

export function getMaterialOnSiteWeeklyFileHref(projectId, weekId) {
  return `${getMaterialOnSiteWeeklyHref(projectId)}/${weekId}`
}

export function getMaterialOnSiteMonthlyHref(projectId) {
  return getMaterialOnSitePeriodHref(projectId, "monthly")
}

export function getMaterialOnSiteMonthlyFileHref(projectId, monthId) {
  return `${getMaterialOnSiteMonthlyHref(projectId)}/${monthId}`
}

export function getPurchasesHref(projectId) {
  return getDashboardHref(projectId, "purchases")
}

export function getGoodsAcquiredHref(projectId) {
  return `${getMaterialSchedulesHref(projectId)}/fuel-requested`
}

export function getGoodsAcquiredPeriodHref(projectId, period) {
  return `${getGoodsAcquiredHref(projectId)}/${period}`
}

export function getGoodsAcquiredDailyHref(projectId) {
  return getGoodsAcquiredPeriodHref(projectId, "daily")
}

export function getGoodsAcquiredDailyFileHref(projectId, dayId) {
  return `${getGoodsAcquiredDailyHref(projectId)}/${dayId}`
}

export function getGoodsAcquiredWeeklyFileHref(projectId, weekId) {
  return `${getGoodsAcquiredPeriodHref(projectId, "weekly")}/${weekId}`
}

export function getGoodsAcquiredEntryHref(projectId, dayId) {
  return `${getGoodsAcquiredDailyFileHref(projectId, dayId)}/entry`
}

export function getSafetyHealthHref(projectId) {
  return getDashboardHref(projectId, "safety-health")
}

export function getPpeRegistersHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/ppe-registers`
}

export function getSiteStaffRegistersHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/site-staff`
}

export function getSiteStaffRegisterHref(projectId, monthId) {
  return `/project/${projectId}/dashboard/safety-health/site-staff/${monthId}`
}

export function getLaborRegistersHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/labor-register`
}

export function getPlantScheduleHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/plant-schedule`
}

export function getPlantOperatorsHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/plant-register`
}

export function getLaborRegisterHref(projectId, monthId) {
  return `/project/${projectId}/dashboard/safety-health/labor-register/${monthId}`
}

export function getPersonalProtectiveEquipmentHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/ppe`
}

export function getSafetyReportsHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/safety-reports`
}

export function getSheqSiteInspectionReportHref(projectId) {
  return `${getSafetyReportsHref(projectId)}/sheq-site-inspection`
}

export function getSheqSiteInspectionPeriodHref(projectId, period) {
  return `${getSheqSiteInspectionReportHref(projectId)}/${period}`
}

export function getSheqSiteInspectionFileHref(projectId, period, periodId) {
  return `${getSheqSiteInspectionPeriodHref(projectId, period)}/${periodId}`
}

export const SHEQ_SITE_INSPECTION_PERIOD_OPTIONS = [
  {
    period: "daily",
    label: "Daily site inspection",
    description: "Daily SHEQ site inspection report files from project start",
    icon: "clock",
  },
  {
    period: "weekly",
    label: "Weekly site inspection",
    description: "Weekly SHEQ site inspection report files",
    icon: "calendar-range",
  },
  {
    period: "monthly",
    label: "Monthly site inspection",
    description: "Monthly SHEQ site inspection report files",
    icon: "calendar-days",
  },
]

export function getSheqIncidentReportHref(projectId) {
  return `${getSafetyReportsHref(projectId)}/sheq-incident`
}

export function getSheqIncidentDailyFileHref(projectId, dayId) {
  return `${getSheqIncidentReportHref(projectId)}/${dayId}`
}

export function getSheqWeeklyReportHref(projectId) {
  return `${getSafetyReportsHref(projectId)}/the-sheq-weekly-report`
}

export function getSheqWeeklyReportVariantHref(projectId, variant) {
  return `${getSheqWeeklyReportHref(projectId)}/${variant}`
}

export function getSheqWeeklyReportFileHref(projectId, weekId, variant = "actual") {
  return `${getSheqWeeklyReportVariantHref(projectId, variant)}/${weekId}`
}

export const SHEQ_WEEKLY_REPORT_OPTIONS = [
  {
    variant: "actual",
    label: "Actual Progress Report",
    description:
      "Weekly training workforce, automatic incident summary, and SHEQ document with Major Highlight",
    icon: "file-text",
  },
  {
    variant: "target",
    label: "Target Weekly SHEQ report",
    description: "Word-style document platform for this week’s target SHEQ plan",
    icon: "file-text",
  },
]

export const SAFETY_REPORTS_OPTIONS = [
  {
    key: "sheq-site-inspection",
    label: "SHEQ site inspection report",
    description: "Site inspection reports for SHEQ compliance and findings",
    icon: "file-text",
    href: getSheqSiteInspectionReportHref,
  },
  {
    key: "sheq-incident",
    label: "SHEQ Incident report",
    description: "Daily incident reports with injury details and photos",
    icon: "triangle-alert",
    href: getSheqIncidentReportHref,
  },
  {
    key: "the-sheq-weekly-report",
    label: "THE SHEQ WEEKLY REPORT",
    description: "Actual and Target weekly SHEQ reports",
    icon: "calendar-range",
    href: getSheqWeeklyReportHref,
  },
]

export function getInductionRegistersHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/induction`
}

export function getInductionRegisterHref(projectId, monthId) {
  return `/project/${projectId}/dashboard/safety-health/induction/${monthId}`
}

export const PPE_REGISTERS_OPTIONS = [
  {
    key: "site-staff",
    label: "Site Staff attendance register",
    description:
      "Monthly attendance for site staff — name, role, and day boxes for present or absent",
    icon: "users",
    href: getSiteStaffRegistersHref,
  },
  {
    key: "induction",
    label: "Induction register",
    description:
      "Monthly induction registers with name, ID number, phone number, position, and company name",
    icon: "file-text",
    href: getInductionRegistersHref,
  },
  {
    key: "labor",
    label: "Labor register",
    description: "Monthly labor register — name, role, and day boxes to tick or mark with an X",
    icon: "hard-hat",
    href: getLaborRegistersHref,
  },
  {
    key: "plant",
    label: "Plant schedule",
    description: "Plant register and equipment in use for this project",
    icon: "truck",
    href: getPlantScheduleHref,
  },
]

export const PLANT_SCHEDULE_OPTIONS = [
  {
    key: "plant-register",
    label: "Plant register",
    description:
      "Monthly plant register — supplier, plant, plant number, operator, and day boxes to tick or mark with an X",
    icon: "truck",
    href: getPlantOperatorsHref,
  },
  {
    key: "equipment-in-use",
    label: "Equipment in use",
    description: "Daily equipment lists and cumulative hours from register ticks and hour entries",
    icon: "hard-hat",
    href: getEquipmentInUseHref,
  },
]

export function getPpeReceivedHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/ppe-received`
}

export function getPpeReceivedPeriodHref(projectId, period) {
  return `${getPpeReceivedHref(projectId)}/${period}`
}

export function getPpeReceivedDailyHref(projectId) {
  return getPpeReceivedPeriodHref(projectId, "daily")
}

export function getPpeReceivedDailyFileHref(projectId, dayId) {
  return `${getPpeReceivedDailyHref(projectId)}/${dayId}`
}

export function getPpeReceivedEntryHref(projectId, dayId) {
  return `${getPpeReceivedDailyFileHref(projectId, dayId)}/entry`
}

export function getPpeIssuedHref(projectId) {
  return `/project/${projectId}/dashboard/safety-health/ppe-issued`
}

export function getPpeIssuedPeriodHref(projectId, period) {
  return `${getPpeIssuedHref(projectId)}/${period}`
}

export function getPpeIssuedDailyHref(projectId) {
  return getPpeIssuedPeriodHref(projectId, "daily")
}

export function getPpeIssuedDailyFileHref(projectId, dayId) {
  return `${getPpeIssuedDailyHref(projectId)}/${dayId}`
}

export function getPpeIssuedEntryHref(projectId, dayId) {
  return `${getPpeIssuedDailyFileHref(projectId, dayId)}/entry`
}

export const PERSONAL_PROTECTIVE_EQUIPMENT_OPTIONS = [
  {
    key: "ppe-received",
    label: "PPE received",
    description: "Daily, weekly, monthly, and project-to-date PPE received records and rollups",
    icon: "package",
    href: getPpeReceivedHref,
  },
  {
    key: "ppe-issued",
    label: "PPE issued",
    description: "Daily, weekly, monthly, and project-to-date PPE issued records and rollups",
    icon: "hard-hat",
    href: getPpeIssuedHref,
  },
]

export function getDailyValueHref(projectId) {
  return getDashboardHref(projectId, "daily-value")
}

export function getDailyFileHref(projectId, dayId) {
  return `/project/${projectId}/dashboard/daily-value/${dayId}`
}

export function getWeeklyValueHref(projectId) {
  return getDashboardHref(projectId, "weekly-value")
}

export function getWeeklyFileHref(projectId, weekId) {
  return `/project/${projectId}/dashboard/weekly-value/${weekId}`
}

export function getMonthlyValueHref(projectId) {
  return getDashboardHref(projectId, "monthly-value")
}

export function getMonthlyFileHref(projectId, monthId) {
  return `/project/${projectId}/dashboard/monthly-value/${monthId}`
}

export function getProgressReportsHref(projectId) {
  return getDashboardHref(projectId, "progress-reports")
}

export function getWeeklyProgressReportsHref(projectId) {
  return `/project/${projectId}/dashboard/progress-reports/weekly`
}

export function getPlantOnSiteHref(projectId) {
  return getDashboardHref(projectId, "plant-on-site")
}

export function getPlantHoursHref(projectId) {
  return `/project/${projectId}/dashboard/plant-on-site/plant-hours`
}

export function getPlantCostHref(projectId) {
  return `/project/${projectId}/dashboard/plant-on-site/plant-cost`
}

export function getEquipmentInUseHref(projectId) {
  return `/project/${projectId}/dashboard/plant-on-site/equipment-in-use`
}

export function getProgressReportFileHref(projectId, reportId) {
  return `/project/${projectId}/dashboard/progress-reports/${reportId}`
}

export function getDailyProgressReportFileHref(projectId, reportId) {
  return getProgressReportFileHref(projectId, reportId)
}

export function getWeeklyProgressReportFileHref(projectId, reportId) {
  return `/project/${projectId}/dashboard/progress-reports/weekly/${reportId}`
}

export function getActualProgressUpdateHref(projectId, reportId) {
  return `/project/${projectId}/dashboard/progress-reports/${reportId}/actual-progress-update`
}

export function getSiteReportsHref(projectId) {
  return `/project/${projectId}/dashboard/site-reports`
}

export function getSiteReportsPeriodHref(projectId, period) {
  return `/project/${projectId}/dashboard/site-reports/${period}`
}

export function getSiteReportFileHref(projectId, period, fileId) {
  return `/project/${projectId}/dashboard/site-reports/${period}/${fileId}`
}

export function isValidDashboardView(view) {
  return view in DASHBOARD_VIEWS
}
