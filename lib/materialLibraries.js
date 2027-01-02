/** Zimbabwe material libraries loaded from the master steel and RC databases. */

import { USER_PRICE, averagePrice, hasPrice, isUserPrice, parsePrice, priceFromRange, rereadPrice, roundMoney, withUserPrice } from "./averagePrice.js"

const withKgPrice = (row, kg) => ({
  ...row,
  priceKgMin: kg.low_price,
  priceKgMax: kg.high_price,
  low_price_kg: kg.low_price,
  high_price_kg: kg.high_price,
  average_price_kg: kg.average_price,
  price_status_kg: kg.price_status || "",
})

const withPrice = (row, price) => ({
  ...row,
  priceMin: price.low_price,
  priceMax: price.high_price,
  low_price: price.low_price,
  high_price: price.high_price,
  average_price: price.average_price,
  price_status: price.price_status || "",
})

const item = (id, name, category, unitWeight, unitWeightLabel, priceMin, priceMax, priceUnit, priceKgMin, priceKgMax, supplier, estimated = false) =>
  withKgPrice(
    withPrice({ id, name, category, unitWeight, unitWeightLabel, priceUnit, supplier, estimated }, priceFromRange(priceMin, priceMax)),
    priceFromRange(priceKgMin, priceKgMax),
  )

export const STEEL_LIBRARY = [
  item("ipeaa100", "IPE AA 100 x 55 (9m)", "I-Beams, Universal Beams & H-Columns", 6.72, "6.72 kg/m", 13.89, 13.89, "m", 2.07, 2.07, "Steel Centre / Halsted Builders Express"),
  item("ipe100", "IPE 100 x 55 (13m)", "I-Beams, Universal Beams & H-Columns", 8.1, "8.10 kg/m", 13.85, 13.85, "m", 1.71, 1.71, "Steel Centre / Halsted Builders Express"),
  item("ipe180", "IPE 180 x 91 (9m)", "I-Beams, Universal Beams & H-Columns", 14.94, "14.94 kg/m", 29.22, 29.22, "m", 1.96, 1.96, "Steel Centre / Halsted Builders Express"),
  item("ipe200", "IPE 200 x 100 (9m / 13m)", "I-Beams, Universal Beams & H-Columns", 17.95, "17.95 kg/m", 30.78, 30.78, "m", 1.71, 1.71, "Steel Centre / Halsted Builders Express"),
  item("ub152", "UB 152 x 89 x 16 Universal Beam (9m / 13m)", "I-Beams, Universal Beams & H-Columns", 16, "16.00 kg/m", 25.6, 32, "m", 1.6, 2, "ZBMS / Steel Centre (Indent)", true),
  item("ub203", "UB 203 x 133 x 25 Universal Beam (13m)", "I-Beams, Universal Beams & H-Columns", 25, "25.00 kg/m", 37.07, 37.07, "m", 1.48, 1.48, "Steel Centre / Halsted Builders Express"),
  item("ub305", "UB 305 x 102 x 33 Universal Beam (13m)", "I-Beams, Universal Beams & H-Columns", 33, "33.00 kg/m", 50, 50, "m", 1.52, 1.52, "Steel Centre / Halsted Builders Express"),
  item("uc152", "UC 152 x 152 x 23 Universal Column (13m)", "I-Beams, Universal Beams & H-Columns", 23, "23.00 kg/m", 50.09, 50.09, "m", 2.18, 2.18, "Steel Centre / Halsted Builders Express"),
  item("hea120", "HEA 120 Wide Flange H-Beam (6m / 12m)", "I-Beams, Universal Beams & H-Columns", 19.9, "19.90 kg/m", 33.83, 39.8, "m", 1.7, 2, "Steel Centre / BSi Steel (Special Order)", true),
  item("heb120", "HEB 120 / H 120x120 Column Section (6m / 12m)", "I-Beams, Universal Beams & H-Columns", 26.7, "26.70 kg/m", 45.39, 53.4, "m", 1.7, 2, "Steel Centre / BSi Steel (Special Order)", true),
  item("lc75x2", "Lipped Channel LC 75x50x20x2.0mm (6m / 12m)", "Channels (PFC, Heavy & Lipped Purlins)", 2.98, "~2.98 kg/m", 4.17, 5.41, "m", 1.4, 1.82, "Steel Centre / Halsted Builders Express"),
  item("lc100x2", "Lipped Channel LC 100x50x20x2.0mm (6m / 12m)", "Channels (PFC, Heavy & Lipped Purlins)", 3.37, "~3.37 kg/m", 4.33, 5.37, "m", 1.28, 1.59, "Steel Centre / Halsted Builders Express"),
  item("lc100x25", "Lipped Channel LC 100x50x20x2.5mm (6m)", "Channels (PFC, Heavy & Lipped Purlins)", 4.16, "~4.16 kg/m", 5.8, 6.85, "m", 1.39, 1.65, "ZBMS / Steel Centre", true),
  item("lc125x2", "Lipped Channel LC 125x50x20x2.0mm (6m / 12m)", "Channels (PFC, Heavy & Lipped Purlins)", 3.76, "~3.76 kg/m", 4.83, 7.33, "m", 1.28, 1.95, "Steel Centre / Halsted Builders Express"),
  item("lc125x25", "Lipped Channel LC 125x50x20x2.5mm (6m)", "Channels (PFC, Heavy & Lipped Purlins)", 4.65, "~4.65 kg/m", 6.5, 8.2, "m", 1.4, 1.76, "ZBMS / Steel Centre", true),
  item("lc150x2", "Lipped Channel LC 150x50x20x2.0mm (12m)", "Channels (PFC, Heavy & Lipped Purlins)", 4.15, "~4.15 kg/m", 6, 6, "m", 1.45, 1.45, "Steel Centre / Halsted Builders Express"),
  item("ch76", "Channel Iron 76 x 38 x 6mm (6m)", "Channels (PFC, Heavy & Lipped Purlins)", 6.7, "6.70 kg/m", 7.5, 8.33, "m", 1.12, 1.24, "Steel Centre / Halsted Builders Express"),
  item("pfc100", "PFC 100 x 50 Channel Light / Heavy (6m)", "Channels (PFC, Heavy & Lipped Purlins)", 10.2, "9.56 – 10.20 kg/m", 9.17, 12.83, "m", 0.96, 1.26, "Steel Centre (Graniteside / Mbare)"),
  item("pfc150", "PFC 150 x 75 x 18 Parallel Flange Channel (6m)", "Channels (PFC, Heavy & Lipped Purlins)", 18, "18.00 kg/m", 28, 28, "m", 1.56, 1.56, "Steel Centre / ZBMS"),
  item("l25", "Equal Angle 25 x 25 x 3mm (6m)", "Equal Angle Iron", 1.12, "1.12 kg/m", 1, 1.53, "m", 0.89, 1.37, "Steel Centre / Halsted Builders Express"),
  item("l30", "Equal Angle 30 x 30 x 3mm (6m)", "Equal Angle Iron", 1.36, "1.36 kg/m", 1.17, 1.87, "m", 0.86, 1.38, "Steel Centre / Halsted Builders Express"),
  item("l40x3", "Equal Angle 40 x 40 x 3mm (6m)", "Equal Angle Iron", 1.84, "1.84 kg/m", 1.58, 2.5, "m", 0.86, 1.36, "Steel Centre / Halsted Builders Express"),
  item("l40x5", "Equal Angle 40 x 40 x 5mm (6m)", "Equal Angle Iron", 2.97, "2.97 kg/m", 4.05, 4.05, "m", 1.36, 1.36, "Steel Centre / Halsted Builders Express"),
  item("l50", "Equal Angle 50 x 50 x 5mm (6m)", "Equal Angle Iron", 3.77, "3.77 kg/m", 5.36, 5.36, "m", 1.42, 1.42, "Steel Centre / Halsted Builders Express"),
  item("l60", "Equal Angle 60 x 60 x 6mm (6m)", "Equal Angle Iron", 5.42, "5.42 kg/m", 7.58, 7.58, "m", 1.4, 1.4, "Steel Centre / Halsted Builders Express"),
  item("l100", "Equal Angle 100 x 100 x 10mm (6m)", "Equal Angle Iron", 14.9, "14.90 kg/m", 19.17, 19.17, "m", 1.29, 1.29, "Steel Centre / Halsted Builders Express"),
  item("shs25", "SHS 25 x 25 x 1.6mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 1.16, "1.16 kg/m", 1.8, 1.8, "m", 1.55, 1.55, "Steel Centre / Halsted Builders Express"),
  item("shs38", "SHS 38 x 38 x 1.6mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 1.82, "1.82 kg/m", 2.92, 2.92, "m", 1.6, 1.6, "Steel Centre / Halsted Builders Express"),
  item("shs50", "SHS 50 x 50 x 1.6mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 2.42, "2.42 kg/m", 5.42, 5.42, "m", 2.24, 2.24, "Steel Centre / Halsted Builders Express"),
  item("shs60", "SHS 60 x 60 x 1.6mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 2.92, "2.92 kg/m", 3.17, 4.17, "m", 1.09, 1.43, "Steel Centre / Halsted Builders Express"),
  item("rhs50", "RHS 50 x 25 x 1.6mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 1.82, "1.82 kg/m", 2.33, 2.33, "m", 1.28, 1.28, "Steel Centre / Halsted Builders Express"),
  item("rhs80", "RHS 80 x 40 x 2.0mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 3.63, "3.63 kg/m", 5.33, 5.33, "m", 1.47, 1.47, "Steel Centre / Halsted Builders Express"),
  item("rhs100", "RHS 100 x 50 x 1.6mm (6m)", "Hollow Sections (SHS, RHS & CHS)", 3.67, "3.67 kg/m", 5.83, 5.83, "m", 1.59, 1.59, "Steel Centre / Halsted Builders Express"),
  item("chs76", "CHS 76 x 3.0mm Circular Hollow Section / Round Tube (6m)", "Hollow Sections (SHS, RHS & CHS)", 5.4, "5.40 kg/m", 7.8, 9.5, "m", 1.44, 1.76, "Fastone Steel (Gweru) / Steel Centre", true),
  item("plate10", "10mm Hot Rolled Mild Steel Plate (2.4m x 1.2m / 2.5m x 1.2m)", "Mild Steel Plates & Base Plates", 78.5, "78.50 kg/m²", 100.69, 126.04, "m2", 1.28, 1.61, "Altcom / Steel Centre"),
  item("plate12", "12mm Hot Rolled Mild Steel Plate (2.4m x 1.2m / 2.5m x 1.2m)", "Mild Steel Plates & Base Plates", 94.2, "94.20 kg/m²", 122.16, 157.64, "m2", 1.3, 1.67, "Altcom / Steel Centre"),
  item("base200", "200 x 200 x 10mm Mild Steel Base Plate (Cut-to-Size)", "Mild Steel Plates & Base Plates", 3.14, "3.14 kg / plate", 4.5, 6.5, "each", 1.43, 2.07, "Steel Centre (Cut-to-Size) / Local Fabricators"),
  item("hdm16", "M16 x 400mm Holding Down Bolt (Square Head c/w Nut & Anchor Plate)", "Structural Bolts & Anchor Fasteners", 0.82, "~0.82 kg / set", 2.8, 4.5, "set", 3.41, 5.49, "CT Bolts / ZBMS"),
  item("m16_88", "M16 High-Tensile Hex Bolt Grade 8.8 (c/w Nut & Washer, 50–100mm)", "Structural Bolts & Anchor Fasteners", 0.18, "~0.14 – 0.22 kg / set", 0.75, 1.35, "set", 5.36, 6.14, "CT Bolts / Halsted Builders Express"),
  item("m12_46", "M12 Mild Steel Hex Bolt Grade 4.6 (c/w Nut & Washer, 40–100mm)", "Structural Bolts & Anchor Fasteners", 0.085, "~0.06 – 0.11 kg / set", 0.25, 0.55, "set", 4.17, 5, "CT Bolts / Ace Hardware / Electrosales"),
  item("anchor16", "M16 Heavy-Duty Expansion / Sleeve Anchor Bolt", "Structural Bolts & Anchor Fasteners", 0.35, "~0.28 – 0.42 kg / unit", 2.5, 4.5, "each", 8.93, 10.71, "Ace Hardware / Electrosales"),
]

export const RC_LIBRARY = [
  item("y6", "Y6 Deformed Bar (6mm x 6m)", "High-Yield Deformed Bars (Rebar)", 0.222, "0.222 kg/m", 0.42, 0.42, "m", 1.88, 1.88, "Steel Centre"),
  item("y8", "Y8 Deformed Bar (8mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 0.395, "0.395 kg/m", 0.42, 0.5, "m", 1.05, 1.27, "Steel Centre / Altcom"),
  item("y10", "Y10 Deformed Bar (10mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 0.617, "0.617 kg/m", 0.5, 0.58, "m", 0.81, 0.95, "ZimSteel / Steel Centre"),
  item("y12", "Y12 Deformed Bar (12mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 0.888, "0.888 kg/m", 0.67, 0.8, "m", 0.75, 0.9, "Steel Centre / ZimSteel / Altcom"),
  item("y14", "Y14 Deformed Bar (14mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 1.208, "1.208 kg/m", 0.92, 1, "m", 0.76, 0.83, "Steel Centre / ZimSteel"),
  item("y16", "Y16 Deformed Bar (16mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 1.578, "1.578 kg/m", 1.17, 1.39, "m", 0.74, 0.88, "Steel Centre / ZimSteel / Altcom"),
  item("y18", "Y18 Deformed Bar (18mm x 6m)", "High-Yield Deformed Bars (Rebar)", 1.998, "1.998 kg/m", 1.67, 1.67, "m", 0.83, 0.83, "ZBMS (Zim Building Materials)"),
  item("y20", "Y20 Deformed Bar (20mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 2.466, "2.466 kg/m", 2, 2.17, "m", 0.81, 0.88, "Steel Centre / Altcom"),
  item("y22", "Y22 Deformed Bar (22mm x 6m)", "High-Yield Deformed Bars (Rebar)", 2.984, "2.984 kg/m", 4.67, 4.67, "m", 1.56, 1.56, "ZBMS (Zim Building Materials)"),
  item("y25", "Y25 Deformed Bar (25mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 3.853, "3.853 kg/m", 3.17, 3.58, "m", 0.82, 0.93, "Steel Centre / Altcom"),
  item("y28", "Y28 Deformed Bar (28mm x 6m)", "High-Yield Deformed Bars (Rebar)", 4.834, "4.834 kg/m", 9.17, 9.17, "m", 1.9, 1.9, "ZBMS (Zim Building Materials)"),
  item("y32", "Y32 Deformed Bar (32mm x 6m / 12m)", "High-Yield Deformed Bars (Rebar)", 6.313, "6.313 kg/m", 4.71, 9.67, "m", 0.75, 1.53, "Altcom / Steel Centre"),
  item("y40", "Y40 Deformed Bar (40mm x 6m)", "High-Yield Deformed Bars (Rebar)", 9.865, "9.865 kg/m", 14.17, 14.17, "m", 1.44, 1.44, "ZBMS (Zim Building Materials)"),
  item("r6", "R6 Mild Steel Round Bar (6mm x 6m)", "Mild Steel Round Bars (Links & Stirrups)", 0.222, "0.222 kg/m", 0.59, 0.59, "m", 2.64, 2.64, "Halsted Builders Express"),
  item("r8", "R8 Mild Steel Round Bar (8mm x 6m)", "Mild Steel Round Bars (Links & Stirrups)", 0.395, "0.395 kg/m", 0.5, 0.52, "m", 1.27, 1.31, "Steel Centre / Halsteds"),
  item("r10", "R10 Mild Steel Round Bar (10mm x 6m)", "Mild Steel Round Bars (Links & Stirrups)", 0.617, "0.617 kg/m", 0.67, 1.01, "m", 1.08, 1.63, "Steel Centre / Halsteds"),
  item("r16", "R16 Mild Steel Round Bar (16mm x 6m)", "Mild Steel Round Bars (Links & Stirrups)", 1.578, "1.578 kg/m", 2, 2.15, "m", 1.27, 1.36, "Steel Centre / Halsteds"),
  item("r20", "R20 Mild Steel Round Bar (20mm x 6m)", "Mild Steel Round Bars (Links & Stirrups)", 2.466, "2.466 kg/m", 2.83, 2.83, "m", 1.15, 1.15, "Steel Centre"),
  item("r25", "R25 Mild Steel Round Bar (25mm x 6m)", "Mild Steel Round Bars (Links & Stirrups)", 3.853, "3.853 kg/m", 5.83, 5.83, "m", 1.51, 1.51, "Steel Centre"),
  item("s100", "Welded Mesh Sheet S100 (6.0m x 2.4m, 15kg)", "Welded Mesh & Masonry Reinforcement", 1.04, "1.04 kg/m² (15 kg/sheet)", 1.53, 1.53, "m2", 1.47, 1.47, "Union Hardware"),
  item("s193e", "Welded Mesh Sheet S193 Economy (6.0m x 2.4m x 4.5mm)", "Welded Mesh & Masonry Reinforcement", 1.93, "1.93 kg/m² (~27.8 kg/sheet)", 1.32, 1.32, "m2", 0.68, 0.68, "Steel Centre"),
  item("s193", "Welded Mesh Sheet S193 Standard (6.0m x 2.4m x 6.0mm)", "Welded Mesh & Masonry Reinforcement", 3.05, "3.05 kg/m² (~43.9 kg/sheet)", 1.53, 1.53, "m2", 0.5, 0.5, "Steel Centre"),
  item("bedmesh", "Bedmesh Reinforcing Sheet (1.8m x 0.9m x 3.15mm)", "Welded Mesh & Masonry Reinforcement", 2.45, "~2.45 kg/m² (~3.97 kg/sheet)", 18.52, 18.52, "m2", 7.56, 7.56, "Steel Centre"),
  item("mesh50", "Weld Mesh Sheet 50x50mm (2.4m x 1.2m x 3.0mm)", "Welded Mesh & Masonry Reinforcement", 2.22, "2.22 kg/m² (~6.39 kg/sheet)", 7.08, 14.58, "m", 2.66, 5.48, "Steel Centre"),
  item("mesh25", "Weld Mesh Sheet 25x25mm (2.4m x 1.2m x 3.0mm)", "Welded Mesh & Masonry Reinforcement", 4.44, "4.44 kg/m² (~12.79 kg/sheet)", 10.42, 10.42, "m2", 2.35, 2.35, "Steel Centre"),
  item("brick115", "Brickforce Wire 115mm / 4.5\" (15m–20m Roll)", "Welded Mesh & Masonry Reinforcement", 0.085, "~0.085 kg/m", 0.09, 0.12, "m", 1.06, 1.41, "ZBMS / Voltman Hardware"),
  item("brick230", "Brickforce Wire 230mm / 9\" x 1.8mm (20m Roll)", "Welded Mesh & Masonry Reinforcement", 0.145, "~0.145 kg/m", 0.1, 0.15, "m", 0.69, 1.03, "Halsteds / Voltman Hardware"),
  item("brickmesh", "Galvanised Expanded Brick Mesh (65mm x 20m Roll)", "Welded Mesh & Masonry Reinforcement", 0.25, "~0.250 kg/m", 0.61, 0.61, "m", 2.42, 2.42, "Clickbay Construction"),
  item("tie16", "Tying Wire / Binding Wire 1.6mm Black Annealed (1kg Roll)", "Tying & Binding Wire", 0.0158, "0.0158 kg/m (~63m/kg)", 0.03, 0.05, "m", 2.1, 2.91, "Electrosales / Union Hardware"),
  item("tie40", "Tying Wire / Binding Wire 4.0mm (10kg / 50kg Coil)", "Tying & Binding Wire", 0.0986, "0.0986 kg/m (~10.1m/kg)", 0.22, 0.23, "m", 2.2, 2.33, "Electrosales"),
  item("chair250", "Plastic Rebar Support Chairs / Spacers (Bag of 250)", "Spacers, Chairs, Couplers & Safety Caps", 0.012, "~0.012 kg / piece", 0.123, 0.123, "each", 10.27, 10.27, "Clickbay Construction"),
  item("chair50", "Heavy-Duty 50mm Rebar Chairs / Concrete Spacers (200 Pack)", "Spacers, Chairs, Couplers & Safety Caps", 0.011, "~0.011 kg / piece", 0.255, 0.255, "each", 22.47, 22.47, "Ubuy Zimbabwe"),
  item("cover", "Concrete Cover Blocks / Spacer Bar Saddles (20/25/32/50mm)", "Spacers, Chairs, Couplers & Safety Caps", 0.035, "~0.035 kg / piece", 0.28, 0.28, "each", 8, 8, "Amana Electrical & Hardware"),
  item("coupler32", "Heavy-Duty Mechanical Rebar Coupler (32mm Threaded Sleeve)", "Spacers, Chairs, Couplers & Safety Caps", 1.45, "~1.45 kg / coupler", 26.4, 26.4, "each", 18.21, 18.21, "Clickbay Construction"),
  item("safetycap", "PVC / Plastic Rebar Safety Caps (Y8–Y32 Protection)", "Spacers, Chairs, Couplers & Safety Caps", 0.015, "~0.015 kg / cap", 0.15, 0.25, "each", 10, 16.67, "ZBMS (Zim Building Materials)"),
]

export const LIBRARY_PERCENTS = {
  steelLabourPercent: "65",
  steelConsumablesPercent: "15",
  steelMarginPercent: "30",
  rcLabourPercent: "65",
  rcConsumablesPercent: "15",
  rcMarginPercent: "30",
}

const compact = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/×/g, "x")
    .replace(/[^a-z0-9.]+/g, "")

export function libraryItemById(id, library = "steel") {
  const rows = library === "rc" ? RC_LIBRARY : STEEL_LIBRARY
  return rows.find((row) => row.id === id) || null
}

const libraryKey = (library) => (library === "rc" ? "rcLibrary" : "steelLibrary")
const given = (value) => value != null && value !== ""

/** The per-kg price of a library item, in the standard price shape. */
export const libraryKgPrice = (row) => ({
  low_price: row.low_price_kg,
  high_price: row.high_price_kg,
  average_price: row.average_price_kg,
  price_status: row.price_status_kg || "",
})

const libraryPrice = (row) => ({
  low_price: row.low_price,
  high_price: row.high_price,
  average_price: row.average_price,
  price_status: row.price_status || "",
})

export function savedLibraryItem(id, pricing = {}, library = "steel") {
  const base = libraryItemById(id, library)
  if (!base) return null
  const saved = pricing?.[libraryKey(library)]?.[id] || {}
  const basePrice = libraryPrice(base)
  const baseKg = libraryKgPrice(base)

  let price = basePrice
  if (hasPrice({ low_price: saved.low_price, high_price: saved.high_price, average_price: saved.average_price })) {
    const range = hasPrice({ low_price: saved.low_price, high_price: saved.high_price }) ? parsePrice(saved) : basePrice
    price = isUserPrice(saved) && given(saved.average_price) ? withUserPrice(range, saved.average_price) : range
  } else if (given(saved.priceMin) || given(saved.priceMax)) {
    const low = given(saved.priceMin) ? saved.priceMin : base.low_price
    const high = given(saved.priceMax) ? saved.priceMax : base.high_price
    // The old editor only changed priceMin and kept the library's priceMax.
    const oldEdit = given(saved.priceMin) && Number(low) !== base.low_price && Number(high) === base.high_price
    price = oldEdit ? withUserPrice(basePrice, low) : priceFromRange(low, high)
  }

  let kg = baseKg
  if (hasPrice({ low_price: saved.low_price_kg, high_price: saved.high_price_kg, average_price: saved.average_price_kg })) {
    kg = parsePrice({
      low_price: saved.low_price_kg ?? base.low_price_kg,
      high_price: saved.high_price_kg ?? base.high_price_kg,
      average_price: saved.average_price_kg,
      price_status: saved.price_status_kg,
    })
  } else if (given(saved.priceKgMin) || given(saved.priceKgMax)) {
    kg = priceFromRange(given(saved.priceKgMin) ? saved.priceKgMin : base.low_price_kg, given(saved.priceKgMax) ? saved.priceKgMax : base.high_price_kg)
  }
  // RC quotations are priced per kg, so a user price per metre carries over in proportion.
  if (library === "rc" && isUserPrice(price) && !isUserPrice(kg) && base.average_price > 0) {
    const exact = (price.low_price + price.high_price) / 2 || base.average_price
    kg = withUserPrice(kg, ((kg.low_price + kg.high_price) / 2) * (price.average_price / exact))
  }

  return withKgPrice(
    withPrice({ ...base, unitWeight: given(saved.unitWeight) ? Number(saved.unitWeight) : base.unitWeight }, price),
    kg,
  )
}

/** The record stored in the pricing file for one library item. */
function storedLibraryPrice(row) {
  return {
    low_price: row.low_price,
    high_price: row.high_price,
    average_price: row.average_price,
    price_status: row.price_status || "",
    low_price_kg: row.low_price_kg,
    high_price_kg: row.high_price_kg,
    average_price_kg: row.average_price_kg,
    price_status_kg: row.price_status_kg || "",
  }
}

export function libraryUserPrice(id, pricing, library, value) {
  const row = savedLibraryItem(id, pricing, library)
  if (!row) return {}
  const saved = pricing?.[libraryKey(library)]?.[id] || {}
  const base = libraryItemById(id, library)
  const next = {
    ...(given(saved.unitWeight) ? { unitWeight: saved.unitWeight } : {}),
    ...storedLibraryPrice(row),
    average_price: roundMoney(averagePrice(value)),
    price_status: USER_PRICE,
    // Let savedLibraryItem rescale the per-kg price from the new user price.
    ...(library === "rc" ? { average_price_kg: base.average_price_kg, price_status_kg: "" } : {}),
  }
  return { ...next, ...storedLibraryPrice(savedLibraryItem(id, { [libraryKey(library)]: { [id]: next } }, library)) }
}

/** Write every library item into the pricing file with low, high and average prices. */
export function storeLibraryPrices(pricing = {}) {
  const out = { ...pricing }
  for (const [library, rows] of [["steel", STEEL_LIBRARY], ["rc", RC_LIBRARY]]) {
    const key = libraryKey(library)
    out[key] = Object.fromEntries(
      rows.map((row) => {
        const saved = pricing?.[key]?.[row.id] || {}
        const current = savedLibraryItem(row.id, pricing, library)
        // Older saves left the low price under the item id.
        if (given(out[row.id])) out[row.id] = String(library === "rc" ? current.average_price_kg : current.average_price)
        return [row.id, { ...(given(saved.unitWeight) ? { unitWeight: saved.unitWeight } : {}), ...storedLibraryPrice(current) }]
      }),
    )
  }
  return out
}

/** Apply an older or incoming pricing snapshot without losing current user prices. */
export function keepUserLibraryPrices(current = {}, incoming = {}) {
  const out = { ...incoming }
  for (const [library, rows] of [["steel", STEEL_LIBRARY], ["rc", RC_LIBRARY]]) {
    const key = libraryKey(library)
    if (!incoming?.[key]) continue
    const merged = { ...incoming[key] }
    for (const row of rows) {
      const now = savedLibraryItem(row.id, current, library)
      if (!isUserPrice(now)) continue
      const next = savedLibraryItem(row.id, incoming, library)
      const kept = rereadPrice(libraryPrice(now), libraryPrice(next))
      merged[row.id] = {
        ...storedLibraryPrice(withPrice(next, kept)),
        ...(library === "rc" ? { price_status_kg: "" } : {}),
      }
      merged[row.id] = storedLibraryPrice(savedLibraryItem(row.id, { [key]: merged }, library))
    }
    out[key] = merged
  }
  return out
}

export function matchSteelLibrary(section = "", role = "") {
  const hay = compact(`${role} ${section}`)
  const written = String(section || "")
  if (/heb120|h120x120|120x120/.test(hay)) {
    return { item: libraryItemById("heb120"), assumed: !/heb/.test(hay), assumedLabel: "HEB 120 assumed for H 120x120" }
  }
  if (/152x89x16|ub152/.test(hay)) return { item: libraryItemById("ub152"), assumed: false }
  if (/pfc150x75x18/.test(hay)) return { item: libraryItemById("pfc150"), assumed: false }
  if (/pfc150x75|150x75/.test(hay)) {
    return { item: libraryItemById("pfc150"), assumed: true, assumedLabel: "PFC 150x75x18 assumed" }
  }
  if ((/pfc100x50|pfc100/.test(hay) || (/100x50/.test(hay) && /rafter/.test(hay))) && !/lc|cflc/.test(hay)) {
    return {
      item: libraryItemById("pfc100"),
      assumed: !/100x50x\d+/.test(hay),
      assumedLabel: "PFC 100x50 thickness assumed from library",
    }
  }
  if (/c75x50x20x2|cflc|lc75x50x20x2/.test(hay)) return { item: libraryItemById("lc75x2"), assumed: false }
  if (/lc125x50x20x2\.5|lc125.*2\.5/.test(hay)) return { item: libraryItemById("lc125x25"), assumed: false }
  if (/lc100x50x20x2\.5|lc100.*2\.5/.test(hay)) return { item: libraryItemById("lc100x25"), assumed: false }
  if (/lc125/.test(hay)) return { item: libraryItemById("lc125x25"), assumed: true, assumedLabel: "LC 125x50x20x2.5 assumed" }
  if (/lc100/.test(hay)) return { item: libraryItemById("lc100x25"), assumed: true, assumedLabel: "LC 100x50x20x2.5 assumed" }
  if (/76x3|76mm.*3|chs76|76.*chs/.test(hay)) return { item: libraryItemById("chs76"), assumed: false }
  if (/l60x60x6|60x60x6/.test(hay)) return { item: libraryItemById("l60"), assumed: false }
  if (/l50x50x5|50x50x5/.test(hay)) return { item: libraryItemById("l50"), assumed: false }
  if (/200x200x10/.test(hay)) return { item: libraryItemById("base200"), assumed: false }
  if (/250x230x12|12mm base plate|base plate/.test(hay) && /12/.test(hay + written)) {
    return { item: libraryItemById("plate12"), assumed: false }
  }
  if (/m16x400|holding/.test(hay) || /holding/.test(compact(role))) return { item: libraryItemById("hdm16"), assumed: false }
  if (/expansion|anchor/.test(hay) && /m16/.test(hay)) return { item: libraryItemById("anchor16"), assumed: false }
  if (/m16/.test(hay) && /8\.8/.test(written + role)) return { item: libraryItemById("m16_88"), assumed: false }
  if (/m12/.test(hay)) return { item: libraryItemById("m12_46"), assumed: false }
  const hit = STEEL_LIBRARY.find((row) => hay.includes(compact(row.name).slice(0, 12)))
  return hit ? { item: hit, assumed: false } : { item: null, assumed: false }
}

export function matchRcLibrary(size = "") {
  const key = compact(size).replace(/^r/, "r")
  const id = compact(size)
  return RC_LIBRARY.find((row) => row.id === id) || RC_LIBRARY.find((row) => compact(row.name).startsWith(id)) || null
}

export function libraryPercentsFor(jobType, pricing = {}) {
  if (jobType === "rc_columns") {
    return {
      labourPercent: pricing.rcLabourPercent || pricing.labourPercent || LIBRARY_PERCENTS.rcLabourPercent,
      consumablesPercent: pricing.rcConsumablesPercent || pricing.consumablesPercent || LIBRARY_PERCENTS.rcConsumablesPercent,
      marginPercent: pricing.rcMarginPercent || pricing.marginPercent || LIBRARY_PERCENTS.rcMarginPercent,
    }
  }
  return {
    labourPercent: pricing.steelLabourPercent || pricing.labourPercent || LIBRARY_PERCENTS.steelLabourPercent,
    consumablesPercent: pricing.steelConsumablesPercent || pricing.consumablesPercent || LIBRARY_PERCENTS.steelConsumablesPercent,
    marginPercent: pricing.steelMarginPercent || pricing.marginPercent || LIBRARY_PERCENTS.steelMarginPercent,
  }
}

export function figureStatus({ assumed = false, estimated = false, maxLength = false, calculated = false, confirmed = true } = {}) {
  if (assumed) return "ASSUMED"
  if (maxLength) return "MAX LENGTH"
  if (estimated) return "EST. PRICE"
  if (calculated) return "CALCULATED"
  if (confirmed) return "CONFIRMED"
  return "ESTIMATED"
}
