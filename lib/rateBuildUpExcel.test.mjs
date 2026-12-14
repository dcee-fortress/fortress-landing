import assert from "node:assert/strict"
import test from "node:test"
import {
  buildProductionReportFiles,
  buildProductionReportXlsx,
  buildRateBuildUpAoa,
  productionReportLines,
} from "./rateBuildUpExcel.mjs"

const COLUMNS = [
  { key: "billNo", label: "Bill number" },
  { key: "activityDescription", label: "Activity description" },
  { key: "plantName", label: "Plant name" },
  { key: "fuelAllocated", label: "Fuel allocated" },
  { key: "fuelPrice", label: "Fuel price" },
  { key: "fuelCost", label: "Fuel cost" },
  { key: "plantHire", label: "Plant hire" },
  { key: "plantCost", label: "Plant cost" },
  { key: "laborCost", label: "Labor cost" },
  { key: "materialDescription", label: "Material description" },
  { key: "materialUnit", label: "Unit" },
  { key: "materialQty", label: "Material qty" },
  { key: "unitPrice", label: "Unit price" },
  { key: "materialCost", label: "Material cost" },
  { key: "totalCost", label: "Total cost" },
  { key: "unit", label: "Unit" },
  { key: "production", label: "Daily production" },
  { key: "rate", label: "Actual rate" },
  { key: "actualCost", label: "Actual cost" },
  { key: "overheads", label: "Overheads" },
  { key: "profit", label: "Profit" },
  { key: "billRate", label: "Bill rate" },
  { key: "billCost", label: "Bill cost" },
  { key: "allowablePercentage", label: "Allowable %" },
  { key: "allowableRate", label: "Allowable rate" },
  { key: "allowableCost", label: "Allowable cost" },
]

const MAIN_COLUMNS = COLUMNS.filter(
  (column) => !["allowablePercentage", "allowableRate", "allowableCost"].includes(column.key)
)

function cell(built, ref) {
  return built.aoa[Number(ref.slice(1)) - 1][ref.charCodeAt(0) - 65]
}

test("writes entered formulas and the template calculations on one activity", () => {
  const built = buildRateBuildUpAoa({
    projectName: "Chadcombe",
    columns: COLUMNS,
    rows: [
      {
        id: "line",
        billNo: "1.7.2",
        activityDescription: "Volleyball pitch",
        fuelAllocated: "10",
        fuelPrice: "2",
        plantHire: "5",
        laborCost: "50",
        laborCostFormula: "=50",
        materialQty: "3",
        unitPrice: "4",
        unit: "m2",
        production: "1920",
        productionFormula: "=240*8",
        overheads: "10",
        profit: "5",
        allowablePercentage: "20",
      },
    ],
  })

  assert.equal(cell(built, "A1"), "Rate build up template")
  assert.equal(cell(built, "A5"), "1.7.2")
  assert.equal(cell(built, "I5").f, "50")
  assert.equal(cell(built, "Q5").f, "240*8")
  assert.equal(cell(built, "Q5").v, 1920)
  assert.equal(cell(built, "F5").f, 'IF(OR(D5="",E5=""),"",ROUND(D5*E5,2))')
  assert.equal(cell(built, "F5").v, 20)
  assert.equal(
    cell(built, "H5").f,
    'IF(AND(F5="",G5=""),"",ROUND(IF(F5="",0,F5)+IF(G5="",0,G5),2))'
  )
  assert.equal(cell(built, "H5").v, 25)
  assert.equal(cell(built, "N5").f, 'IF(M5="","",IF(L5="",M5,ROUND(L5*M5,2)))')
  assert.equal(cell(built, "N5").v, 12)
  assert.equal(cell(built, "O5").v, 87)
  assert.equal(cell(built, "R5").f.startsWith('IF(Q5="",""'), true)
  assert.equal(cell(built, "R5").v, 0.0453)
  assert.equal(cell(built, "S5").f, 'IF(O5="","",O5)')
  assert.equal(cell(built, "S5").v, 87)
  assert.equal(cell(built, "V5").v, 0.0521)
  assert.equal(cell(built, "W5").v, 100.03)
  assert.equal(cell(built, "Y5").v, 0.01)
  assert.equal(cell(built, "Z5").v, 20.01)
})

test("grand total sums plant rows and keeps the production formula", () => {
  const built = buildRateBuildUpAoa({
    projectName: "Chadcombe",
    columns: MAIN_COLUMNS,
    rows: [
      {
        id: "parent",
        billNo: "1.7.2",
        activityDescription: "Volleyball pitch",
        laborCost: "10",
      },
      {
        id: "plant",
        parentId: "parent",
        isPlantSubRow: true,
        activityDescription: "Volleyball pitch",
        fuelAllocated: "2",
        fuelPrice: "3",
        plantHire: "4",
      },
      {
        id: "grand",
        parentId: "parent",
        isGrandTotal: true,
        activityDescription: "Grand total",
        productionFormula: "=100",
        production: "100",
      },
    ],
  })

  assert.equal(cell(built, "R5"), "")
  assert.equal(cell(built, "Q6"), "")
  assert.equal(cell(built, "B7"), "Grand total")
  assert.equal(cell(built, "Q7").f, "100")
  assert.equal(cell(built, "H7").f, 'IF(COUNT(H5:H6)=0,"",ROUND(SUM(H5:H6),2))')
  assert.equal(cell(built, "I7").f, 'IF(COUNT(I5:I6)=0,"",ROUND(SUM(I5:I6),2))')
  assert.equal(cell(built, "O7").f, 'IF(COUNT(O5:O6)=0,"",ROUND(SUM(O5:O6),2))')
  assert.equal(cell(built, "O7").v, 20)
  assert.equal(cell(built, "R7").v, 0.2)
  assert.equal(built.aoa[3].some((label) => label === "Allowable %"), false)
})

test("a heading stays text and does not take a cost formula", () => {
  const built = buildRateBuildUpAoa({
    columns: MAIN_COLUMNS,
    rows: [
      {
        id: "heading",
        isBoqHeading: true,
        billNo: "1.0",
        activityDescription: "SITE CLEARANCE",
        laborCost: "99",
      },
    ],
  })
  assert.equal(cell(built, "A5"), "1.0")
  assert.equal(cell(built, "B5"), "SITE CLEARANCE")
  assert.equal(cell(built, "I5"), "")
  assert.equal(cell(built, "O5"), "")
})

test("sheet cells keep the formula after workbook conversion", async () => {
  const XLSX = await import("xlsx")
  const built = buildRateBuildUpAoa({
    columns: MAIN_COLUMNS,
    rows: [
      {
        id: "line",
        billNo: "1",
        activityDescription: "Dig",
        productionFormula: "=240*8",
        production: "1920",
        laborCost: "87",
      },
    ],
  })
  const sheet = XLSX.utils.aoa_to_sheet(built.aoa)
  assert.equal(sheet.Q5.f, "240*8")
  assert.equal(sheet.R5.f.includes("ROUND(O5/Q5,4)"), true)
  assert.equal(sheet.O5.f.includes("I5"), true)
})

test("production report lists each description and leaves cost and production blank", async () => {
  const lines = productionReportLines([
    { activityDescription: "Provide and Import APPROVED BASE 2" },
    { isPlantSubRow: true, activityDescription: "Provide and Import APPROVED BASE 2" },
    { isGrandTotal: true, activityDescription: "Grand total" },
    { isBoqHeading: true, activityDescription: "SITE CLEARANCE AND BULK EARTHWORKS" },
    {
      activityDescription:
        "b.) Provide a Hot Premix [Asphaltic Concrete] surface on the junction upgrade centre as shown on the Layout Drawing.",
    },
  ])
  assert.deepEqual(lines, [
    "Provide and Import APPROVED BASE 2",
    "SITE CLEARANCE AND BULK EARTHWORKS",
    "b.) Provide a Hot Premix [Asphaltic Concrete] surface on the junction upgrade centre as shown on the Layout Drawing.",
  ])
  const files = buildProductionReportFiles(lines)
  assert.match(files["xl/styles.xml"], /wrapText="1"/)
  assert.match(files["xl/worksheets/sheet1.xml"], /Provide and Import APPROVED BASE 2/)
  assert.equal(files["xl/worksheets/sheet1.xml"].includes('r="B2"'), false)
  assert.equal(files["xl/worksheets/sheet1.xml"].includes('r="C2"'), false)
  const XLSX = await import("xlsx")
  const workbook = XLSX.read(buildProductionReportXlsx(lines), { type: "array" })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  assert.equal(sheet.A2.v, "Provide and Import APPROVED BASE 2")
  assert.equal(sheet.B2, undefined)
  assert.equal(sheet.C4, undefined)
  assert.equal(sheet.A4.v.includes("Hot Premix"), true)
})
