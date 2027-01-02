/**
 * Measure drawn bar extents from the vector lines of a PDF detail.
 * Bars are the heaviest lines inside a detail drawn to a stated scale.
 * Anything ambiguous is left out, so the calculator falls back to levels, link zones or a range.
 */

import { rcCloseupRegions } from "./rcDrawingText.js"

const MM_PER_POINT = 25.4 / 72
const to5 = (mm) => Math.round(mm / 10) * 10
const len = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1)
const vertical = (s) => Math.abs(s.x2 - s.x1) < 0.6
const horizontal = (s) => Math.abs(s.y2 - s.y1) < 0.6
const top = (s) => Math.min(s.y1, s.y2)
const bottom = (s) => Math.max(s.y1, s.y2)
const left = (s) => Math.min(s.x1, s.x2)
const right = (s) => Math.max(s.x1, s.x2)

const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

/** Straight stroked segments and small filled marks, in viewport coordinates. */
export function vectorsFromOperators(ops, OPS, transform) {
  const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  const segments = []
  const marks = []
  const stack = []
  let state = { m: transform, w: 1 }
  const at = (x, y) => [state.m[0] * x + state.m[2] * y + state.m[4], state.m[1] * x + state.m[3] * y + state.m[5]]
  for (let i = 0; i < ops.fnArray.length; i += 1) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i]
    if (fn === OPS.save) stack.push(state)
    else if (fn === OPS.restore) state = stack.pop() || state
    else if (fn === OPS.transform) state = { ...state, m: multiply(state.m, args) }
    else if (fn === OPS.setLineWidth) state = { ...state, w: Number(args[0]) || 0 }
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(state)
      if (args?.[0]) state = { ...state, m: multiply(state.m, Array.from(args[0])) }
    } else if (fn === OPS.paintFormXObjectEnd) state = stack.pop() || state
    else if (fn === OPS.constructPath) {
      const paint = args[0]
      const data = args[1]?.[0]
      if (!data || typeof data.length !== "number" || !(strokes.has(paint) || fills.has(paint))) continue
      const lines = []
      let line = []
      for (let j = 0; j < data.length; ) {
        const op = data[j++]
        if (op === 0) {
          if (line.length > 1) lines.push(line)
          line = [at(data[j], data[j + 1])]
          j += 2
        } else if (op === 1) {
          line.push(at(data[j], data[j + 1]))
          j += 2
        } else if (op === 2) {
          line.push(at(data[j + 4], data[j + 5]))
          j += 6
        } else if (op === 3) {
          line.push(at(data[j + 2], data[j + 3]))
          j += 4
        } else if (op === 4) {
          if (line.length > 1) line.push(line[0])
        } else break
      }
      if (line.length > 1) lines.push(line)
      if (fills.has(paint)) {
        const pts = lines.flat()
        if (!pts.length) continue
        const xs = pts.map((p) => p[0])
        const ys = pts.map((p) => p[1])
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
        if (x1 - x0 < 8 && y1 - y0 < 8) marks.push({ x0, x1, y0, y1 })
        continue
      }
      const w = Math.round(state.w * Math.hypot(state.m[0], state.m[1]) * 100) / 100
      for (const pts of lines) {
        for (let k = 1; k < pts.length; k += 1) {
          const s = { x1: pts[k - 1][0], y1: pts[k - 1][1], x2: pts[k][0], y2: pts[k][1], w }
          if (len(s) > 1) segments.push(s)
        }
      }
    }
  }
  return { segments, dots: dotsFrom(marks) }
}

/** Group touching filled pieces into round dots, the usual marker where a leader meets a bar. */
function dotsFrom(marks) {
  const groups = []
  for (const m of marks) {
    const g = groups.slice(-6).find((o) => m.x0 <= o.x1 + 0.3 && m.x1 >= o.x0 - 0.3 && m.y0 <= o.y1 + 0.3 && m.y1 >= o.y0 - 0.3)
    if (g) Object.assign(g, { x0: Math.min(g.x0, m.x0), x1: Math.max(g.x1, m.x1), y0: Math.min(g.y0, m.y0), y1: Math.max(g.y1, m.y1), n: g.n + 1 })
    else groups.push({ ...m, n: 1 })
  }
  return groups
    .filter((g) => g.n >= 6 && g.x1 - g.x0 > 1.5 && g.x1 - g.x0 < 8 && Math.abs(g.x1 - g.x0 - (g.y1 - g.y0)) < 0.8)
    .map((g) => ({ x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2 }))
}

function scaleNear(items, x, y) {
  const hit = items.find((i) => Math.abs(i.x - x) < 120 && i.y >= y - 5 && i.y < y + 40 && /1\s*:\s*\d+/.test(i.text))
  const ratio = Number((hit?.text.match(/1\s*:\s*(\d+)/) || [])[1])
  return ratio >= 5 && ratio <= 200 ? ratio * MM_PER_POINT : 0
}

const inside = (s, r) => left(s) >= r.x && right(s) <= r.x + r.width && top(s) >= r.y && bottom(s) <= r.y + r.height
const touches = (a, b, tol = 0.8) =>
  [[a.x1, a.y1], [a.x2, a.y2]].some(([x, y]) => Math.hypot(x - b.x1, y - b.y1) < tol || Math.hypot(x - b.x2, y - b.y2) < tol)

function chains(segs) {
  const rest = new Set(segs)
  const out = []
  for (const s of segs) {
    if (!rest.delete(s)) continue
    const group = [s]
    for (let i = 0; i < group.length; i += 1) {
      for (const o of rest) {
        if (!touches(group[i], o)) continue
        rest.delete(o)
        group.push(o)
      }
    }
    out.push(group)
  }
  return out
}

/**
 * Net extent of each bar drawn in one column elevation, bottom first.
 * The overlap with the bar above is taken off, because the calculator adds the lap.
 */
export function measureColumnBars(vectors, region, mmPerPt) {
  const segs = vectors.segments.filter((s) => inside(s, region))
  const tall = segs.filter((s) => vertical(s) && len(s) * mmPerPt >= 1500)
  let outline = null
  for (const a of tall) {
    for (const b of tall) {
      const gap = (b.x1 - a.x1) * mmPerPt
      if (a.w !== b.w || gap < 150 || gap > 1200 || Math.abs(top(a) - top(b)) > 1.5 || Math.abs(bottom(a) - bottom(b)) > 1.5) continue
      if (!outline || len(a) > len(outline.a) + 1 || (Math.abs(len(a) - len(outline.a)) <= 1 && b.x1 - a.x1 > outline.b.x1 - outline.a.x1)) outline = { a, b }
    }
  }
  if (!outline) return null
  const [x0, x1, y0, y1] = [outline.a.x1, outline.b.x1, top(outline.a), bottom(outline.a)]
  const reach = 1500 / mmPerPt
  const within = segs.filter((s) => s.w > outline.a.w && left(s) > x0 && right(s) < x1 && top(s) >= y0 - 1 && top(s) < y1 && bottom(s) < y1 + reach)
  if (!within.length) return null
  const heavy = Math.max(...within.map((s) => s.w))
  const spans = chains(within.filter((s) => s.w === heavy))
    .map((g) => ({ y0: Math.min(...g.map(top)), y1: Math.max(...g.map(bottom)) }))
    .filter((g) => (g.y1 - g.y0) * mmPerPt >= 300)
    .sort((a, b) => b.y1 - a.y1)
  // Legs drawn side by side over the same height are one bar group.
  const bars = []
  for (const s of spans) {
    const same = bars.find((b) => Math.abs(b.y0 - s.y0) * mmPerPt < 60 && Math.abs(b.y1 - s.y1) * mmPerPt < 60)
    if (!same) bars.push(s)
  }
  if (!bars.length || bars.length > 12) return null
  if ((y1 - bars[0].y1) * mmPerPt > 300 || (bars[bars.length - 1].y0 - y0) * mmPerPt > 300) return null
  const extents = []
  for (let i = 0; i < bars.length; i += 1) {
    const next = bars[i + 1]
    if (next && (next.y0 >= bars[i].y0 || (bars[i].y0 - next.y1) * mmPerPt > 150)) return null
    const end = next ? Math.max(bars[i].y0, next.y1) : bars[i].y0
    extents.push(to5((bars[i].y1 - end) * mmPerPt))
  }
  if (extents.some((e) => e < 200)) return null
  return { drawn_height_mm: to5((y1 - y0) * mmPerPt), extents_mm: extents }
}

/**
 * Bars drawn along the flights of a staircase plan. Works in a frame where
 * `along` runs up the flight and `across` runs over its width.
 */
export function measureStairBars(vectors, region, mmPerPt, stairs = {}) {
  const width = Number(stairs.width_mm) || 0
  const tread = Number(stairs.tread_mm) || 0
  if (!width || !tread) return null
  const segs = vectors.segments.filter((s) => inside(s, region))
  for (const sideways of [false, true]) {
    const frame = (s) => (sideways ? { a1: s.x1, a2: s.x2, c1: s.y1, c2: s.y2, s } : { a1: s.y1, a2: s.y2, c1: s.x1, c2: s.x2, s })
    const all = segs.filter((s) => vertical(s) || horizontal(s)).map(frame).map((f) => ({
      ...f, a0: Math.min(f.a1, f.a2), a9: Math.max(f.a1, f.a2), c0: Math.min(f.c1, f.c2), c9: Math.max(f.c1, f.c2),
    }))
    const cross = all.filter((f) => f.a9 - f.a0 < 0.6)
    const run = all.filter((f) => f.c9 - f.c0 < 0.6)
    const treads = cross.filter((f) => Math.abs((f.c9 - f.c0) * mmPerPt - width) < 20)
    const flights = []
    for (const t of treads) {
      let f = flights.find((o) => Math.abs(o.c0 - t.c0) < 2 && o.w === t.s.w)
      if (!f) flights.push((f = { c0: t.c0, c9: t.c9, w: t.s.w, at: [] }))
      f.at.push(t.a0)
    }
    const step = tread / mmPerPt
    const found = flights
      .map((f) => ({ ...f, at: f.at.sort((p, q) => p - q) }))
      .filter((f) => f.at.length >= 3 && f.at.slice(1).every((v, i) => Math.abs(v - f.at[i] - step) < step * 0.08))
      .sort((p, q) => p.c0 - q.c0)
    if (!found.length || found.length > 2) continue
    const w = found[0].w
    const edges = run.filter((f) => f.s.w === w)
    for (const f of found) {
      const side = edges.filter((e) => (Math.abs(e.c0 - f.c0) < 2 || Math.abs(e.c0 - f.c9) < 2) && e.a0 <= f.at[0] + 1 && e.a9 >= f.at[f.at.length - 1] - 1)
      const shortest = side.sort((p, q) => p.a9 - p.a0 - (q.a9 - q.a0))[0]
      f.a0 = shortest && f.at[0] - shortest.a0 <= step * 1.1 ? shortest.a0 : f.at[0] - step
      f.a9 = shortest && shortest.a9 - f.at[f.at.length - 1] <= step * 1.1 ? shortest.a9 : f.at[f.at.length - 1] + step
    }
    const going = (Number(stairs.flight_treads) || Number(stairs.treads) || 0) * tread
    if (going && found.some((f) => Math.abs((f.a9 - f.a0) * mmPerPt - going) > tread)) continue
    const bars = []
    found.forEach((f, index) => {
      const candidates = run.filter((b) => b.s.w > w && b.c0 > f.c0 && b.c0 < f.c9 && b.a9 > f.a0 && b.a0 < f.a9 && (b.a9 - b.a0) * mmPerPt >= 300)
      if (!candidates.length) return
      const heavy = Math.max(...candidates.map((b) => b.s.w))
      for (const b of candidates.filter((c) => c.s.w === heavy)) {
        const over = Math.max(0, Math.min(b.a9, f.a9) - Math.max(b.a0, f.a0))
        const total = b.a9 - b.a0
        // A leg joined across to a twin leg is one U-bar.
        const twin = bars.find((o) => o.flight === index && Math.abs(o.a0 - b.a0) < 1 && Math.abs(o.a9 - b.a9) < 1 && cross.some((c) => c.s.w === heavy && Math.abs(c.c0 - Math.min(o.c, b.c0)) < 1 && Math.abs(c.c9 - Math.max(o.c, b.c0)) < 1))
        if (twin) {
          twin.legs = 2
          twin.cs.push(b.c0)
          continue
        }
        bars.push({ flight: index, a0: b.a0, a9: b.a9, c: b.c0, cs: [b.c0], legs: 1, flight_extent_mm: to5(over * mmPerPt), landing_extent_mm: to5((total - over) * mmPerPt) })
      }
    })
    if (!bars.length) continue
    const leaders = all.filter((f) => f.s.w < w && len(f.s) > 15)
    const dots = vectors.dots.map((d) => (sideways ? { a: d.x, c: d.y } : { a: d.y, c: d.x }))
    for (const b of bars) {
      b.leaders = []
      for (const d of dots) {
        if (!b.cs.some((c) => Math.abs(c - d.c) < 1.2) || d.a < b.a0 || d.a > b.a9) continue
        for (const l of leaders) {
          if (l.a9 - l.a0 > 0.6 || Math.abs(l.a0 - d.a) > 1.2 || d.c < l.c0 || d.c > l.c9) continue
          const f = found[b.flight]
          const ends = [l.c0 < f.c0 - 10 ? l.c0 : null, l.c9 > f.c9 + 10 ? l.c9 : null].filter((v) => v != null)
          for (const c of ends) b.leaders.push(sideways ? { x: l.a0, y: c, sideways } : { x: c, y: l.a0, sideways })
        }
      }
    }
    return {
      sideways,
      flights: found.length,
      bars: bars.map(({ flight, legs, flight_extent_mm, landing_extent_mm, leaders: l }) => ({ flight, legs, flight_extent_mm, landing_extent_mm, leaders: l })),
    }
  }
  return null
}

/** Measured geometry for every column and stair close-up on the sheet. */
export function measureRcBars(vectors, page, parsed) {
  const out = { columns: {}, stairs: [] }
  if (!vectors?.segments?.length) return out
  for (const region of rcCloseupRegions(page, parsed)) {
    if (region.kind === "columns") {
      const c = parsed.columns.find((o) => o.location === region.owner)
      const k = c && scaleNear(page.items, c.x, c.y)
      const m = k && measureColumnBars(vectors, region, k)
      if (m) out.columns[c.location] = m
    } else if (region.kind === "staircase") {
      const t = page.items.find((i) => i.text === region.owner)
      const k = t && scaleNear(page.items, t.x, t.y)
      const m = k && measureStairBars(vectors, region, k, parsed.stairs)
      if (m) out.stairs.push({ owner: region.owner, region, ...m })
    }
  }
  return out
}

/**
 * Give each located callout the measured bar its leader points to.
 * `located` holds { full_mark, x, y } in sheet coordinates.
 */
export function attachStairExtents(measured, located) {
  const leaders = measured.bars.flatMap((bar) => bar.leaders.map((l) => ({ ...l, bar })))
  const out = []
  const hits = []
  for (const item of located) {
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue
    if (/link|stirrup|binder|[-\s][TB]2$/i.test(String(item.full_mark || "").trim())) continue
    const scored = leaders
      .map((l) => {
        const off = l.sideways ? Math.abs(item.x - l.x) : Math.abs(item.y - l.y)
        const gap = l.sideways ? Math.abs(item.y - l.y) : Math.abs(item.x - l.x)
        return { l, off, gap }
      })
      .filter((s) => s.off < 16 && s.gap < 90)
      .sort((p, q) => p.off + p.gap * 0.1 - (q.off + q.gap * 0.1))
    if (scored.length) hits.push({ item, bar: scored[0].l.bar })
  }
  for (const { item, bar } of hits) {
    // One drawn bar stands for one layer on each face. More than that means a label was misplaced.
    const face = (h) => (String(h.item.full_mark).toUpperCase().match(/[-\s]([TB])1$/) || ["", "?"])[1]
    if (hits.filter((h) => h.bar === bar && face(h) === face({ item })).length > 1) continue
    const area = measured.flights === 2 ? (measured.sideways ? ["upper", "lower"] : ["left", "right"])[bar.flight] : ""
    out.push({
      full_mark: item.full_mark,
      area,
      flight_extent_mm: bar.flight_extent_mm,
      landing_extent_mm: bar.landing_extent_mm,
      ...(bar.legs === 2 ? { legs: 2 } : {}),
    })
  }
  return out
}
