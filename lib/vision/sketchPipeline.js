/**
 * Sketch pipeline, vision side. Each pass only copies what is visible.
 * The vision call is injected, so this module has no link to the RC or
 * steel schedule readers. All arithmetic lives in sketchTakeoff.js.
 */
import { assembleSketchExtraction, confirmSketchSections, crossCheckSketch, SKETCH_TILES } from "./sketchTakeoff.js"

export const DRAWING_KINDS = ["SKETCH", "RC", "STEEL_SCHEDULE"]

export const DETECT_PROMPT = `Classify this construction drawing. Do not list members or quantities. Return ONLY JSON.
- "RC": reinforced concrete. Rebar callouts such as Y12, R8, T16, bar bending schedules, concrete column or footing details, concrete grades.
- "STEEL_SCHEDULE": a formal engineering or CAD steel drawing. Title block, grid lines, member marks such as C1 or R1, a printed member schedule or cutting list.
- "SKETCH": a hand-drawn or simple informal sketch of a steel frame or fabrication, with a few written labels and dimensions.
- "OTHER": a gate, burglar bars, palisade fence, architectural floor plan, or anything else.
{"drawingType": "SKETCH"|"RC"|"STEEL_SCHEDULE"|"OTHER", "confidence": number between 0 and 1}`

export const SECTION_PASS_PROMPT = `SKETCH PASS 1. Find ONLY the section labels written in this image. Return ONLY JSON.
A section label names a steel profile or gives a steel section size, for example "I Beam", "Channel iron 100x50", "50x50x5 angle", "SHS 40x40x2".
- "label": copy the text exactly as written. Join the words and size of one label even when they sit on two lines.
- "type": the profile named in that label.
- "size": the section size written in that label, or null.
- "box": [ymin, xmin, ymax, xmax] of the label text, each 0 to 1000 within this image.
- "confidence": 0 to 1, how sure you are of the text.
- "cutOff": true when part of the label is cut by the image edge.
Do not count members. Do not read lengths. Do not calculate anything. Do not add a section that is not written.
Also copy any other written words that name a part of the structure without a steel profile or size (for example "bracing") into "otherLabels", so they can be reported. Ignore printed page text, dates and titles.
{"sections": [{"label": string, "type": string, "size": string|null, "box": [number], "confidence": number, "cutOff": boolean}], "otherLabels": [{"label": string, "box": [number]}]}`

const pct = (v) => Math.round(v * 100)
const tileList = (tiles) =>
  tiles.map((t, i) => {
    const [x, y, w, h] = t.rect
    return `Image ${i + 1}: ${t.name}, covering ${pct(x)}-${pct(x + w)}% across and ${pct(y)}-${pct(y + h)}% down the whole sketch.`
  }).join("\n")

const TILE_RULES = `These images are overlapping enlarged crops of one sketch. Give one entry in "crops" for each crop and do not merge them. "image" is the number of the crop. Every box is measured within that crop.`

/** Wrap the single-image shape on the last line into one object holding every crop. */
const perCrop = (prompt) => {
  const cut = prompt.lastIndexOf("\n{")
  return `${prompt.slice(0, cut)}\nReturn one JSON object: {"crops": [{"image": number, ${prompt.slice(cut + 2)}]}`
}

export const tileSectionPrompt = (tiles) => perCrop(SECTION_PASS_PROMPT.replace("SKETCH PASS 1. ", `SKETCH PASS 1. ${TILE_RULES}\n${tileList(tiles)}\n`))

export function memberPassPrompt(sections, tiles = []) {
  const allowed = sections.map((s) => `- ${s.id}: "${s.label}"`).join("\n")
  const scope = tiles.length
    ? `${TILE_RULES}\n${tileList(tiles)}\nImage ${tiles.length + 1} is the whole sketch and shows where each section label points. Use it to decide which confirmed section each member in a crop belongs to, even when the label is outside that crop. Give no entry for image ${tiles.length + 1}. For every crop that shows a written length, list the members in that crop which use that length. "quantity" is the number of those members visible in that crop.`
    : "This image is the whole sketch."
  const prompt = `SKETCH PASS 2. ${scope} Return ONLY JSON.
Read members ONLY for these confirmed section types:
${allowed}
Do not search for any other member type. Do not calculate totals, weights or prices. Never invent members.

"dimensions": every length dimension written in this image, copied exactly, for example "3600" or "2.5m". Leave out section sizes.

"members": one entry per group of identical members of one confirmed section.
- "section": the id only, such as "S1".
- "where": short place, for example "legs", "long sides", "short sides", "middle cross member".
- "position": "outer_side" (edge of the frame), "support" (leg or post), "inner" (inside the frame between outer sides), "diagonal" or "other".
- "quantity": how many identical drawn members are in this group.
- "length": the written dimension text for ONE whole member. Use the overall dimension when written. Only when no overall dimension is written, give the chained dimensions that run end to end along that same straight member. Never combine dimensions of different sides. Never give both overall and chained. Members of different lengths go in separate entries.
- "totalLength": only when the sketch writes the word "total" (or similar) beside one combined length for several members, copy that text including the word. Otherwise null. The overall dimension of a single member belongs in "length".
- "basis":
  "written" = the dimension is written on, along or pointing at this member.
  "opposite_side" = the opposite outer side of the same rectangle carries the dimension.
  "same_supports" = identical legs or posts carrying the same level frame, with the height written once.
  "inferred" = any other borrowed or estimated length. An inner member with no dimension of its own is "inferred".
  "none" = no dimension. Leave "length" empty.
- "marks": separate marks written on parts of the member, such as ["B1","B2"], else []. One continuous member stays one member across joints.
- "box": [ymin, xmin, ymax, xmax] around the dimension text used, or around the member when there is none, 0 to 1000 within this image.
- "confidence": 0 to 1.
Include members of these sections that have no dimension, with basis "none". A small profile detail is not a member.
{"dimensions": [string], "members": [{"section": string, "where": string, "position": string, "quantity": number, "length": [string], "totalLength": string|null, "basis": string, "marks": [string], "box": [number], "confidence": number}]}`
  return tiles.length ? perCrop(prompt) : prompt
}

/** A second, independently worded reading of the full image. It can only raise doubts. */
export const CHECK_MARK = "Trace every drawn member of each section, including those at the back, before you count."
export const memberCheckPrompt = (sections) =>
  memberPassPrompt([...sections].reverse()).replace("This image is the whole sketch.", `This image is the whole sketch. ${CHECK_MARK}`)

export function readDetection(read = {}) {
  const kind = String(read?.drawingType || "").trim().toUpperCase()
  const raw = Number(read?.confidence)
  const confidence = raw > 1 ? raw / 100 : raw
  return {
    drawingType: DRAWING_KINDS.includes(kind) ? kind : "OTHER",
    confidence: Number.isFinite(confidence) ? confidence : 0,
  }
}

/** Only a clear sketch leaves the existing reader. */
export const routesToSketch = (detection) => detection?.drawingType === "SKETCH" && detection.confidence >= 0.7

const FULL = { id: "full", name: "Full image", rect: [0, 0, 1, 1], tile: false }

/** Accept the full image plus known tiles. Tile geometry always comes from code. */
export function sketchViews(full, tiles = []) {
  const views = [{ ...FULL, dataUrl: full }]
  for (const tile of SKETCH_TILES) {
    const hit = (Array.isArray(tiles) ? tiles : []).find((t) => t?.id === tile.id)
    if (hit && /^data:image\/(jpeg|png|webp);base64,/.test(String(hit.dataUrl || ""))) views.push({ ...tile, tile: true, dataUrl: hit.dataUrl })
  }
  return views
}

const strip = ({ dataUrl: _drop, ...view }) => view
const isObject = (v) => Boolean(v) && typeof v === "object"

const arr = (v) => (Array.isArray(v) ? v : [])

/** Split one batched crop reading back into its crops. Entries without a valid crop are dropped. */
function splitTiles(tiles, read) {
  const groups = arr(read.crops).filter(isObject)
  return tiles.map((tile, i) => {
    const number = i + 1
    const own = groups.filter((g, j) => (g.image == null ? j + 1 : Number(g.image)) === number)
    const pick = (key) => [...own.flatMap((g) => arr(g[key])), ...arr(read[key]).filter((e) => Number(e?.image) === number)]
    return { view: strip(tile), read: { sections: pick("sections"), otherLabels: [], members: pick("members"), dimensions: [...own.flatMap((g) => arr(g.dimensions)), ...(i === 0 ? arr(read.dimensions) : [])] } }
  })
}

/** Crops only support the full image, so a slow crop reading is left behind. */
function within(ms, promise) {
  let timer
  const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms) })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

async function runPass([full, ...tiles], read, fullPrompt, tilePrompt, context = []) {
  const [whole, crops] = await Promise.allSettled([
    read([full.dataUrl], fullPrompt),
    tiles.length ? within(25_000, read([...tiles.map((t) => t.dataUrl), ...context], tilePrompt)) : Promise.resolve(null),
  ])
  // The full image anchors the reading. Failed crops only remove support.
  if (whole.status === "rejected") throw whole.reason
  const first = Array.isArray(whole.value?.crops) ? whole.value.crops[0] : whole.value
  const out = [{ view: strip(full), read: isObject(first) ? first : {} }]
  if (crops.status === "fulfilled" && isObject(crops.value)) out.push(...splitTiles(tiles, crops.value))
  return out
}

/** read(images, prompt) resolves to parsed JSON. Crops share one request per pass to limit vision calls. */
export async function runSketchPipeline({ full, tiles = [], read }) {
  const views = sketchViews(full, tiles)
  const crops = views.slice(1)
  const pass1 = await runPass(views, read, SECTION_PASS_PROMPT, tileSectionPrompt(crops))
  const found = confirmSketchSections(pass1)
  const [pass2, check] = found.sections.length
    ? await Promise.all([
        runPass(views, read, memberPassPrompt(found.sections), memberPassPrompt(found.sections, crops), [full]),
        within(25_000, Promise.resolve().then(() => read([full], memberCheckPrompt(found.sections)))).catch(() => null),
      ])
    : [[], null]
  const second = Array.isArray(check?.crops) ? check.crops[0] : check
  const extraction = assembleSketchExtraction(pass1, pass2)
  return {
    extraction: isObject(second) ? crossCheckSketch(extraction, assembleSketchExtraction(pass1, [{ view: FULL, read: second }])) : extraction,
    calls: (crops.length ? 2 : 1) * (found.sections.length ? 2 : 1) + (found.sections.length ? 1 : 0),
    raw: { pass1, pass2 },
  }
}
