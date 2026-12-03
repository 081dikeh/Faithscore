// Broken beats in the Solfa app: splitting a beat into slots, filling / skipping slots, rendering marks.
import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
const { retimeEvent, useSolfaStore } = await import('../store/solfaStore.js')
const { beatSuffixes } = await import('../utils/solfaBeat.js')

const rest = (d) => ({ id: Math.random().toString(36), type: 'rest', duration: d })
const note = (d, syllable = 'd') => ({ id: Math.random().toString(36), type: 'note', syllable, octave: 0, duration: d })
const sus = (d) => ({ id: Math.random().toString(36), type: 'sustain', duration: d })
const shape = (evs) => evs.map((e) => `${e.type[0]}${e.duration}`).join(' ')
const text = (evs) => { const m = beatSuffixes(evs); return evs.map((e, i) => (e.type === 'rest' ? '_' : e.type === 'sustain' ? '-' : e.syllable) + m[i]).join('') }

test('Half on an empty beat → two half slots, with the dot between them', () => {
  const evs = retimeEvent([rest(4)], 0, 2)
  assert.equal(shape(evs), 'r2 r2')
  assert.deepEqual(beatSuffixes(evs), ['.', ''])
})
test('Quarter on an empty beat → four quarter slots (, . ,)', () => {
  const evs = retimeEvent([rest(4)], 0, 1)
  assert.equal(shape(evs), 'r1 r1 r1 r1')
  assert.deepEqual(beatSuffixes(evs), [',', '.', ',', ''])
})
test('¾ on an empty beat → ¾ slot + ¼ slot', () => assert.equal(shape(retimeEvent([rest(4)], 0, 3)), 'r3 r1'))
test('Whole on two empty halves joins them back into one empty beat', () =>
  assert.equal(shape(retimeEvent([rest(2), rest(2)], 0, 4)), 'r4'))
test('Quarter on the second half only splits that half', () =>
  assert.equal(shape(retimeEvent([note(2), rest(2)], 1, 1)), 'n2 r1 r1'))

test('a note shrinks → the freed time becomes empty slots of the new size', () => {
  assert.equal(shape(retimeEvent([note(4)], 0, 2)), 'n2 r2')
  assert.equal(shape(retimeEvent([note(4)], 0, 1)), 'n1 r1 r1 r1')
})
test('a note grows over the empty slots after it, never over another note', () => {
  assert.equal(shape(retimeEvent([note(1), rest(3)], 0, 3)), 'n3 r1')
  assert.equal(retimeEvent([note(1), note(1), rest(2)], 0, 2), null)
})
test('later notes are never silently deleted (the old behaviour dropped them)', () => {
  const evs = [note(1, 'd'), note(1, 'r'), note(2, 'm')]
  assert.equal(retimeEvent(evs, 0, 1), null)
  assert.equal(retimeEvent(evs, 1, 3), null)
})
test('triplet beats are left alone', () => {
  const t = [1, 2, 3].map(() => ({ id: 'x' + Math.random(), type: 'rest', duration: 4 / 3, tuplet: true }))
  assert.equal(retimeEvent(t, 0, 2), null)
})

test('|d,d.d,d| — four quarters render with the comma / dot / comma marks', () =>
  assert.equal(text([note(1), note(1), note(1), note(1)]), 'd,d.d,d'))
test('|d,d.d | — quarter, quarter, half', () => assert.equal(text([note(1), note(1), note(2)]), 'd,d.d'))
test('|- . d : …  — sustain for a half, then a half-note', () => assert.equal(text([sus(2), note(2)]), '-.d'))
test('|  . d     — EMPTY first half keeps its dot', () => assert.equal(text([rest(2), note(2)]), '_.d'))
test('|d .       — empty second half keeps its dot', () => assert.equal(text([note(2), rest(2)]), 'd._'))

test('store: entering |d,d.d,d| one quarter at a time', () => {
  const st = useSolfaStore.getState()
  const p = st.score.parts[0]
  const at = (m, b) => useSolfaStore.getState().score.parts[0].measures[m].beats[b].events
  st.changeEventDuration(p.id, 0, 0, 0, 1)                         // Quarter on the empty beat
  assert.equal(shape(at(0, 0)), 'r1 r1 r1 r1')
  for (let k = 0; k < 4; k++) useSolfaStore.getState().placeEvent(p.id, 0, 0, k, ['d', 'd', 'd', 'd'][k], 1)
  assert.equal(text(at(0, 0)), 'd,d.d,d')
})
test('store: leaving the first half empty — slots [2,2], note only in the second', () => {
  const st = useSolfaStore.getState()
  const p = st.score.parts[0]
  const at = () => useSolfaStore.getState().score.parts[0].measures[0].beats[1].events
  st.changeEventDuration(p.id, 0, 1, 0, 2)                         // Half on beat 2
  assert.equal(shape(at()), 'r2 r2')
  useSolfaStore.getState().placeEvent(p.id, 0, 1, 2, 'd', 2)       // straight into the second half
  assert.equal(text(at()), '_.d')
  assert.equal(shape(at()), 'r2 n2')
})
test('store: the duration change is one undo step', () => {
  const st = useSolfaStore.getState()
  const p = st.score.parts[0]
  const before = shape(useSolfaStore.getState().score.parts[0].measures[0].beats[2].events)
  st.changeEventDuration(p.id, 0, 2, 0, 2)
  st.undo()
  assert.equal(shape(useSolfaStore.getState().score.parts[0].measures[0].beats[2].events), before)
})
test('store: marking offsets are stored, undoable, and reset with null', () => {
  const st = useSolfaStore.getState()
  const p = st.score.parts[0]
  st.addMark(p.id, 0, 0, 'mf', 'dynamic')
  const id = useSolfaStore.getState().score.marks.at(-1).id
  st.setMarkingOffset('mark', id, { x: 12, y: -6 })
  assert.deepEqual(useSolfaStore.getState().score.marks.at(-1).offset, { x: 12, y: -6 })
  useSolfaStore.getState().undo()
  assert.equal(useSolfaStore.getState().score.marks.at(-1).offset, undefined)
  useSolfaStore.getState().setMarkingOffset('mark', id, { x: 3, y: 3 })
  useSolfaStore.getState().setMarkingOffset('mark', id, null)
  assert.equal('offset' in useSolfaStore.getState().score.marks.at(-1), false)
  assert.equal(useSolfaStore.getState().selectedMarking, null)
  useSolfaStore.getState().selectMarking('mark', id)
  assert.deepEqual(useSolfaStore.getState().selectedMarking, { kind: 'mark', id })
  useSolfaStore.getState().selectEvent(p.id, 0, 0, 0)
  assert.equal(useSolfaStore.getState().selectedMarking, null)
})
test('store: removing a marking also clears its selection', () => {
  const st = useSolfaStore.getState()
  const p = st.score.parts[0]
  st.addNavigationMarker('fine', 0, 'Fine')
  const id = useSolfaStore.getState().score.navigationMarkers.at(-1).id
  useSolfaStore.getState().selectMarking('nav', id)
  useSolfaStore.getState().removeNavigationMarker(id)
  assert.equal(useSolfaStore.getState().selectedMarking, null)
  st.addMark(p.id, 0, 0, 'p', 'dynamic')
  const mid = useSolfaStore.getState().score.marks.at(-1).id
  useSolfaStore.getState().selectMarking('mark', mid)
  useSolfaStore.getState().removeMark(mid)
  assert.equal(useSolfaStore.getState().selectedMarking, null)
})