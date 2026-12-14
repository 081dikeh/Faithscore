// src/utils/solfaPlaybackSpec.js
import { getInstrument } from '../audio/instruments.js'
import { voiceIdOf } from '../store/solfaStore.js'

const SOLFA_VOICE_INSTRUMENTS = {
  s: 'soprano-voice',
  a: 'alto-voice',
  t: 'tenor-voice',
  b: 'bass-voice',
  solo: 'voice',
  piano: 'piano',
}

function instrumentForPart(part) {
  if (SOLFA_VOICE_INSTRUMENTS[voiceIdOf(part)]) return SOLFA_VOICE_INSTRUMENTS[voiceIdOf(part)]

  const label = `${part.label || ''} ${part.name || ''}`.toLowerCase()
  if (/\bpiano\b|\bpno\b/.test(label)) return 'piano'
  if (/soprano/.test(label)) return 'soprano-voice'
  if (/\balto\b|contralto/.test(label)) return 'alto-voice'
  if (/tenor/.test(label)) return 'tenor-voice'
  if (/bass/.test(label)) return 'bass-voice'
  return 'voice'
}

function midiVelocity(velocity) {
  const normalized = Math.max(0, Math.min(1, velocity ?? 0.7))
  return Math.max(1, Math.min(127, Math.round(24 + 100 * normalized)))
}

export function buildSolfaSoundSpec(score, schedule) {
  const parts = score.parts || []
  const instrumentIds = new Map(
    parts.map(part => [part.id, instrumentForPart(part)]),
  )
  const eventsByPart = new Map(parts.map(part => [part.id, []]))

  schedule.events.forEach(event => {
    const events = eventsByPart.get(event.partId)
    if (!events) return
    events.push({
      t: event.time,
      d: Math.max(0.05, event.dur),
      midi: Math.round(event.midi),
      vel: midiVelocity(event.velocity),
    })
  })

  const voicePartIndices = parts
    .map((part, index) => getInstrument(instrumentIds.get(part.id)).voice ? index : -1)
    .filter(index => index >= 0)
  const voiceCount = voicePartIndices.length

  const tracks = parts.map((part, index) => {
    const voiceIndex = voicePartIndices.indexOf(index)
    const pan = voiceIndex >= 0 && voiceCount >= 3
      ? Math.round((-0.3 + (0.6 * voiceIndex) / (voiceCount - 1)) * 100) / 100
      : undefined
    return {
      id: part.id,
      instrumentId: instrumentIds.get(part.id),
      events: eventsByPart.get(part.id),
      pan,
    }
  })

  return { tracks, total: schedule.totalSecs }
}