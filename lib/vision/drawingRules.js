/** Compact local rules. Gemini returns JSON; Fortress calculates and writes the script. */

export const DRAWING_RULES = {
  rc_columns: {
    id: "rc_columns",
    templates: ["length", "weight", "price"],
    priceUnit: "kg",
    read: "bar_marks: storey, mark, size, qty, cutting_mm",
    length: "quantity * cutting_mm / 1000",
    weight: "length_m * unit_weight",
    amount: "weight_kg * price_per_kg",
    members: ["Y8", "Y10", "Y12", "Y16", "Y20", "Y25", "Y32"],
  },
  steel_structure: {
    id: "steel_structure",
    templates: ["length", "weight", "price"],
    priceUnit: "m",
    read: "labels, sizes, member runs",
    length: "sum of member runs",
    weight: "length_m * kg_per_m",
    amount: "length_m * price_per_m",
    parallel: "copy a measured run only when parallel_to is set and this run has no own length",
    members: ["UB", "UC", "SHS", "plate", "I beam", "Channel"],
  },
}

export function rulesForDrawing(drawingType = "", jobType = "") {
  if (jobType === "rc_columns" || /rc_column|d0[12]|bending/.test(String(drawingType))) {
    return DRAWING_RULES.rc_columns
  }
  return DRAWING_RULES.steel_structure
}
