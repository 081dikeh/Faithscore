// src/hooks/usePlayback.js
// FaithScore — Full playback system with seek, tempo control, loop, metronome
// Web Audio / Tone.js based. Sampler (real piano) with FM synth fallback.

import { useEffect, useRef, useCallback } from 'react'
import * as Tone from 'tone'
import { useScoreStore, noteDuration, measureCapacity } from '../store/scoreStore'
import { soundEngine } from '../audio/soundEngine'
import { getInstrument } from '../audio/instruments'
import { buildPlaySegments, expandRepeats, effectiveRepeats, markersFromStaffTexts } from '../utils/segnoNavigation'

// ── SAMPLER CONFIG ────────────────────────────────────────────────────────────
const SAMPLE_BASE_URL = 'https://tonejs.github.io/audio/salamander/'
const SAMPLE_MAP = {
  'A0' : 'A0.mp3',
  'C1' : 'C1.mp3',  'D#1': 'Ds1.mp3', 'F#1': 'Fs1.mp3', 'A1' : 'A1.mp3',
  'C2' : 'C2.mp3',  'D#2': 'Ds2.mp3', 'F#2': 'Fs2.mp3', 'A2' : 'A2.mp3',
  'C3' : 'C3.mp3',  'D#3': 'Ds3.mp3', 'F#3': 'Fs3.mp3', 'A3' : 'A3.mp3',
  'C4' : 'C4.mp3',  'D#4': 'Ds4.mp3', 'F#4': 'Fs4.mp3', 'A4' : 'A4.mp3',
  'C5' : 'C5.mp3',  'D#5': 'Ds5.mp3', 'F#5': 'Fs5.mp3', 'A5' : 'A5.mp3',
  'C6' : 'C6.mp3',  'D#6': 'Ds6.mp3', 'F#6': 'Fs6.mp3', 'A6' : 'A6.mp3',
  'C7' : 'C7.mp3',  'D#7': 'Ds7.mp3', 'F#7': 'Fs7.mp3', 'A7' : 'A7.mp3',
  'C8' : 'C8.mp3',
}

// ── FM SYNTH FALLBACK PARAMS ──────────────────────────────────────────────────
const FM_PARAMS = {
  harmonicity: 3.5, modulationIndex: 8,
  oscillator: { type: 'sine' },
  envelope: { attack: 0.001, decay: 0.4, sustain: 0.08, release: 1.0 },
  modulation: { type: 'square' },
  modulationEnvelope: { attack: 0.002, decay: 0.2, sustain: 0.1, release: 0.5 },
}
const EQ_PARAMS     = { high: 3, mid: 0, low: 6, highFrequency: 3200, lowFrequency: 250 }
const REVERB_PARAMS = { decay: 1.5, wet: 0.22 }
const MASTER_VOLUME = -4

// ── Dynamics → velocity, articulations → gate length / velocity boost ─────────
const DYNAMIC_VELOCITY = {
  ppp: 0.15, pp: 0.25, p: 0.35, mp: 0.5, mf: 0.65,
  f: 0.8, ff: 0.92, fff: 1.0, sfz: 0.95, fp: 0.85,
}
const DEFAULT_VELOCITY = 0.7 // used before any dynamic marking has appeared
// How much of the note's written duration actually sounds (the rest is silence,
// simulating detached/legato articulation) — 1.0 = full value, no gap.
const ARTICULATION_GATE = {
  staccato: 0.5, staccatissimo: 0.35, tenuto: 0.98, portato: 0.75, marcato: 0.85,
}
const ARTICULATION_VELOCITY_MULT = { accent: 1.22, marcato: 1.3 }
const FERMATA_HOLD_MULT = 1.8 // fermata notes ring longer without shifting subsequent timing

// ── Pitch helpers ─────────────────────────────────────────────────────────────
function pitchToTone(pitch) {
  if (!pitch) return null
  const acc = pitch.accidental === '#'  ? '#'
            : pitch.accidental === 'b'  ? 'b'
            : pitch.accidental === '##' ? '##'
            : pitch.accidental === 'bb' ? 'bb' : ''
  return `${pitch.step}${acc}${pitch.octave}`
}

// ── Sound engine (real instrument sounds, one per part) ───────────────────────
const NOTE_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
function toneNameToMidi(name) {
  const m = /^([A-G])(#{1,2}|b{1,2})?(-?\d+)$/.exec(String(name))
  if (!m) return null
  const acc = m[2] ? (m[2][0] === '#' ? m[2].length : -m[2].length) : 0
  return (parseInt(m[3], 10) + 1) * 12 + NOTE_SEMITONE[m[1]] + acc
}
// 0..1 dynamics → MIDI velocity (pp ≈ 45, mf ≈ 90, ff ≈ 116) — SoundFonts switch to
// brighter/louder sample layers as velocity rises, which is what makes dynamics audible.
const toMidiVelocity = (v) => Math.max(1, Math.min(127, Math.round(24 + 100 * v)))

// score + schedule → what the sound engine renders: events per part, per-part instrument
function buildEngineSpec(score, schedule) {
  const byPart = new Map(score.parts.map(p => [p.id, []]))
  for (const ev of schedule.events) {
    const list = byPart.get(ev.partId)
    if (!list) continue
    const vel = toMidiVelocity(ev.velocity)
    for (const name of ev.notes) {
      const midi = toneNameToMidi(name)
      if (midi != null) list.push({ t: ev.time, d: Math.max(0.05, ev.dur), midi, vel })
    }
  }
  // voices in a multi-part score are spread gently across the stereo field (S left … B right)
  const voiceIdx = score.parts.map((p, i) => getInstrument(p.instrument).voice ? i : -1).filter(i => i >= 0)
  const tracks = score.parts.map((p, i) => {
    const vi = voiceIdx.indexOf(i)
    const pan = vi >= 0 && voiceIdx.length >= 3 ? -0.3 + (0.6 * vi) / (voiceIdx.length - 1) : undefined
    return { id: p.id, instrumentId: p.instrument, events: byPart.get(p.id), pan }
  })
  return { tracks, total: schedule.totalSecs }
}

// ── Build full event schedule from score ──────────────────────────────────────
// Returns { events, totalSecs, tempo, beatMap }
// beatMap: array of { measureIndex, beatStart (seconds), totalBeats } for seek
function buildSchedule(score, tempo) {
  const bpm        = tempo || score.tempo || 120
  const secPerBeat = 60 / bpm
  const events     = []
  const beatMap    = []   // one entry per PLAYED measure: { measureIndex, startSec, beats }
  const segments   = []   // one per played measure: { playStartSec, scoreStartBeat, beats }
  let   globalSec  = 0

  const numMeasures = Math.max(...score.parts.map(p => p.measures.length), 0)

  // Precompute each measure's global beat-start (time-signature-only pass) so
  // dynamics/hairpins — which can span measures — can be interpolated correctly
  // even for compound meters (6/8, 9/8, 12/8...).
  const measureBeatStart = []
  let cumBeat = 0
  for (let i = 0; i < numMeasures; i++) {
    measureBeatStart.push(cumBeat)
    cumBeat += measureCapacity(score.parts[0]?.measures[i]?.timeSignature)
  }
  const globalBeatOf = (measureIndex, beat) => (measureBeatStart[measureIndex] ?? 0) + beat

  // Per-part dynamics markings and hairpins, converted to global beat positions.
  const dynamicsByPart = {}
  ;(score.dynamics || []).forEach(d => {
    const level = DYNAMIC_VELOCITY[d.value]
    if (level === undefined) return
    ;(dynamicsByPart[d.partId] ??= []).push({ gb: globalBeatOf(d.measureIndex, d.beat), level })
  })
  Object.values(dynamicsByPart).forEach(arr => arr.sort((a, b) => a.gb - b.gb))

  const hairpinsByPart = {}
  ;(score.hairpins || []).forEach(h => {
    const startGb = globalBeatOf(h.startMeasure, h.startBeat)
    const endGb   = globalBeatOf(h.endMeasure, h.endBeat)
    if (endGb <= startGb) return
    ;(hairpinsByPart[h.partId] ??= []).push({ startGb, endGb, type: h.type })
  })

  // Velocity at a given global beat for a part: most recent dynamic marking,
  // with any active crescendo/decrescendo hairpin interpolated on top.
  function velocityAt(partId, gb) {
    const list = dynamicsByPart[partId] || []
    let level = DEFAULT_VELOCITY
    for (const d of list) {
      if (d.gb <= gb + 1e-6) level = d.level
      else break
    }
    const hp = (hairpinsByPart[partId] || [])
      .find(h => gb >= h.startGb - 1e-6 && gb <= h.endGb + 1e-6)
    if (hp) {
      const shift = hp.type === 'cresc' ? 0.28 : -0.28
      const endLevel = Math.max(0.12, Math.min(1, level + shift))
      const progress = (gb - hp.startGb) / (hp.endGb - hp.startGb)
      level = level + (endLevel - level) * progress
    }
    return Math.max(0.08, Math.min(1, level))
  }

  // Gate/velocity for a note's articulation marks at a given global beat —
  // shared by both a fresh attack and the (rarer) chord-companion attack
  // that can still ride alongside a tied-continuation primary note below.
  function gateAndVelocity(note, gb, partId) {
    const marks = note.articulations || (note.articulation ? [note.articulation] : [])
    let gate = 1.0
    for (const m of marks) if (ARTICULATION_GATE[m] !== undefined) gate = Math.min(gate, ARTICULATION_GATE[m])
    let holdMult = 1
    if (marks.includes('fermata')) holdMult = FERMATA_HOLD_MULT
    let velocity = velocityAt(partId, gb)
    for (const m of marks) if (ARTICULATION_VELOCITY_MULT[m]) velocity *= ARTICULATION_VELOCITY_MULT[m]
    velocity = Math.max(0.05, Math.min(1, velocity))
    return { gate, holdMult, velocity }
  }

  const samePitch = (a, b) =>
    a && b &&
    a.step === b.step &&
    a.octave === b.octave &&
    (a.accidental ?? null) === (b.accidental ?? null)

  // Per-part "open tie" — the previously-scheduled event a tieStart note
  // began, kept live across notes (and measures) so a tied note can extend
  // it instead of triggering a redundant second attack. A tie means "one
  // continuous sound", not "two notes" — until this fix every tied note
  // was scheduled as its own independent triggerAttackRelease, so tied
  // pairs re-attacked audibly instead of sustaining through.
  let openTieByPart = {}

  // Dal Segno navigation: the order measures are actually played in. For a
  // score with no Segno/D.S. markers this is just 0..numMeasures-1, so
  // behaviour is unchanged.
  // End beat of the note that starts at `beat` in a part's bar (for markers placed on a note)
  function staffNoteEndAt(partId, measureIndex, beat) {
    const part = score.parts.find(p => p.id === partId) || score.parts[0]
    let cursor = 0
    for (const n of (part?.measures[measureIndex]?.notes || []).filter(n => !n.chordWith)) {
      const d = noteDuration(n)
      if (Math.abs(cursor - beat) < 1e-6) return cursor + d
      cursor += d
    }
    return null
  }

  const playOrder = expandRepeats(
    buildPlaySegments(markersFromStaffTexts(score.staffTexts, staffNoteEndAt), numMeasures),
    effectiveRepeats(score),
    score.voltas,
  )

  for (let k = 0; k < playOrder.length; k++) {
    // Each entry is a bar plus the slice of it to play: from a Segno/Coda note,
    // and/or up to (and including) the note a D.S./D.C./Fine/To Coda sits on.
    const entry = playOrder[k]
    const mIdx = entry.m
    const prevEntry = playOrder[k - 1]
    const fromBeat = entry.from || 0
    // A jump (D.S., To Coda) breaks continuity — a note sustaining out of
    // the previous measure must not carry into the measure we jump to.
    const continuous = prevEntry && prevEntry.m + 1 === mIdx && prevEntry.lastEnd === Infinity && fromBeat === 0
    if (k > 0 && !continuous) openTieByPart = {}

    const refM     = score.parts[0]?.measures[mIdx]
    const maxBeats = measureCapacity(refM?.timeSignature)
    const endBeat  = Math.min(maxBeats, entry.lastEnd)   // where the played slice of the bar ends

    beatMap.push({ measureIndex: mIdx, startSec: globalSec, beats: endBeat - fromBeat })
    segments.push({ playStartSec: globalSec, scoreStartBeat: (measureBeatStart[mIdx] ?? 0) + fromBeat, beats: endBeat - fromBeat })

    for (const part of score.parts) {
      const measure = part.measures[mIdx]
      if (!measure) continue
      const chordMap = {}
      measure.notes.filter(n => n.chordWith).forEach(n => {
        if (!chordMap[n.chordWith]) chordMap[n.chordWith] = []
        chordMap[n.chordWith].push(n)
      })
      let beatCursor = 0
      for (const note of measure.notes.filter(n => !n.chordWith)) {
        const durBeats = noteDuration(note)
        // outside the slice being played (before the Segno note / after the D.S. note)
        if (beatCursor < fromBeat - 1e-6 || beatCursor > entry.lastStart + 1e-6) {
          beatCursor += durBeats
          continue
        }
        const companions = chordMap[note.id] || []
        const openTie = openTieByPart[part.id]

        const isTieContinuation =
          !note.isRest && note.pitch && openTie && samePitch(note.pitch, openTie.pitch)

        if (isTieContinuation) {
          // This note is the destination of a tie from the previous note —
          // not a new attack. Extend the held event's duration to cover it
          // instead of scheduling a second triggerAttackRelease.
          openTie.event.dur += durBeats * secPerBeat
          // Chain continues only if this note ALSO starts another tie
          // onward (a tie spanning 3+ notes); otherwise this link resolves
          // the chain.
          openTieByPart[part.id] = note.tieStart
            ? { event: openTie.event, pitch: note.pitch }
            : null

          // Any chord companions stacked on this note are separate pitches
          // that were never part of the tie — they still get their own
          // fresh attack.
          const companionTones = companions.map(c => pitchToTone(c.pitch)).filter(Boolean)
          if (companionTones.length > 0) {
            const gb = globalBeatOf(mIdx, beatCursor)
            const { gate, holdMult, velocity } = gateAndVelocity(note, gb, part.id)
            const fullDurSec = durBeats * secPerBeat * holdMult
            events.push({
              time:         globalSec + (beatCursor - fromBeat) * secPerBeat,
              dur:          Math.max(0.06, fullDurSec * gate * (holdMult > 1 ? 1 : 0.88)),
              notes:        companionTones,
              velocity,
              partId:       part.id,
              beatPosition: (measureBeatStart[mIdx] ?? 0) + beatCursor,
              measureIndex: mIdx,
            })
          }

          beatCursor += durBeats
          continue
        }

        if (!note.isRest && note.pitch) {
          const toneNotes = [pitchToTone(note.pitch)].filter(Boolean)
          companions.forEach(c => { const t = pitchToTone(c.pitch); if (t) toneNotes.push(t) })
          if (toneNotes.length > 0) {
            const gb = globalBeatOf(mIdx, beatCursor)
            const { gate, holdMult, velocity } = gateAndVelocity(note, gb, part.id)

            const fullDurSec = durBeats * secPerBeat * holdMult
            const scheduled = {
              time:         globalSec + (beatCursor - fromBeat) * secPerBeat,
              dur:          Math.max(0.06, fullDurSec * gate * (holdMult > 1 ? 1 : 0.88)),
              notes:        toneNotes,
              velocity,
              partId:       part.id,
              beatPosition: (measureBeatStart[mIdx] ?? 0) + beatCursor,  // score-position beat
              measureIndex: mIdx,
            }
            events.push(scheduled)
            openTieByPart[part.id] = note.tieStart ? { event: scheduled, pitch: note.pitch } : null
          } else {
            openTieByPart[part.id] = null
          }
        } else {
          // A rest can't carry a tie through it.
          openTieByPart[part.id] = null
        }

        beatCursor += durBeats
      }
    }
    globalSec += (endBeat - fromBeat) * secPerBeat
  }

  return { events, totalSecs: globalSec, tempo: bpm, beatMap, segments }
}

// ── Playback time <-> score position ─────────────────────────────────────────
// With Dal Segno navigation, elapsed playback time no longer equals position
// in the score, so the cursor / seeking convert through the played segments.
function secToScoreBeat(schedule, sec, secPerBeat) {
  const segs = schedule?.segments
  if (!segs || segs.length === 0) return Math.max(0, sec / secPerBeat)
  for (let i = segs.length - 1; i >= 0; i--) {
    if (sec >= segs[i].playStartSec - 1e-6) {
      const within = Math.min(segs[i].beats, (sec - segs[i].playStartSec) / secPerBeat)
      return segs[i].scoreStartBeat + Math.max(0, within)
    }
  }
  return 0
}

function scoreBeatToSec(schedule, beat, secPerBeat) {
  const segs = schedule?.segments
  if (!segs || segs.length === 0) return Math.max(0, beat * secPerBeat)
  const seg = segs.find(sg => beat >= sg.scoreStartBeat - 1e-6 && beat < sg.scoreStartBeat + sg.beats)
  if (!seg) return Math.max(0, beat * secPerBeat)
  return seg.playStartSec + (beat - seg.scoreStartBeat) * secPerBeat
}

// ── Hook ──────────────────────────────────────────────────────────────────────
export function usePlayback() {
  const score           = useScoreStore(s => s.score)
  const setIsPlaying    = useScoreStore(s => s.setIsPlaying)
  const setPlaybackBeat = useScoreStore(s => s.setPlaybackBeat)

  const instrumentRef  = useRef(null)
  const loadingRef     = useRef(null) // in-flight getInstrument() promise, so a second
                                       // play click while the sampler is still loading
                                       // awaits the SAME load instead of starting a
                                       // redundant one from scratch
  const fxChainRef     = useRef(null)
  const samplerReady   = useRef(false)
  const rafRef         = useRef(null)
  const isPlayingRef   = useRef(false)
  const isPausedRef    = useRef(false)
  const transportStart = useRef(0)   // Tone.now() when playback began (adjusted for seek)
  const seekOffsetRef  = useRef(0)   // seconds into score where playback started
  const totalSecsRef   = useRef(0)
  const tempoRef       = useRef(120)
  const scheduleRef    = useRef(null) // last built schedule (for seek)
  const metronomeRef   = useRef(null)
  const metronomeOnRef = useRef(false)
  const loopRef        = useRef(false)
  const userTempoRef   = useRef(null) // null = use score tempo
  // A position chosen by seeking while stopped/paused: Play starts from here (like MuseScore), and
  // the tracker stays put instead of snapping back to 0.
  const parkedRef      = useRef(false)
  const schedCacheRef  = useRef({ score: null, eff: 0, sched: null })
  const pendingSeekRef = useRef({ t: null, at: 0 })  // lets held-down arrows accumulate
  const seekTimerRef   = useRef(null)
  const aimRef         = useRef(null)  // target of a seek whose audio is still being re-aimed
  const engineSpecRef   = useRef(null)  // {score, eff} the engine currently holds (so a seek needn't rebuild it)
  const restartBusyRef  = useRef(false)
  const restartWantRef  = useRef(null)
  // Per-part mixer — mirrors useSolfaPlayback's shape exactly, but applied
  // as a velocity scale at trigger time rather than a dedicated Gain node
  // per part, since every part here shares one instrument instance (unlike
  // Solfa's separate sampler chain per voice) — this gets the same
  // practical effect (louder/quieter/muted per part) without needing to
  // load a separate instrument per part.
  const partVolsRef    = useRef({}) // partId -> 0..100, default 100
  const partMutesRef   = useRef({}) // partId -> boolean
  const engineRef      = useRef(false) // true while the sound engine (not the old sampler) is playing

  // ── Effects chain ─────────────────────────────────────────────────────────
  function getEffectsChain() {
    if (fxChainRef.current) return fxChainRef.current
    const eq     = new Tone.EQ3(EQ_PARAMS)
    const reverb = new Tone.Reverb(REVERB_PARAMS)
    const vol    = new Tone.Volume(MASTER_VOLUME)
    eq.connect(reverb); reverb.connect(vol); vol.toDestination()
    fxChainRef.current = { eq, reverb, vol }
    return fxChainRef.current
  }

  // ── Sampler ───────────────────────────────────────────────────────────────
  function buildSampler() {
    const { eq } = getEffectsChain()
    return new Promise((resolve) => {
      const sampler = new Tone.Sampler({
        urls: SAMPLE_MAP, baseUrl: SAMPLE_BASE_URL,
        onload:  () => { samplerReady.current = true; resolve(sampler) },
        onerror: () => resolve(null),
      }).connect(eq)
      setTimeout(() => { if (!samplerReady.current) resolve(null) }, 15000)
    })
  }

  // ── Metronome ─────────────────────────────────────────────────────────────
  function getMetronome() {
    if (!metronomeRef.current) {
      metronomeRef.current = new Tone.Synth({
        oscillator: { type: 'triangle' },
        envelope:   { attack: 0.001, decay: 0.05, sustain: 0, release: 0.05 },
        volume: -8,
      }).toDestination()
    }
    return metronomeRef.current
  }

  // ── FM Synth fallback ─────────────────────────────────────────────────────
  function buildFMSynth() {
    const { eq } = getEffectsChain()
    const synth = new Tone.PolySynth(Tone.FMSynth, FM_PARAMS)
    synth.connect(eq); return synth
  }

  async function getInstrument() {
    if (instrumentRef.current) return instrumentRef.current
    // A second call that lands while the first is still loading (the user
    // clicking play again because the first click looked like it did
    // nothing) must await that SAME in-flight load — without this guard,
    // each call built its own Tone.Sampler and re-fetched every sample
    // file from scratch, which is exactly what made the first couple of
    // attempts feel stuck: the "lag" was N redundant full sample loads
    // racing each other, not one slow one.
    if (loadingRef.current) return loadingRef.current
    loadingRef.current = (async () => {
      const { reverb } = getEffectsChain()
      const [sampler] = await Promise.all([
        buildSampler(),
        // Tone.Reverb generates its impulse response asynchronously —
        // per Tone.js's own docs, nothing should play through it until
        // `.ready` resolves, or the first notes go out through a
        // convolver that isn't actually ready yet (silent/dull/clicky).
        // This was never awaited anywhere, so whichever finished first —
        // the sampler or the reverb — decided whether the first attempt
        // sounded right, and the sampler usually won that race here.
        reverb.ready,
      ])
      instrumentRef.current = sampler || buildFMSynth()
      return instrumentRef.current
    })()
    try {
      return await loadingRef.current
    } finally {
      loadingRef.current = null
    }
  }

  const currentSecNow = () =>
    engineRef.current ? soundEngine.getPosition() : seekOffsetRef.current + (Tone.now() - transportStart.current)

  // part.mix (saved with the score) → live mixer
  function applyMixToEngine(sc) {
    sc.parts.forEach(p => {
      const m = p.mix || {}
      soundEngine.setPartMix(p.id, {
        volume: partVolsRef.current[p.id] ?? m.volume ?? 100,
        pan: m.pan ?? 0, solo: !!m.solo, reverb: m.reverb ?? 100,
        mute: partMutesRef.current[p.id] ?? !!m.mute,
      })
    })
  }

  // ── Cursor RAF loop ───────────────────────────────────────────────────────
  function startCursorLoop() {
    const tick = () => {
      if (!isPlayingRef.current) return
      const elapsed    = Tone.now() - transportStart.current
      const totalSec   = totalSecsRef.current
      const secPerBeat = 60 / tempoRef.current

      const positionSec = engineRef.current ? soundEngine.getPosition() : seekOffsetRef.current + elapsed
      if (positionSec >= totalSec + 0.15) {
        if (loopRef.current) {
          // Loop: restart from beginning
          if (engineRef.current) { scheduleAndPlay(0); return }
          seekOffsetRef.current  = 0
          transportStart.current = Tone.now()
          setPlaybackBeat(0)
          rafRef.current = requestAnimationFrame(tick)
          return
        }
        doStop(false)
        setPlaybackBeat(null)
        return
      }
      setPlaybackBeat(secToScoreBeat(scheduleRef.current, positionSec, secPerBeat))
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  function stopCursorLoop() {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
  }

  // ── Internal stop ─────────────────────────────────────────────────────────
  function doStop(clearBeat = true) {
    parkedRef.current = false
    aimRef.current = null
    restartWantRef.current = null
    clearTimeout(seekTimerRef.current)
    soundEngine.stop()
    Tone.getTransport().stop()
    Tone.getTransport().cancel()
    isPlayingRef.current = false
    isPausedRef.current  = false
    setIsPlaying(false)
    stopCursorLoop()
    if (clearBeat) { setPlaybackBeat(null); seekOffsetRef.current = 0 }
  }

  // ── Schedule notes from a given second offset ─────────────────────────────
  async function scheduleAndPlay(startSec) {
    Tone.getTransport().stop()
    Tone.getTransport().cancel()
    stopCursorLoop()

    const effectiveTempo = userTempoRef.current || score.tempo || 120
    const schedule = buildSchedule(score, effectiveTempo)
    scheduleRef.current  = schedule
    totalSecsRef.current = schedule.totalSecs
    tempoRef.current     = effectiveTempo
    seekOffsetRef.current = startSec

    if (schedule.events.length === 0) return

    // ── Preferred path: real instrument sounds, one per part ──────────────
    // (falls back to the single built-in piano sampler if the sound bank can't load)
    if (await soundEngine.ready()) {
      soundEngine.setScore(buildEngineSpec(score, schedule))
      applyMixToEngine(score)
      engineRef.current = true
      const startAt = await soundEngine.play(startSec)
      if (startAt == null && soundEngine.status !== 'error') return  // superseded by a newer play/stop
      if (startAt != null) {
      if (metronomeOnRef.current) {
        const met = getMetronome()
        const secPerBeat = 60 / effectiveTempo
        const firstBeat  = Math.ceil(startSec / secPerBeat - 1e-6)
        const lastBeat   = Math.min(Math.floor(schedule.totalSecs / secPerBeat), firstBeat + 600)
        for (let b = firstBeat; b <= lastBeat; b++) {
          const t = startAt + (b * secPerBeat - startSec)
          if (t < soundEngine.now()) continue
          try { met.triggerAttackRelease(b % 4 === 0 ? 'C6' : 'G5', '32n', t) } catch (_) {}
        }
      }
      engineSpecRef.current = { score, eff: effectiveTempo }
      soundEngine.prewarm(startSec)            // render the rest in the background: later seeks are instant
      isPlayingRef.current = true
      isPausedRef.current  = false
      setIsPlaying(true)
      startCursorLoop()
      return
      }
    }
    engineRef.current = false   // the sound bank couldn't render: use the basic piano below

    const instrument = await getInstrument()
    const LEAD = 0.1

    // Only schedule events at or after startSec
    schedule.events
      .filter(ev => ev.time >= startSec - 0.001)
      .filter(ev => !partMutesRef.current[ev.partId])
      .forEach(ev => {
        const relTime = ev.time - startSec + LEAD
        const partScale = Math.max(0, Math.min(1, (partVolsRef.current[ev.partId] ?? 100) / 100))
        const scaledVelocity = Math.max(0, Math.min(1, ev.velocity * partScale))
        Tone.getTransport().schedule((audioTime) => {
          instrument.triggerAttackRelease(ev.notes, ev.dur, audioTime, scaledVelocity)
        }, relTime)
      })

    // Metronome
    if (metronomeOnRef.current) {
      const met        = getMetronome()
      const secPerBeat = 60 / effectiveTempo
      const remaining  = schedule.totalSecs - startSec
      const numBeats   = Math.ceil(remaining / secPerBeat)
      const startBeat  = Math.floor(startSec / secPerBeat)
      for (let b = 0; b < numBeats; b++) {
        const t = b * secPerBeat + LEAD
        Tone.getTransport().schedule((audioTime) => {
          const isDownbeat = (startBeat + b) % 4 === 0
          met.triggerAttackRelease(isDownbeat ? 'C6' : 'G5', '32n', audioTime)
        }, t)
      }
    }

    Tone.getTransport().loop    = false  // we handle looping manually in RAF
    Tone.getTransport().bpm.value = effectiveTempo
    Tone.getTransport().start()
    isPlayingRef.current = true
    isPausedRef.current  = false
    setIsPlaying(true)

    // Record when transport actually starts (for cursor sync)
    transportStart.current = Tone.now() + LEAD
    setTimeout(() => { if (isPlayingRef.current) startCursorLoop() }, LEAD * 1000 + 20)
  }

  // ── Public API ────────────────────────────────────────────────────────────

  const play = useCallback(async () => {
    await Tone.start()
    // The user moved the tracker while stopped/paused: start from there.
    if (parkedRef.current) {
      parkedRef.current = false
      await scheduleAndPlay(seekOffsetRef.current)
      return
    }
    // If paused, resume from where we stopped
    if (isPausedRef.current && engineRef.current) {
      await soundEngine.resume()
      isPlayingRef.current = true
      isPausedRef.current  = false
      setIsPlaying(true)
      startCursorLoop()
      return
    }
    if (isPausedRef.current) {
      Tone.getTransport().start()
      isPlayingRef.current = true
      isPausedRef.current  = false
      setIsPlaying(true)
      // Adjust transport start so cursor stays in sync
      transportStart.current = Tone.now() - (seekOffsetRef.current / 1) // already set
      startCursorLoop()
      return
    }
    await scheduleAndPlay(0)
  }, [score])

  const pause = useCallback(() => {
    if (!isPlayingRef.current) return
    if (engineRef.current) {
      soundEngine.pause()
      seekOffsetRef.current = soundEngine.getPosition()
      isPlayingRef.current = false
      isPausedRef.current  = true
      setIsPlaying(false)
      stopCursorLoop()
      return
    }
    // Save current position before pausing
    const elapsed = Tone.now() - transportStart.current
    seekOffsetRef.current += elapsed
    transportStart.current = Tone.now()
    Tone.getTransport().pause()
    isPlayingRef.current = false
    isPausedRef.current  = true
    setIsPlaying(false)
    stopCursorLoop()
  }, [])

  const stop = useCallback(() => {
    doStop(true)
  }, [])

  const rewind = useCallback(() => {
    doStop(true)
  }, [])

  // ── Seeking ────────────────────────────────────────────────────────────────
  // The schedule only changes with the score or the tempo, so it is cached: scrubbing and held-down
  // arrow keys would otherwise rebuild it dozens of times a second.
  function getSched() {
    const eff = userTempoRef.current || score.tempo || 120
    const c = schedCacheRef.current
    if (c.sched && c.score === score && c.eff === eff) return c
    schedCacheRef.current = { score, eff, sched: buildSchedule(score, eff) }
    return schedCacheRef.current
  }
  const clampSec = (sched, sec) => Math.max(0, Math.min(sec, Math.max(0, sched.totalSecs - 0.01)))

  // Re-aim the audio at `t` while playing. If the engine already holds this score (the usual case) it
  // just starts from `t` — its windows are rendered and cached — instead of rebuilding the schedule
  // and sound spec on every key press. Presses that arrive while one is in flight are coalesced:
  // only the latest target is played next.
  async function restartAt(t) {
    const held = engineSpecRef.current
    const eff = userTempoRef.current || score.tempo || 120
    if (engineRef.current && held && held.score === score && held.eff === eff && !metronomeOnRef.current) {
      Tone.getTransport().stop()
      Tone.getTransport().cancel()
      const startAt = await soundEngine.play(t)
      if (startAt != null) {
        seekOffsetRef.current = t
        isPlayingRef.current = true
        isPausedRef.current = false
        startCursorLoop()
        return
      }
      if (soundEngine.status !== 'error') return   // superseded by a newer play/stop
    }
    await scheduleAndPlay(t)
  }
  function requestRestart(t) {
    restartWantRef.current = t
    if (restartBusyRef.current) return
    restartBusyRef.current = true
    ;(async () => {
      try {
        while (restartWantRef.current != null) {
          const target = restartWantRef.current
          restartWantRef.current = null
          await restartAt(target)
          if (aimRef.current === target) aimRef.current = null
        }
      } finally { restartBusyRef.current = false }
    })()
  }

  // Move the tracker to `sec` of the playback timeline. Playing → carries on from there;
  // stopped or paused → only the tracker moves and Play then starts from it.
  const seekToSec = useCallback(async (sec) => {
    const { eff, sched } = getSched()
    const t = clampSec(sched, sec)
    totalSecsRef.current = sched.totalSecs
    scheduleRef.current  = sched
    tempoRef.current     = eff
    pendingSeekRef.current = { t, at: performance.now() }
    if (isPlayingRef.current) {
      aimRef.current = t                      // the bar shows the target while the audio catches up
      setPlaybackBeat(secToScoreBeat(sched, t, 60 / eff))
      stopCursorLoop()                       // so the cursor doesn't jump back while we re-aim the audio
      requestRestart(t)
    } else {
      seekOffsetRef.current = t               // set BEFORE notifying: listeners read the position
      parkedRef.current = true
      setPlaybackBeat(secToScoreBeat(sched, t, 60 / eff))
    }
  }, [score])

  // Show the cursor at `sec` without touching the audio (used while dragging the seek bar).
  const previewSec = useCallback((sec) => {
    const { eff, sched } = getSched()
    if (isPlayingRef.current) stopCursorLoop()
    setPlaybackBeat(secToScoreBeat(sched, clampSec(sched, sec), 60 / eff))
  }, [score])

  const currentSecForSeek = () => {
    const p = pendingSeekRef.current
    if (p.t != null && performance.now() - p.at < 700) return p.t
    if (!isPlayingRef.current && !isPausedRef.current) return parkedRef.current ? seekOffsetRef.current : 0
    if (isPausedRef.current) return seekOffsetRef.current
    return currentSecNow()
  }

  const seekByBeats = useCallback((n) => {
    const { eff } = getSched()
    return seekToSec(currentSecForSeek() + n * (60 / eff))
  }, [score])

  // ±1 bar along the playback order (so repeats are stepped through as they are played). Going
  // back from more than a moment into a bar returns to that bar's start first, like a media player.
  const seekByBars = useCallback((dir) => {
    const { sched } = getSched()
    const segs = sched.segments || []
    const cur = currentSecForSeek()
    if (!segs.length) return seekToSec(cur + dir * 2)
    let idx = 0
    for (let i = 0; i < segs.length; i++) if (segs[i].playStartSec <= cur + 1e-6) idx = i
    let target
    if (dir > 0) target = idx + 1 < segs.length ? segs[idx + 1].playStartSec : sched.totalSecs
    else target = cur - segs[idx].playStartSec > 0.35 || idx === 0 ? segs[idx].playStartSec : segs[idx - 1].playStartSec
    return seekToSec(target)
  }, [score])

  // Seek to a specific beat position (score beats)
  const seekToBeat = useCallback(async (beat) => {
    await Tone.start()
    const { eff, sched } = getSched()
    await seekToSec(scoreBeatToSec(sched, beat, 60 / eff))
  }, [score])

  // Seek to a specific second
  const seekToSecond = useCallback((sec) => seekToSec(sec), [score])

  // Set tempo override (null = use score tempo)
  const setTempo = useCallback((bpm) => {
    userTempoRef.current = bpm ? Math.max(20, Math.min(300, bpm)) : null
    if (isPlayingRef.current) {
      // Restart from current position with new tempo. Event times scale with
      // the tempo, so the position is converted from the old tempo's seconds.
      const oldTempo = tempoRef.current
      const newTempo = userTempoRef.current || score.tempo || 120
      scheduleAndPlay(currentSecNow() * (oldTempo / newTempo))
    }
  }, [score])

  // Per-part mixer. Volume/mute are baked into each note's velocity at
  // schedule time (see scheduleAndPlay above), not a live-automatable Gain
  // node like useSolfaPlayback's per-voice channels — so a change made
  // mid-playback needs a quick reschedule from the current position to
  // actually take effect, same as setTempo just above.
  const setPartVolume = useCallback((partId, pct) => {
    partVolsRef.current[partId] = pct
    useScoreStore.getState().setPartMix?.(partId, { volume: pct })
    if (engineRef.current) { soundEngine.setPartMix(partId, { volume: pct }); return }
    if (isPlayingRef.current) {
      const elapsed = Tone.now() - transportStart.current
      const currentSec = seekOffsetRef.current + elapsed
      scheduleAndPlay(currentSec)
    }
  }, [score])

  const setPartMute = useCallback((partId, muted) => {
    partMutesRef.current[partId] = muted
    useScoreStore.getState().setPartMix?.(partId, { mute: muted })
    if (engineRef.current) { soundEngine.setPartMix(partId, { mute: muted }); return }
    if (isPlayingRef.current) {
      const elapsed = Tone.now() - transportStart.current
      const currentSec = seekOffsetRef.current + elapsed
      scheduleAndPlay(currentSec)
    }
  }, [score])

  // Pan / solo / reverb exist only with the sound engine (live, instant). They are
  // saved with the score so a part keeps its mix next time.
  const setPartPan    = useCallback((partId, pan)   => { useScoreStore.getState().setPartMix?.(partId, { pan });    soundEngine.setPartMix(partId, { pan }) }, [])
  const setPartSolo   = useCallback((partId, solo)  => { useScoreStore.getState().setPartMix?.(partId, { solo });   soundEngine.setPartMix(partId, { solo }) }, [])
  const setPartReverb = useCallback((partId, wet)   => { useScoreStore.getState().setPartMix?.(partId, { reverb: wet }); soundEngine.setPartMix(partId, { reverb: wet }) }, [])
  const getPartVolume = useCallback((partId) => partVolsRef.current[partId] ?? 100, [])
  const getPartMuted  = useCallback((partId) => partMutesRef.current[partId] ?? false, [])

  const playFromBeat = useCallback(async (startBeat) => {
    await Tone.start()
    const effectiveTempo = userTempoRef.current || score.tempo || 120
    const startSec = (startBeat || 0) * (60 / effectiveTempo)
    await scheduleAndPlay(startSec)
  }, [score])

  const toggleMetronome = useCallback(() => {
    metronomeOnRef.current = !metronomeOnRef.current
    return metronomeOnRef.current
  }, [])

  const toggleLoop = useCallback(() => {
    loopRef.current = !loopRef.current
    return loopRef.current
  }, [])

  // Expose current position in seconds (for seek bar)
  const getCurrentSec = useCallback(() => {
    if (aimRef.current != null) return aimRef.current
    if (!isPlayingRef.current && !isPausedRef.current) return parkedRef.current ? seekOffsetRef.current : 0
    if (isPausedRef.current) return seekOffsetRef.current
    return currentSecNow()
  }, [])

  // Known from the first moment (not only after the first Play) so the seek bar works straight away.
  const getTotalSecs  = useCallback(() => {
    if (!totalSecsRef.current && !isPlayingRef.current) {
      try { totalSecsRef.current = getSched().sched.totalSecs } catch (_) {}
    }
    return totalSecsRef.current
  }, [score])
  useEffect(() => { if (!isPlayingRef.current) totalSecsRef.current = 0 }, [score])  // length may have changed
  const getCurrentTempo = useCallback(() => userTempoRef.current || score.tempo || 120, [score])

  useEffect(() => {
    return () => {
      doStop(true)
      instrumentRef.current?.dispose(); instrumentRef.current = null
      metronomeRef.current?.dispose();  metronomeRef.current  = null
      if (fxChainRef.current) {
        fxChainRef.current.eq?.dispose()
        fxChainRef.current.reverb?.dispose()
        fxChainRef.current.vol?.dispose()
        fxChainRef.current = null
      }
    }
  }, [])

  return {
    play, pause, stop, rewind, playFromBeat,
    seekToBeat, seekToSecond, seekToSec, previewSec, seekByBeats, seekByBars, setTempo,
    toggleMetronome, toggleLoop,
    getCurrentSec, getTotalSecs, getCurrentTempo,
    isMetronomeOn: () => metronomeOnRef.current,
    isLooping:     () => loopRef.current,
    isPaused:      () => isPausedRef.current,
    setPartVolume, setPartMute, getPartVolume, getPartMuted,
    setPartPan, setPartSolo, setPartReverb,
  }
}