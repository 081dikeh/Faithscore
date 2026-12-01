import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutMarkings, PLACEMENT, spToPx96, spToPt, xAtBeat, dynamicGlyphs, isJumpText } from '../layout/placement.js'

const near = (a, b, eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`)
const measureText = (t, px) => String(t).length * px * 0.5
const SP = 10
// one bar of 4 beats: staff top line y=100, bottom 140
const zone = (over = {}) => ({
  partId: 'p', measureIndex: 0, x: 100, y: 60, width: 300, endX: 390, beat0X: 130,
  staveTopLineY: 100, staveLineSpacing: SP, noteBoxes: [],
  beatAnchors: [{ beat: 0, x: 140 }, { beat: 1, x: 200 }, { beat: 2, x: 260 }, { beat: 3, x: 320 }], ...over,
})
const run = (score, zs = [zone()], o = {}) =>
  layoutMarkings({ zones: zs, score: { parts: [{ id: 'p' }], dynamics: [], hairpins: [], octaveLines: [], staffTexts: [], ...score }, measureText, capacity: () => 4, ...o })
const dyn = (id, value, beat, extra = {}) => ({ id, partId: 'p', measureIndex: 0, beat, value, ...extra })

test('staff-space ↔ pixel/point conversion', () => {
  near(spToPx96(1), 6.6142, 0.001)   // 1.75 mm at 96 dpi
  near(spToPt(1), 4.9606, 0.001)     // 1.75 mm in PDF points
  near(4 * 1.75, 7, 1e-9)            // a five-line staff is 7 mm high
})

test('dynamics on a vocal staff go ABOVE, with their own descender cleared (0.5 sp)', () => {
  const r = run({ dynamics: [dyn('d1', 'mf', 1)] }, [zone()], { isVocal: () => true })
  const p = r.items[0].pieces[0]
  assert.equal(r.items[0].side, 'above')
  // mf: forte descends 0.772 sp below its baseline → baseline = top − 0.5 − 0.772 sp = −1.272 sp
  near((p.baseline - 100) / SP, -1.272)
  near(p.diag.clearanceToStaffSp, 0.5)
})

test('dynamics on a non-vocal staff go BELOW the bottom line (default 2.0 sp, pushed out by the glyph height)', () => {
  const r = run({ dynamics: [dyn('d1', 'p', 1)] }, [zone()], { isVocal: () => false })
  const p = r.items[0].pieces[0]
  assert.equal(r.items[0].side, 'below')
  // p: top 1.052 sp above baseline: default baseline +2.0 sp gives 0.948 sp clearance ≥ 0.5 → stays at +2.0
  near((p.baseline - 140) / SP, 2.0)
})

test('MuseScore 4 source values are the documented defaults', () => {
  assert.equal(PLACEMENT.dynamics.posBelow, 2.0)
  assert.equal(PLACEMENT.dynamics.posAbove, -1.0)
  assert.equal(PLACEMENT.hairpin.height, 1.15)
  assert.equal(PLACEMENT.staffText.posBelow, 2.5)
  assert.equal(PLACEMENT.dynamics.source, 'ms4')
  assert.equal(PLACEMENT.ottava.numbersOnly.source, 'fs')   // FaithScore's own choice is labelled as such
})

test('a marking is pushed away from a note that is in its way, never sideways', () => {
  const tall = { x0: 190, x1: 215, y0: 60, y1: 100 }       // a note+stem reaching 4 sp above the staff
  const r = run({ dynamics: [dyn('d1', 'p', 1)] }, [zone({ noteBoxes: [tall] })], { isVocal: () => true })
  const p = r.items[0].pieces[0]
  assert.ok(p.box.y1 <= tall.y0 - 0.5 * SP + 0.01, 'clears the note by ≥ 0.5 sp')
  near((p.box.x0 + p.box.x1) / 2, 200, 0.5)                 // same beat-1 x: it did not slide along the staff
})

test('below the staff, dynamics clear the lyrics', () => {
  const z = zone({ lyricTop: 150, lyricBottom: 165 })
  const r = run({ dynamics: [dyn('d1', 'f', 1)] }, [z], { isVocal: () => false })
  assert.ok(r.items[0].pieces[0].box.y0 >= 165 + 0.5 * SP - 0.01)
})

test('neighbouring dynamics share one level when one of them has to move', () => {
  const tall = { x0: 190, x1: 205, y0: 60, y1: 100 }       // reaches 4 sp above the staff, under dynamic "a" only
  const r = run({ dynamics: [dyn('a', 'p', 1), dyn('b', 'p', 1.35), dyn('far', 'p', 3)] }, [zone({ noteBoxes: [tall] })], { isVocal: () => true })
  const [a, b, far] = ['a', 'b', 'far'].map((id) => r.byId.get(id).pieces[0].baseline)
  assert.ok(a < 100 - 1.272 * SP - 1, 'a was pushed up by the tall note')
  near(a, b, 0.01)                                          // b is close to a, so it joins a's level
  near(far, 100 - 1.152 * SP, 0.02)                         // the distant one stays at its own default level
})

test('the user\'s drag offset (in sp) is applied last and survives', () => {
  const base = run({ dynamics: [dyn('d1', 'p', 1)] }, [zone()], { isVocal: () => true }).items[0].pieces[0]
  const moved = run({ dynamics: [dyn('d1', 'p', 1, { offset: { x: 1.5, y: -2 } })] }, [zone()], { isVocal: () => true })
  const p = moved.items[0].pieces[0]
  assert.equal(moved.items[0].manual, true)
  near(p.baseline - base.baseline, -2 * SP)
  near(p.dx, 1.5 * SP)
  // a different staff size means a different pixel offset for the same sp
  const big = run({ dynamics: [dyn('d1', 'p', 1, { offset: { x: 0, y: -2 } })] }, [zone({ staveLineSpacing: 20, staveTopLineY: 100 })], { isVocal: () => true })
  near(big.items[0].pieces[0].dx, 0)
  near(big.items[0].pieces[0].baseline - run({ dynamics: [dyn('d1', 'p', 1)] }, [zone({ staveLineSpacing: 20 })], { isVocal: () => true }).items[0].pieces[0].baseline, -40, 0.01)
})

test('a placement override flips a marking to the other side of the staff', () => {
  const r = run({ dynamics: [dyn('d1', 'p', 1, { placement: 'below' })] }, [zone()], { isVocal: () => true })
  assert.equal(r.items[0].side, 'below')
  assert.ok(r.items[0].pieces[0].baseline > 140)
})

test('dynamic letters use real Leland glyph metrics', () => {
  const g = dynamicGlyphs('mf')
  near(g.advance, 1.496 + 1.336, 1e-6)
  near(g.top, 1.684, 1e-6); near(g.bottom, -0.772, 1e-6)
  assert.equal(dynamicGlyphs('dolce'), null)               // words are plain text
  assert.equal(isJumpText('D.C. al Coda'), true)
  assert.equal(isJumpText('legato'), false)
})

test('xAtBeat follows the real note positions, not a straight line', () => {
  const z = zone({ beatAnchors: [{ beat: 0, x: 140 }, { beat: 1, x: 150 }, { beat: 2, x: 330 }] })
  assert.equal(xAtBeat(z, 1, 4), 150)                       // a straight line would say 130+…
  near(xAtBeat(z, 1.5, 4), 240)
  near(xAtBeat(z, 4, 4), 390)                               // runs on to the barline
})

test('a hairpin that wraps onto a second system becomes one piece per system', () => {
  const z1 = zone({ measureIndex: 0, y: 60 })
  const z2 = zone({ measureIndex: 1, y: 260, staveTopLineY: 300 })
  const r = run({ hairpins: [{ id: 'h', partId: 'p', startMeasure: 0, startBeat: 1, endMeasure: 1, endBeat: 3, type: 'cresc' }] }, [z1, z2], { isVocal: () => true })
  const pieces = r.items[0].pieces
  assert.equal(pieces.length, 2)
  assert.equal(pieces[0].shape.h0, 0)                       // a crescendo starts closed
  assert.ok(pieces[0].shape.h1 >= PLACEMENT.hairpin.contHeight * SP - 1e-6)   // wraps with the continuation height
  assert.ok(pieces[1].shape.h0 >= PLACEMENT.hairpin.contHeight * SP - 1e-6)
  near(pieces[1].shape.h1, PLACEMENT.hairpin.height * SP, 0.01)
  near((pieces[0].baseline - 100) / SP, -1.75, 0.01)        // MuseScore's hairpin position above the staff
})

test('staff text is left-aligned on its note and sits clear of the staff', () => {
  const r = run({ staffTexts: [{ id: 't', partId: 'p', measureIndex: 0, beat: 2, text: 'legato' }] }, [zone()], { isVocal: () => true })
  const t = r.byId.get('t').pieces[0]
  assert.equal(t.shape.x, 260 - PLACEMENT.noteheadHalfWidth.value * SP)
  assert.ok(t.diag.clearanceToStaffSp >= 0.5 - 1e-6)
})

test('octave lines: 8va above at −2.0 sp, 8vb below at +2.0 sp (MuseScore 4 defaults)', () => {
  const r = run({ octaveLines: [{ id: 'o1', partId: 'p', startMeasure: 0, endMeasure: 0, type: '8va' }, { id: 'o2', partId: 'p', startMeasure: 0, endMeasure: 0, type: '8vb' }] }, [zone()], { isVocal: () => true })
  const up = r.byId.get('o1').pieces[0], down = r.byId.get('o2').pieces[0]
  assert.equal(up.diag.side, 'above'); assert.equal(down.diag.side, 'below')
  near((up.baseline - 100) / SP, -2.0, 0.01)
  near((down.baseline - 140) / SP, 2.0, 0.01)
})

test('an octave line stacks ABOVE staff text it would cross, instead of running through it', () => {
  const r = run({ staffTexts: [{ id: 't', partId: 'p', measureIndex: 0, beat: 2, text: 'legato' }],
    octaveLines: [{ id: 'o', partId: 'p', startMeasure: 0, endMeasure: 0, type: '8va' }] }, [zone()], { isVocal: () => true })
  assert.ok(r.byId.get('o').pieces[0].box.y1 <= r.byId.get('t').pieces[0].box.y0 + 0.01)
  assert.equal(r.diagnostics.length, 0)
})

test('stacked markings do not overlap: staff text clears a dynamic at the same spot', () => {
  const r = run({ dynamics: [dyn('d', 'f', 2)], staffTexts: [{ id: 't', partId: 'p', measureIndex: 0, beat: 2, text: 'legato' }] }, [zone()], { isVocal: () => true })
  assert.equal(r.diagnostics.filter((d) => d.type === 'collision').length, 0)
  assert.ok(r.byId.get('t').pieces[0].box.y1 <= r.byId.get('d').pieces[0].box.y0 + 0.01)
})

test('a manual drag onto another marking is reported as a collision, not hidden', () => {
  const r = run({ dynamics: [dyn('a', 'p', 1), dyn('b', 'p', 3, { offset: { x: -12, y: 0 } })] }, [zone()], { isVocal: () => true })
  assert.ok(r.diagnostics.some((d) => d.type === 'collision'))
})

test('mp < f > pp: hairpins sit BESIDE their dynamics on one row — no collision, no cascade upward', () => {
  const r = run({
    dynamics: [dyn('a', 'mp', 0), dyn('b', 'f', 2), dyn('c', 'pp', 3)],
    hairpins: [
      { id: 'h1', partId: 'p', startMeasure: 0, startBeat: 0, endMeasure: 0, endBeat: 2, type: 'cresc' },
      { id: 'h2', partId: 'p', startMeasure: 0, startBeat: 2, endMeasure: 0, endBeat: 3, type: 'decresc' },
    ],
  }, [zone()], { isVocal: () => true })
  assert.equal(r.diagnostics.length, 0)
  const shifts = r.items.map((i) => i.pieces[0].diag.autoShiftSp)
  assert.ok(shifts.every((v) => Math.abs(v - shifts[0]) < 1e-6), 'one shared level')
  assert.ok(Math.abs(shifts[0]) < 1.5, 'did not run away from the staff: ' + shifts[0])
  const dynA = r.byId.get('a').pieces[0].box, dynB = r.byId.get('b').pieces[0].box
  const h1 = r.byId.get('h1').pieces[0].box
  assert.ok(h1.x0 >= dynA.x1 + 0.45 * SP - 0.01, 'starts after mp (0.5 sp)')
  assert.ok(h1.x1 <= dynB.x0 - 0.45 * SP + 0.01, 'ends before f (0.5 sp)')
})