// src/layout/placement.js
// FaithScore's marking-placement engine: where dynamics, hairpins, octave lines and staff text go.
//
// It treats placement as an engraving problem, not CSS:
//   • every distance is in STAFF SPACES (sp) — the gap between two adjacent staff lines —
//     and is converted to pixels with the sp of the staff it belongs to;
//   • every marking is anchored to a musical position (note / beat / bar) and to the real
//     staff-line coordinates of its own staff;
//   • each marking has a bounding box; boxes may not overlap notes, stems, lyrics, the staff
//     or other markings (with a per-category minimum clearance);
//   • when they would, the lower-priority marking moves AWAY from the staff — a marking
//     never moves along the staff, so it never loses its musical position;
//   • dynamics and hairpins that sit together share one level;
//   • the user's own drag offset (also in sp) is applied last and always wins.
//
// This module is pure (no DOM / React) so it can be tested directly.

export const SP_MM = 1.75                         // MuseScore's default: 1 sp = 1.75 mm
export const spToPx96 = (sp) => (sp * SP_MM * 96) / 25.4   // ≈ 6.6142 px at 96 dpi
export const spToPt   = (sp) => (sp * SP_MM * 72) / 25.4   // ≈ 4.9606 pt in a PDF
export const spToUnits = (d, spSize) => d * spSize          // D_rendered = D_sp × S_sp

// ── Configuration ────────────────────────────────────────────────────────────
// `source` says where each number comes from, so documented MuseScore values are never
// confused with FaithScore's own choices:
//   'ms4'  — read from MuseScore 4's style definitions (src/engraving/style/styledef.cpp)
//   'fs'   — a FaithScore value (MuseScore has no direct equivalent, or we chose differently)
// `pos` is the offset, in sp, of the marking's baseline (text) or centre line (lines) from the
// staff edge: negative = above the top line, positive = below the bottom line.
export const PLACEMENT = {
  dynamics:  { posAbove: -1.0,  posBelow: 2.0,  minDist: 0.5,  source: 'ms4',
               note: 'MuseScore 4 source says 2.0 / −1.0 (older documentation quotes 2.5 / −1.5)' },
  hairpin:   { posAbove: -1.75, posBelow: 1.75, minDist: 0.7,  height: 1.15, contHeight: 0.5, lineWidth: 0.12, source: 'ms4' },
  ottava:    { posAbove: -2.0,  posBelow: 2.0,  minDist: 0.7,  hook: 1.0, lineWidth: 0.11, source: 'ms4',
               numbersOnly: { value: false, source: 'fs', ms4Default: true } },
  staffText: { posAbove: -1.0,  posBelow: 2.5,  minDist: 0.5,  source: 'ms4' },
  jumpText:  { posAbove: -2.0,  posBelow: 2.5,  minDist: 0.5,  source: 'fs',
               note: 'D.C./D.S./Fine/Coda text: MuseScore uses a separate "repeat text" style; FaithScore treats it as staff text, a little higher' },
  tempo:     { posAbove: -2.0,  minDist: 0.5, source: 'ms4' },
  rehearsal: { posAbove: -2.0,  minDist: 0.5, source: 'ms4' },
  fermata:   { posAbove: -0.5,  posBelow: 0.5, minDist: 0.4, source: 'ms4' },
  articulation: { minDist: 0.4, source: 'ms4' },
  lyrics:    { posBelow: 3.0,   minDist: 0.25, source: 'ms4' },
  hairpinDynamicsDistance: { value: 0.5, source: 'ms4' },     // gap between a hairpin and its dynamic
  vocalStavesAbove: { value: true, source: 'ms4' },           // dynamicsHairpinsAboveForVocalStaves
  alignGap: { value: 1.0, source: 'fs' },                     // markings closer than this share a level
  noteheadHalfWidth: { value: 0.6, source: 'ms4' },
}

// Leland (SMuFL) dynamics: advance width and bounding box in sp (y up from the baseline).
// Read from the font itself (hmtx + metadata.json); the font em is 4 sp.
const DYN_GLYPHS = {
  p: { ch: '\uE520', adv: 1.268, top: 1.052, bottom: -0.652 },
  m: { ch: '\uE521', adv: 1.496, top: 1.004, bottom: -0.008 },
  f: { ch: '\uE522', adv: 1.336, top: 1.684, bottom: -0.772 },
  r: { ch: '\uE523', adv: 0.920, top: 1.016, bottom: 0.0 },
  s: { ch: '\uE524', adv: 0.832, top: 1.052, bottom: -0.020 },
  z: { ch: '\uE525', adv: 0.956, top: 1.032, bottom: -0.004 },
  n: { ch: '\uE526', adv: 1.020, top: 1.016, bottom: -0.004 },
}
export const DYNAMIC_EM_SP = 4

// "mf" → glyph run, or null when the word isn't made of dynamic letters (then it's plain text)
export function dynamicGlyphs(value) {
  const v = String(value || '')
  if (!v || ![...v].every((c) => DYN_GLYPHS[c])) return null
  let adv = 0, top = -Infinity, bottom = Infinity
  for (const c of v) { const g = DYN_GLYPHS[c]; adv += g.adv; top = Math.max(top, g.top); bottom = Math.min(bottom, g.bottom) }
  return { text: [...v].map((c) => DYN_GLYPHS[c].ch).join(''), advance: adv, top, bottom }
}

const JUMP_WORDS = /^(d\.?\s?[cs]\.?|da capo|dal segno|fine|coda|to coda|segno|d\.?\s?[cs]\.?\s+al\s+(fine|coda))/i
export const isJumpText = (t) => JUMP_WORDS.test(String(t || '').trim())

// ── Geometry helpers ─────────────────────────────────────────────────────────
export function staffAnchors(zone) {
  const sp = zone.staveLineSpacing
  const topLineY = zone.staveTopLineY
  return { topLineY, bottomLineY: topLineY + 4 * sp, staffSpace: sp, staffBounds: { x0: zone.x, x1: zone.x + zone.width, y0: topLineY, y1: topLineY + 4 * sp } }
}

// x of a beat inside a bar, from the note anchors the renderer recorded (so it follows the real
// note spacing, not a straight-line guess). Beyond the last note it runs on to the barline.
export function xAtBeat(zone, beat, capacity) {
  const a = [...(zone.beatAnchors || [])].sort((p, q) => p.beat - q.beat)
  const endX = zone.endX ?? zone.x + zone.width
  if (!a.length) {
    const x0 = zone.beat0X ?? zone.x
    return x0 + (Math.max(0, beat) / Math.max(1, capacity || 4)) * (endX - x0)
  }
  if (beat <= a[0].beat) return a[0].x
  for (let i = 1; i < a.length; i++) {
    if (beat <= a[i].beat + 1e-9) {
      const p = a[i - 1], q = a[i]
      return q.beat === p.beat ? q.x : p.x + ((beat - p.beat) / (q.beat - p.beat)) * (q.x - p.x)
    }
  }
  const last = a[a.length - 1]
  if (capacity && capacity > last.beat) return last.x + ((beat - last.beat) / (capacity - last.beat)) * Math.max(0, endX - last.x)
  return last.x
}

const overlapsX = (a, b, pad) => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad
const overlapsY = (a, b, gap) => a.y0 < b.y1 + gap && a.y1 > b.y0 - gap
const shifted = (box, dy) => ({ x0: box.x0, x1: box.x1, y0: box.y0 + dy, y1: box.y1 + dy })

// ── Layout ───────────────────────────────────────────────────────────────────
// input: {
//   zones        measure zones from the renderer: { partId, measureIndex, x, y, width, endX, beat0X,
//                staveTopLineY, staveLineSpacing, beatAnchors:[{beat,x}], noteBoxes:[{x0,x1,y0,y1}],
//                lyricTop?, lyricBottom? }
//   score        { parts, dynamics, hairpins, octaveLines, staffTexts }
//   isVocal      (part) => boolean
//   capacity     (part, measureIndex) => beats in that bar
//   measureText  (text, px, {style,weight}) => width in px
//   config       defaults to PLACEMENT
// }
// → { items, byId, diagnostics }
export function layoutMarkings({ zones, score, isVocal = () => false, capacity = () => 4, measureText, config = PLACEMENT }) {
  const zoneAt = new Map()
  for (const z of zones) zoneAt.set(`${z.partId}:${z.measureIndex}`, z)
  const partById = new Map((score.parts || []).map((p) => [p.id, p]))
  const entries = []

  const sideFor = (kind, m, part, extra) => {
    if (m.placement === 'above' || m.placement === 'below') return m.placement
    if (kind === 'dynamic' || kind === 'hairpin') return config.vocalStavesAbove.value && isVocal(part) ? 'above' : 'below'
    if (kind === 'ottava') return /8vb|15mb/i.test(m.type) ? 'below' : 'above'
    return 'above'
  }
  const lineKeyOf = (z) => `${z.partId}@${Math.round(z.y)}`
  const posOf = (cfg, side) => (side === 'above' ? cfg.posAbove : cfg.posBelow)

  // 1. one entry per drawn piece (a hairpin or octave line that wraps onto a new system is one
  //    piece per system)
  for (const d of score.dynamics || []) {
    const z = zoneAt.get(`${d.partId}:${d.measureIndex}`); if (!z) continue
    const part = partById.get(d.partId)
    const A = staffAnchors(z), sp = A.staffSpace
    const side = sideFor('dynamic', d, part)
    const cx = xAtBeat(z, d.beat, capacity(part, d.measureIndex))
    const g = dynamicGlyphs(d.value)
    const w = g ? g.advance * sp : measureText(String(d.value), 2.02 * sp, { style: 'italic' })
    const asc = g ? g.top * sp : 1.45 * sp, desc = g ? -g.bottom * sp : 0.55 * sp
    entries.push({ kind: 'dynamic', id: d.id, partId: d.partId, line: lineKeyOf(z), z, A, sp, side, stage: 0, cfg: config.dynamics,
      x0: cx - w / 2, x1: cx + w / 2, relTop: -asc, relBottom: desc, edge: side === 'above' ? A.topLineY : A.bottomLineY,
      pos: posOf(config.dynamics, side), shape: { type: 'dynamic', value: d.value, glyphs: g, cx, w, em: DYNAMIC_EM_SP * sp }, marking: d })
  }

  for (const t of score.staffTexts || []) {
    const z = zoneAt.get(`${t.partId}:${t.measureIndex}`); if (!z) continue
    const part = partById.get(t.partId)
    const A = staffAnchors(z), sp = A.staffSpace
    const jump = isJumpText(t.text)
    const cfg = jump ? config.jumpText : config.staffText
    const side = sideFor('staffText', t, part)
    const x = xAtBeat(z, t.beat, capacity(part, t.measureIndex)) - config.noteheadHalfWidth.value * sp
    const em = (jump ? 2.4 : 2.02) * sp
    const w = measureText(String(t.text), em, { style: jump ? 'italic' : 'normal', weight: jump ? 'bold' : 'normal' })
    entries.push({ kind: 'staffText', id: t.id, partId: t.partId, line: lineKeyOf(z), z, A, sp, side, stage: 1, cfg,
      x0: x, x1: x + w, relTop: -0.72 * em, relBottom: 0.28 * em, edge: side === 'above' ? A.topLineY : A.bottomLineY,
      pos: posOf(cfg, side), shape: { type: 'text', text: t.text, x, w, em, jump }, marking: t })
  }

  const spanZones = (partId, m1, m2) => {
    const out = []
    for (let m = m1; m <= m2; m++) { const z = zoneAt.get(`${partId}:${m}`); if (z) out.push(z) }
    return out
  }
  const bySystem = (zs) => {
    const segs = []
    for (const z of zs) {
      const last = segs[segs.length - 1]
      if (last && Math.round(last[0].y) === Math.round(z.y)) last.push(z); else segs.push([z])
    }
    return segs
  }

  for (const h of score.hairpins || []) {
    const zs = spanZones(h.partId, h.startMeasure, h.endMeasure); if (!zs.length) continue
    const part = partById.get(h.partId)
    const side = sideFor('hairpin', h, part)
    const segs = bySystem(zs)
    const xs = segs.map((seg, si) => {
      const first = si === 0, last = si === segs.length - 1
      const sp = seg[0].staveLineSpacing
      const x0 = first ? xAtBeat(seg[0], h.startBeat, capacity(part, h.startMeasure)) - 0.6 * sp : (seg[0].beat0X ?? seg[0].x)
      const lz = seg[seg.length - 1]
      const x1 = last ? xAtBeat(lz, h.endBeat, capacity(part, h.endMeasure)) - 0.6 * sp : (lz.endX ?? lz.x + lz.width)
      // A hairpin sits BESIDE a dynamic on the same row, never on top of it: a dynamic at its start
      // pushes the start to the dynamic's right edge, one at its end pulls the end back to the
      // dynamic's left edge, each by autoplaceHairpinDynamicsDistance.
      const gapX = config.hairpinDynamicsDistance.value * sp
      let hx0 = x0, hx1 = x1
      for (const d of entries) {
        if (d.kind !== 'dynamic' || d.partId !== h.partId || d.side !== side || d.line !== lineKeyOf(seg[0])) continue
        if (hx0 >= d.x0 - gapX && hx0 <= d.x1) hx0 = d.x1 + gapX
        if (hx1 >= d.x0 - gapX && hx1 <= d.x1) hx1 = d.x0 - gapX
      }
      return { seg, first, last, x0: hx0, x1: Math.max(hx1, hx0 + 2 * sp) }
    })
    const total = xs.reduce((a, s) => a + (s.x1 - s.x0), 0) || 1
    let run = 0
    xs.forEach((s) => {
      const A = staffAnchors(s.seg[0]), sp = A.staffSpace
      const H = config.hairpin.height * sp, contH = config.hairpin.contHeight * sp
      const f0 = run / total, f1 = (run + (s.x1 - s.x0)) / total
      run += s.x1 - s.x0
      const grow = h.type === 'cresc'
      let h0 = grow ? H * f0 : H * (1 - f0)
      let h1 = grow ? H * f1 : H * (1 - f1)
      if (!s.first) (grow ? (h0 = Math.max(h0, contH)) : (h0 = Math.max(h0, contH)))
      if (!s.last) (grow ? (h1 = Math.max(h1, contH)) : (h1 = Math.max(h1, contH)))
      entries.push({ kind: 'hairpin', id: h.id, partId: h.partId, line: lineKeyOf(s.seg[0]), z: s.seg[0], A, sp, side, stage: 0, cfg: config.hairpin,
        x0: s.x0, x1: s.x1, relTop: -Math.max(h0, h1) / 2, relBottom: Math.max(h0, h1) / 2, edge: side === 'above' ? A.topLineY : A.bottomLineY,
        pos: posOf(config.hairpin, side), shape: { type: 'hairpin', x0: s.x0, x1: s.x1, h0, h1, lineWidth: config.hairpin.lineWidth * sp, type2: h.type }, marking: h })
    })
  }

  for (const o of score.octaveLines || []) {
    const zs = spanZones(o.partId, o.startMeasure, o.endMeasure); if (!zs.length) continue
    const part = partById.get(o.partId)
    const side = sideFor('ottava', o, part)
    const segs = bySystem(zs)
    segs.forEach((seg, si) => {
      const first = si === 0, last = si === segs.length - 1
      const A = staffAnchors(seg[0]), sp = A.staffSpace
      const x0 = seg[0].noteAreaStart ?? seg[0].beat0X ?? seg[0].x
      const lz = seg[seg.length - 1]
      const x1 = lz.endX ?? lz.x + lz.width
      const label = config.ottava.numbersOnly.value ? String(o.type).replace(/[a-z]+$/i, '') : String(o.type)
      const em = 2.02 * sp
      const lw = first ? measureText(label, em, { style: 'italic' }) + 0.4 * sp : 0
      const hook = last ? config.ottava.hook * sp : 0
      // box: the line with its label (±0.8 sp); on the last piece the hook also reaches back
      // toward the staff by `hook` sp (it replaces, not adds to, the half-height on that side)
      const up = side === 'above'
      const toward = Math.max(0.8 * sp, hook)          // extent on the staff side
      entries.push({ kind: 'ottava', id: o.id, partId: o.partId, line: lineKeyOf(seg[0]), z: seg[0], A, sp, side, stage: 2, cfg: config.ottava,
        x0, x1, relTop: up ? -0.8 * sp : -toward, relBottom: up ? toward : 0.8 * sp,
        edge: up ? A.topLineY : A.bottomLineY, pos: posOf(config.ottava, side),
        shape: { type: 'ottava', x0, x1, label: first ? label : '', labelW: lw, hook, hookDir: up ? 1 : -1, em, lineWidth: config.ottava.lineWidth * sp, dashed: true, first, last }, marking: o })
    })
  }

  // 2. obstacles per staff line and side
  const staticObstacles = (e) => {
    const obs = []
    const lineZones = zones.filter((z) => lineKeyOf(z) === e.line)
    if (!lineZones.length) return obs
    const x0 = Math.min(...lineZones.map((z) => z.x)), x1 = Math.max(...lineZones.map((z) => z.x + z.width))
    obs.push({ id: 'staff', box: { x0, x1, y0: e.A.topLineY, y1: e.A.bottomLineY } })
    for (const z of lineZones) {
      for (const n of z.noteBoxes || []) {
        if (e.side === 'above' ? n.y0 < e.A.topLineY : n.y1 > e.A.bottomLineY) obs.push({ id: 'note', box: n })
      }
      if (e.side === 'below' && z.lyricBottom != null && z.lyricTop != null) {
        obs.push({ id: 'lyrics', box: { x0: z.x, x1: z.x + z.width, y0: z.lyricTop, y1: z.lyricBottom } })
      }
    }
    return obs
  }

  const baseBox = (e) => {
    const y = e.edge + e.pos * e.sp
    return { y, box: { x0: e.x0, x1: e.x1, y0: y + e.relTop, y1: y + e.relBottom } }
  }

  // Move `e` away from the staff just far enough to clear everything it overlaps.
  const resolve = (e, others) => {
    const { y, box } = baseBox(e)
    const above = e.side === 'above'
    let dy = e.dy || 0
    const gap = e.cfg.minDist * e.sp
    const pad = 0.15 * e.sp
    for (let guard = 0; guard < 40; guard++) {
      const cur = shifted(box, dy)
      let moved = false
      for (const o of others) {
        const dist = o.kindGap != null ? o.kindGap * e.sp : gap
        if (overlapsX(cur, o.box, pad) && overlapsY(cur, o.box, dist)) {
          dy = above ? o.box.y0 - dist - box.y1 : o.box.y1 + dist - box.y0
          moved = true
          break
        }
      }
      if (!moved) break
    }
    e.baseline = y
    e.dy = dy
    e.box = shifted(box, dy)
  }

  // 3. place, stage by stage (closest to the staff first), per staff line and side
  const groups = new Map()
  for (const e of entries) {
    const k = `${e.line}|${e.side}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(e)
  }
  for (const list of groups.values()) {
    const placed = []
    for (const stage of [0, 1, 2]) {
      const stageEntries = list.filter((e) => e.stage === stage).sort((a, b) => a.x0 - b.x0)
      for (const e of stageEntries) {
        const obs = [...staticObstacles(e), ...placed.map((p) => ({ id: p.id, box: p.box, kindGap: hairpinDynGap(e, p, config) }))]
        resolve(e, obs)
        placed.push(e)
      }
      if (stage === 0) alignLevel(stageEntries, config, (e) => resolve(e, [...staticObstacles(e)]))
    }
  }

  // 4. the user's own offset, applied last (in sp, so it survives zoom and re-layout)
  const items = new Map()
  for (const e of entries) {
    const off = e.marking.offset || { x: 0, y: 0 }
    const ox = (off.x || 0) * e.sp, oy = (off.y || 0) * e.sp
    e.manual = Boolean(off.x || off.y)
    e.final = { dx: ox, dy: e.dy + oy }
    e.finalBox = { x0: e.box.x0 + ox, x1: e.box.x1 + ox, y0: e.box.y0 + oy, y1: e.box.y1 + oy }
    let it = items.get(e.id)
    if (!it) { it = { id: e.id, kind: e.kind, partId: e.partId, side: e.side, manual: e.manual, offsetSp: { x: off.x || 0, y: off.y || 0 }, pieces: [] }; items.set(e.id, it) }
    it.pieces.push({
      shape: e.shape, baseline: e.baseline + e.final.dy, dx: ox, sp: e.sp, box: e.finalBox,
      diag: {
        anchorY: e.baseline + e.final.dy, side: e.side,
        defaultPosSp: e.pos, autoShiftSp: e.dy / e.sp, userOffsetSp: { x: off.x || 0, y: off.y || 0 },
        clearanceToStaffSp: (e.side === 'above' ? e.A.topLineY - e.finalBox.y1 : e.finalBox.y0 - e.A.bottomLineY) / e.sp,
        topLineY: e.A.topLineY, bottomLineY: e.A.bottomLineY, staffSpace: e.sp, staffSpacePx96: spToPx96(1),
      },
    })
  }
  // 5. report what still overlaps (e.g. after a manual drag) so it can be shown, never hidden
  const diagnostics = []
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i], b = entries[j]
    if (a.id === b.id || a.line !== b.line) continue
    if (overlapsX(a.finalBox, b.finalBox, 0) && overlapsY(a.finalBox, b.finalBox, 0)) {
      diagnostics.push({ type: 'collision', a: a.id, b: b.id, line: a.line })
      ;(items.get(a.id).collisions ||= []).push(b.id); (items.get(b.id).collisions ||= []).push(a.id)
    }
  }
  return { items: [...items.values()], byId: items, diagnostics }
}

// a hairpin and the dynamic it is paired with keep autoplaceHairpinDynamicsDistance between them
function hairpinDynGap(e, p, config) {
  const pair = (e.kind === 'hairpin' && p.kind === 'dynamic') || (e.kind === 'dynamic' && p.kind === 'hairpin')
  return pair ? config.hairpinDynamicsDistance.value : null
}

// Dynamics and hairpins that sit next to each other share one level (MuseScore aligns them
// the same way): the cluster goes as far out as its most displaced member needs.
function alignLevel(stageEntries, config, reresolve) {
  const list = stageEntries.filter((e) => !e.marking.offset || (!e.marking.offset.x && !e.marking.offset.y))
  if (list.length < 2) return
  const clusters = []
  for (const e of list) {
    const c = clusters[clusters.length - 1]
    if (c && e.x0 <= c.x1 + config.alignGap.value * e.sp) { c.items.push(e); c.x1 = Math.max(c.x1, e.x1) }
    else clusters.push({ items: [e], x1: e.x1 })
  }
  for (const c of clusters) {
    if (c.items.length < 2) continue
    const above = c.items[0].side === 'above'
    // hairpins sit on their own centre line, dynamics on a baseline: align the SHIFT, not the position
    const shift = above ? Math.min(...c.items.map((e) => e.dy)) : Math.max(...c.items.map((e) => e.dy))
    for (const e of c.items) {
      e.dy = shift
      e.box = shifted({ x0: e.x0, x1: e.x1, y0: e.baseline + e.relTop, y1: e.baseline + e.relBottom }, shift)
      reresolve(e)
      if (above ? e.dy < shift : e.dy > shift) { /* needed even more room: keep the larger shift */ }
    }
  }
}