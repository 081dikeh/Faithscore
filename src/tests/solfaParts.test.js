// src/tests/solfaParts.test.js
// Solfa parts: add (incl. numbered lines like Tenor 1 / Tenor 2), remove, reorder.
import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
const S = await import('../store/solfaStore.js')
const { addPartToScore, removePartFromScore, movePartInScore, voiceIdOf, arrangementLabel, partHasContent, solfaToMidiForVoice, buildEmptySolfaScore, useSolfaStore } = S
const { convertSolfaScoreToStaff } = await import('../utils/solfaToStaff.js')
const { buildSolfaSoundSpec } = await import('../utils/solfaPlaybackSpec.js')

const ids = (sc) => sc.parts.map((p) => p.id).join(' ')
const labels = (sc) => sc.parts.map((p) => p.label).join(' ')
const names = (sc) => sc.parts.map((p) => p.name).join(', ')

test('a second Tenor makes Tenor 1 / Tenor 2 (T1, T2); the first keeps its id', () => {
  const sc = addPartToScore(buildEmptySolfaScore('satb', 'C', 4, 4), 't')
  assert.equal(labels(sc), 'S A T1 T2 B')
  assert.equal(names(sc), 'Soprano, Alto, Tenor 1, Tenor 2, Bass')
  assert.equal(ids(sc), 's a t t2 b')           // ids stay stable: nothing that points at "t" breaks
  assert.equal(voiceIdOf(sc.parts[3]), 't')     // both are tenors for pitch / instrument / clef
})
test('a third Soprano → S1 S2 S3, placed beside the other sopranos', () => {
  let sc = buildEmptySolfaScore('satb', 'C', 4, 4)
  sc = addPartToScore(addPartToScore(sc, 's'), 's')
  assert.equal(labels(sc), 'S1 S2 S3 A T B')
  assert.equal(new Set(sc.parts.map((p) => p.id)).size, 6)
})
test('a part of a new voice goes where a choir expects it', () => {
  assert.equal(labels(addPartToScore(buildEmptySolfaScore('tb', 'C', 4, 2), 's')), 'S T B')
  assert.equal(labels(addPartToScore(buildEmptySolfaScore('sa', 'C', 4, 2), 'piano')), 'S A Pno')
  assert.equal(labels(addPartToScore(buildEmptySolfaScore('sa', 'C', 4, 2), 'b')), 'S A B')
})
test('the new part has the same bars as the others, instruction bars included', () => {
  const sc0 = buildEmptySolfaScore('sa', 'C', 4, 3)
  sc0.parts.forEach((p) => { p.measures[1] = { id: 'tb' + p.id, kind: 'text', text: 'Chorus', wide: false, timeSignature: { beats: 4, beatType: 4 }, beats: [] } })
  sc0.parts.forEach((p) => { p.measures[2] = { ...p.measures[2], timeSignature: { beats: 3, beatType: 4 }, beats: p.measures[2].beats.slice(0, 3) } })
  const sc = addPartToScore(sc0, 't')
  const t = sc.parts.find((p) => p.id === 't')
  assert.equal(t.measures.length, 3)
  assert.equal(t.measures[1].kind, 'text'); assert.equal(t.measures[1].text, 'Chorus')
  assert.notEqual(t.measures[1].id, sc0.parts[0].measures[1].id)
  assert.deepEqual(t.measures[2].timeSignature, { beats: 3, beatType: 4 }); assert.equal(t.measures[2].beats.length, 3)
  assert.equal(partHasContent(t), false)
})
test('removing a part drops what pointed at it and renumbers; the last part cannot go', () => {
  let sc = addPartToScore(buildEmptySolfaScore('satb', 'C', 4, 2), 't')
  sc = { ...sc, slurs: [{ id: 1, partId: 't2' }, { id: 2, partId: 's' }], marks: [{ id: 1, partId: 't2' }], ties: [{ partId: 't2' }],
    navigationMarkers: [{ id: 1, partId: 't2' }, { id: 2 }], verses: [{ voices: ['t2', 's'] }, { voices: 'auto' }] }
  const out = removePartFromScore(sc, 't2')
  assert.equal(labels(out), 'S A T B'); assert.equal(names(out), 'Soprano, Alto, Tenor, Bass')   // Tenor 1 is just Tenor again
  assert.deepEqual([out.slurs.length, out.marks.length, out.ties.length, out.navigationMarkers.length], [1, 0, 0, 1])
  assert.deepEqual(out.verses[0].voices, ['s']); assert.equal(out.verses[1].voices, 'auto')
  const solo = buildEmptySolfaScore('solo', 'C', 4, 2)
  assert.equal(removePartFromScore(solo, 'solo'), solo)
})
test('move up / down; the ends stay put', () => {
  const sc = buildEmptySolfaScore('satb', 'C', 4, 2)
  assert.equal(ids(movePartInScore(sc, 'a', -1)), 'a s t b')
  assert.equal(ids(movePartInScore(sc, 's', 1)), 'a s t b')
  assert.equal(movePartInScore(sc, 's', -1), sc)
  assert.equal(movePartInScore(sc, 'b', 1), sc)
})
test('a second Bass still plays and converts as a bass (octave offset, bass clef)', () => {
  const sc = addPartToScore(buildEmptySolfaScore('satb', 'C', 4, 2), 'b')
  const bass2 = sc.parts.find((p) => p.id === 'b2')
  assert.equal(solfaToMidiForVoice('d', 0, 'C', voiceIdOf(bass2)), solfaToMidiForVoice('d', 0, 'C', 'b'))
  assert.notEqual(solfaToMidiForVoice('d', 0, 'C', 'b'), solfaToMidiForVoice('d', 0, 'C', 's'))
  const staff = convertSolfaScoreToStaff(sc)
  const staffScore = staff.score || staff
  const byName = Object.fromEntries(staffScore.parts.map((p) => [p.name, p]))
  assert.equal(byName['Bass 2'].clef, 'bass'); assert.equal(byName['Bass 1'].clef, 'bass')
  assert.equal(byName['Soprano'].clef, 'treble')
})
test('playback instruments follow the voice family (Soprano 2 sings soprano, Piano plays piano)', () => {
  let sc = addPartToScore(addPartToScore(buildEmptySolfaScore('sa', 'C', 4, 2), 's'), 'piano')
  const spec = buildSolfaSoundSpec(sc, { events: [], segments: [], totalSecs: 0 })
  const inst = Object.fromEntries(spec.tracks.map((t) => [t.id ?? t.partId, t.instrumentId ?? t.instrument]))
  assert.equal(inst.s2, 'soprano-voice'); assert.equal(inst.piano, 'piano')
})
test('arrangement label: preset name while untouched, the part labels once edited', () => {
  const sc = buildEmptySolfaScore('satb', 'C', 4, 2)
  assert.equal(arrangementLabel(sc), 'SATB')
  assert.equal(arrangementLabel(addPartToScore(sc, 't')), 'S · A · T1 · T2 · B')
})
test('store actions: add selects the new part, remove re-selects a neighbour, all undoable', () => {
  useSolfaStore.setState({ score: buildEmptySolfaScore('satb', 'C', 4, 2) })
  const st = () => useSolfaStore.getState()
  st().addPart('t')
  assert.equal(labels(st().score), 'S A T1 T2 B'); assert.equal(st().selectedPartId, 't2')
  st().movePart('t2', -1); assert.equal(ids(st().score), 's a t2 t b')
  st().removePart('t2'); assert.equal(labels(st().score), 'S A T B'); assert.equal(st().selectedPartId, 't')
  st().undo(); assert.equal(ids(st().score), 's a t2 t b')
  st().undo(); assert.equal(ids(st().score), 's a t t2 b')
  st().undo(); assert.equal(ids(st().score), 's a t b')
})