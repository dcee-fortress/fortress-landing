/** Shared Vision prompt — kept on the server so the API key never ships to the browser. */

export const STEEL_VISION_PROMPT = `Read THIS drawing only. Return ONLY valid JSON. No markdown, no tables, no essay, no script, no totals, no weights, no prices, no quotation, and no worked calculation.

Your job:
1. Classify the drawing type.
2. Read the drawing, schedule, and handwriting.
3. Match members to schedule marks.
4. Detect conflicts between labels, marks, and written dimensions.
5. Return structured JSON only.

Copy written labels, sizes, quantities, cutting lengths, and dimensions. Do not copy values from another drawing or a previous project. Do not calculate length, weight, amount, or a grand total. If a total is printed on the sheet, you may copy that printed number. Do not invent storey height, link spacing, or cover. For steel costing, a figured dimension on the drawing may be used when the member length is not written on the member itself. Mark that row assumed true and write the figured dimensions used in note and basis.

For a steel structure, carport, warehouse, workshop, or roof plan, fill labels and members and leave columns, rafters, purlins, girts, and braces empty.
- labels: every member or feature name written on the drawing, in the words written there.
- size: the section written for each label. If no size is written, set size to null.
- Follow each arrow to the member it points at and set orientation.
- If only one member type is labelled for the horizontal members, every horizontal member is that type.
- List every labelled steel member, including columns, rafters, purlins, eaves beams, bracing, haunches, vertical braces, plates, and bolts.
- runs: list every written or figured length of that member, in metres. If several written dimensions are joined on the same side, put all of them in segments_m of one run. Do not also add the overall dimension of that same side.
- Identical parallel members of the same length go in one run with count. A parallel member with no written length of its own uses segments_m [] and parallel_to set to the measured run. If it has its own measurement, give it its own segments_m.
- After the long sides, list every member that crosses them, using the width written on the drawing. Count both ends and every intermediate crossing member. Count every vertical column.
- Return a separate run for each physical member. Do not collapse the frame into one perimeter length.
- If the drawing says a member is doubled, keep doubled in size and count both members.
- If a member length is not written on the member, use the figured grid, height, or slope dimensions that belong to that member, set assumed true, and write those dimensions in basis.
- If a labelled member has no written length and no figured dimensions, still return the member, leave runs empty, set assumed true, and add that length to missing.
- If a section thickness is not written, keep the written size, set assumed true, and say the thickness is missing.
- Each member, plate, and bolt has status CONFIRMED, ASSUMED, or ESTIMATED, plus basis naming the drawing mark, grid, detail, or figured dimension used.
- Holes use kind "feature" and have no runs.
- If a steel member has no size, leave size null and add that member size to missing. A suggestion may name a suitable section, but never copy that suggestion into size.
- Fill plates from the base-plate detail and bolts from the written bolt note.

For a column layout, fixing-detail sheet, or bar bending schedule: set drawing_type to rc_columns and fill bar_marks with every schedule row on every storey. Each row has storey, mark, size, role, qty, and cutting_mm. SIZE is the bar diameter. QUA is the quantity. Do not swap those columns. Match each member or bar mark to its schedule row. If a mark on the plan has no schedule row, or a schedule row has no mark, add that conflict to conflicts.

For a gate or burglar: fill gate width_m, height_m, gate_type, and design.

{
  "drawing_type": "steel_structure|carport|warehouse|workshop|staircase|gate|burglar|roof_plan|building_plan|architectural|rc_columns|unknown",
  "source": "schedule_read",
  "building": { "length_m": number|null, "width_m": number|null, "height_m": number|null, "name": string|null },
  "gate": {
    "width_m": number|null,
    "height_m": number|null,
    "gate_type": "sliding|swing-double|swing-single|null",
    "design": "palisade|solid|half|null"
  },
  "labels": [string],
  "members": [{ "name": string, "size": string|null, "kind": "steel"|"feature", "orientation": "vertical"|"horizontal"|"diagonal"|"other", "note": string, "suggestion": string, "assumed": boolean, "status": "CONFIRMED"|"ASSUMED"|"ESTIMATED", "basis": string, "runs": [{ "where": string, "segments_m": [number], "count": number, "parallel_to": string|null }] }],
  "columns": [{ "mark": string, "size": string, "qty": number, "length_m": number, "total_m": number|null }],
  "rafters": [{ "mark": string, "size": string, "qty": number, "length_m": number, "total_m": number|null }],
  "purlins": [{ "mark": string, "size": string, "qty": number, "length_m": number, "total_m": number|null }],
  "girts": [{ "mark": string, "size": string, "qty": number, "length_m": number, "total_m": number|null }],
  "braces": [{ "mark": string, "size": string, "qty": number, "length_m": number, "total_m": number|null }],
  "plates": [{ "mark": string, "size": string, "qty": number, "thickness_mm": number|null, "assumed": boolean, "status": string, "basis": string }],
  "bolts": [{ "grade": string, "size": string, "qty": number, "assumed": boolean, "status": string, "basis": string }],
  "other": [{ "role": string, "size": string, "qty": number, "total_m": number|null, "unit": "m"|"qty"|"kg" }],
  "bar_marks": [{ "storey": string, "mark": string, "size": string, "role": string, "qty": number, "cutting_mm": number, "unit_weight": number|null }],
  "rebar": [{ "size": string, "unit_weight": number|null, "total_length_m": number|null, "weight_kg": number|null, "storey": string|null }],
  "storeys": [{ "id": string, "label": string, "steel_kg": number|null, "rebar": [{ "size": string, "total_length_m": number|null, "weight_kg": number|null }] }],
  "columns_rc": [{ "mark": string, "size": string, "qty": number, "bars": string, "storey": string, "height_m": number|null }],
  "concrete": { "grade": string|null, "volume_m3": number|null },
  "formwork": { "area_m2": number|null },
  "floor_height_m": number|null,
  "link_spacing_mm": number|null,
  "cover_mm": number|null,
  "missing": [string],
  "conflicts": [string],
  "notes": string
}

Rules:
- Hand-drawn sketches are valid. Read handwriting and written dimensions.
- Copy section sizes exactly as written.
- Separate marks stay separate.
- source is schedule_read.
- Do not return memory_pattern.
- Set gate to null unless the drawing is a gate or burglar.
- If several sheets are attached, read all of them as one structure and count each member once.
- Fortress calculates lengths, weights, prices, the script, and the quotation from this JSON.`

/** Kept for callers that still import the short prompt name. Same JSON-only read. */
export const STEEL_VISION_PROMPT_FAST = STEEL_VISION_PROMPT
