import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSolfaSoundSpec } from '../utils/solfaPlaybackSpec.js'

test('maps Solfa SATB parts to the same instrument IDs and pan as ScoreApp', () => {
  const score = {
    parts: [
      { id: 's', label: 'S' },
      { id: 'a', label: 'A' },
      { id: 't', label: 'T' },
      { id: 'b', label: 'B' },
    ],
  }
  const spec = buildSolfaSoundSpec(score, {
    totalSecs: 3,
    events: [{ partId: 's', time: 0.5, dur: 0.25, midi: 72, velocity: 0.7 }],
  })

  assert.deepEqual(spec.tracks.map(track => track.instrumentId), [
    'soprano-voice',
    'alto-voice',
    'tenor-voice',
    'bass-voice',
  ])
  assert.deepEqual(spec.tracks.map(track => track.pan), [-0.3, -0.1, 0.1, 0.3])
  assert.deepEqual(spec.tracks[0].events, [{ t: 0.5, d: 0.25, midi: 72, vel: 94 }])
})

test('a Solfa piano part uses the ScoreApp piano instrument', () => {
  const spec = buildSolfaSoundSpec(
    { parts: [{ id: 'piano', label: 'Pno' }] },
    { totalSecs: 0, events: [] },
  )

  assert.deepEqual(spec.tracks.map(track => track.instrumentId), ['piano'])
})
