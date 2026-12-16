// src/tests/timeSigClefs.test.js
// New scores must be filled to the bar's true length for EVERY time signature (9/8, 12/8 …),
// the Solfa wizard must carry beatType through, and alto/tenor clefs must round-trip.
import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
const { makeEmptyMeasure, measureCapacity, noteDuration } = await import('../store/scoreStore.js')
const { buildEmptySolfaScore } = await import('../store/solfaStore.js')
const { CLEF_TOP_LINE, pitchFromStaffPos } = await import('../utils/notePlacement.js')

const SIGS = [[2,2],[2,4],[3,4],[4,4],[5,4],[6,4],[3,8],[5,8],[6,8],[7,8],[9,8],[12,8],[4,2]]
test('a new bar is filled exactly to its capacity for every time signature', () => {
  for (const [beats, beatType] of SIGS) {
    const m = makeEmptyMeasure({ beats, beatType }, 0)
    const total = m.notes.reduce((s, n) => s + noteDuration(n), 0)
    assert.ok(Math.abs(total - measureCapacity({ beats, beatType })) < 1e-6, `${beats}/${beatType}: ${total}`)
  }
})
test('Solfa new score keeps the chosen beatType on every bar', () => {
  const sc = buildEmptySolfaScore('satb', 'C', 9, 4, 8)
  assert.equal(sc.timeSignature.beatType, 8)
  for (const p of sc.parts) for (const m of p.measures) {
    assert.equal(m.beats.length, 9); assert.equal(m.timeSignature.beatType, 8)
  }
})
test('alto and tenor staff positions', () => {
  // positions count lines AND spaces from the top line: middle line = 4
  assert.deepEqual(pitchFromStaffPos(4, 'alto'), { step: 'C', octave: 4, accidental: null })
  // tenor: C4 on the 4th line from the bottom (2nd from the top) = position 2
  assert.deepEqual(pitchFromStaffPos(2, 'tenor'), { step: 'C', octave: 4, accidental: null })
})