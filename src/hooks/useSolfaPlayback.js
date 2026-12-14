// src/hooks/useSolfaPlayback.js
// FaithScore — Solfa playback using ScoreApp's shared sound engine
//
// What changed from v1 and why:
// 1. Bass had no real low-end — every voice reused the same alto/soprano
//    "choir_aahs" samples pitched way down, which strips out chest resonance.
//    Fix: tighter per-voice sample spacing (less pitch-shift smear) + a
//    synthesized sub-bass layer under the bass choir voice for genuine
//    fundamental energy, with gentle harmonic reinforcement so it still
//    reads as "bass" on small speakers.
// 2. Piano part was *also* using choir_aahs samples (bug). Fix: real piano
//    samples.
// 3. Identical Chorus settings on every voice (depth 0.3) was the main
//    source of "slightly out of tune" — chorus works by modulating delay
//    time, which wobbles pitch. Fix: much lighter, per-voice chorus
//    (off entirely for bass), so voices don't all wobble in lockstep.
// 4. Velocity was hardcoded to 0dB for every note → totally flat dynamics,
//    a big contributor to "robotic." Fix: downbeat/weak-beat accents +
//    humanized per-note variation, actually wired up.
// 5. Notes were cut short by a fixed gap before the next one (no legato).
//    Fix: slight overlap between consecutive notes so phrases sing through
//    rather than sound clipped.
// 6. No EQ anywhere. Fix: per-voice EQ chain tailored to each voice's
//    actual problem (de-harsh soprano, presence-boost alto/tenor so they
//    don't get buried, low-shelf + de-thin bass).
// 7. Each voice now has a slightly different micro-timing lean (bass lays
//    back a touch, soprano sits a touch forward) — small, but it's part of
//    why a real choir doesn't sound quantized.
// 8. Added a gentle master-bus compressor to glue the mix together.

import { useEffect, useRef, useCallback } from 'react'
import * as Tone from 'tone'
import { useSolfaStore, solfaToMidiForVoice, migrateMeasure, resolveKeyAt, voiceIdOf } from '../store/solfaStore'
import { soundEngine } from '../audio/soundEngine'
import { buildSolfaSoundSpec } from '../utils/solfaPlaybackSpec.js'
import { buildPlaySegments, expandRepeats, markersFromNavigationMarkers } from '../utils/segnoNavigation'

// ─────────────────────────────────────────────────────────────────────────────
// SAMPLE MAPS
// Legacy fallback only; normal playback uses the shared ScoreApp sound engine.
// ─────────────────────────────────────────────────────────────────────────────

// MusyngKite instead of FluidR3_GM — same free/CORS-friendly soundfont
// family, but MusyngKite's samples are recorded/looped with noticeably more
// body and warmth. FluidR3_GM is the thin, synthetic-sounding one that was
// the main source of "quality" complaints; this is a same-shape swap (same
// note-naming convention, same folder layout) so nothing else has to change.
//
// IMPORTANT: serve from gleitz.github.io (GitHub Pages / Fastly CDN), NOT
// raw.githubusercontent.com — raw.githubusercontent.com aggressively rate-
// limits repeated requests and returned 503s for a full SATB score's worth
// of sample loads, which broke playback entirely and desynced the cursor
// from the (mostly silent/erroring) audio. GitHub Pages is a real CDN and
// is what this soundfont is actually meant to be served from.
const SF_BASE = 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite'

const VOICE_PROGRAM = {
  soprano: 'choir_aahs',
  alto:    'choir_aahs',
  tenor:   'choir_aahs',
  bass:    'choir_aahs',
  piano:   'acoustic_grand_piano',
  default: 'choir_aahs',
}

function buildSampleUrls(program, notes) {
  const urls = {}
  for (const note of notes) {
    const encoded = note.replace('#', 's')
    urls[note] = `${SF_BASE}/${program}-mp3/${encoded}.mp3`
  }
  return urls
}

// Tighter spacing per voice (2nd/3rd apart) so the Sampler interpolates
// over a narrower pitch-shift range — less formant smear, more natural tone.
const SAMPLE_NOTES = {
  soprano: ['A4','C5','D5','F5','G5','A5','C6'],
  alto:    ['E4','G4','A4','C5','D5','F5'],
  tenor:   ['A3','C4','D4','F4','G4','A4'],
  bass:    ['C3','D3','F3','G3','A3','C4'],
  piano:   ['A0','C2','E2','G2','C3','E3','G3','C4','E4','G4','C5','E5','G5','C6','C7'],
  default: ['C3','E3','G3','C4','E4','G4','C5'],
}

// Per-voice attack/release — bass is physically slower to "speak" than soprano.
const VOICE_ATTACK  = { soprano:0.045, alto:0.05, tenor:0.06, bass:0.09, piano:0.002, solo:0.05, default:0.06 }
const VOICE_RELEASE = { soprano:0.45,  alto:0.5,  tenor:0.55, bass:0.7,  piano:0.3,   solo:0.45, default:0.5  }

// Standard SATB stereo spread, left to right: S A T B
const STEREO_PAN = { s:-0.65, a:-0.22, t:0.22, b:0.65, solo:0, piano:0.05 }

// Per-voice EQ — each one targets a specific complaint:
//  - soprano: tame the 2.5–3.5kHz harshness pitch-shifted samples get
//  - alto/tenor: presence boost so they cut through instead of getting buried
//  - bass: low-shelf boost for real weight, mid scoop to avoid mud,
//          high tamed so it doesn't read as thin/synthetic
const VOICE_EQ = {
  soprano: [
    { type: 'peaking',  frequency: 3000, Q: 1.1, gain: -4 },
    { type: 'highshelf', frequency: 8000, gain: 1.5 },
  ],
  alto: [
    { type: 'lowshelf', frequency: 220,  gain: -2 },
    { type: 'peaking',  frequency: 1500, Q: 1.0, gain: 3 },
  ],
  tenor: [
    { type: 'peaking',   frequency: 1200, Q: 1.0, gain: 4 },
    { type: 'highshelf', frequency: 5000, gain: -2 },
  ],
  bass: [
    { type: 'lowshelf', frequency: 130,  gain: 5 },
    { type: 'peaking',  frequency: 500,  Q: 1.0, gain: -1.5 },
    { type: 'highshelf', frequency: 3500, gain: -2 },
  ],
  piano: [],
  solo: [
    { type: 'peaking', frequency: 2500, Q: 1.0, gain: -2 },
  ],
  default: [],
}

// Per-voice chorus — much lighter than before, and OFF for bass entirely
// (chorus's delay-modulation is what was reading as "out of tune," and bass
// needs to stay solid, not shimmer). Slightly different rates per voice so
// they don't all wobble in sync.
const VOICE_CHORUS = {
  soprano: { frequency: 1.3, delayTime: 2.0, depth: 0.18, wet: 0.16, spread: 90 },
  alto:    { frequency: 1.0, delayTime: 2.4, depth: 0.15, wet: 0.14, spread: 90 },
  tenor:   { frequency: 0.8, delayTime: 2.8, depth: 0.12, wet: 0.10, spread: 90 },
  bass:    null,
  piano:   null,
  solo:    { frequency: 1.1, delayTime: 2.2, depth: 0.14, wet: 0.12, spread: 90 },
  default: { frequency: 1.0, delayTime: 2.2, depth: 0.15, wet: 0.14, spread: 90 },
}

// Small per-voice timing lean (seconds) — real ensembles aren't perfectly
// aligned; basses tend to sit a hair behind the beat, sopranos a hair ahead.
const VOICE_TIMING_LEAN = { soprano: -0.003, alto: 0, tenor: 0.003, bass: 0.008, piano: 0, solo: 0, default: 0 }

// Small per-voice loudness compensation — low fundamentals read as quieter
// than they measure (equal-loudness contours), especially on phone speakers.
// Bass needed a bigger bump here after VOICE_OCTAVE_OFFSET (solfaStore.js)
// started applying Bass's correct real-world octave — a genuinely lower
// note is genuinely quieter to the ear than the higher one this trim was
// originally tuned against, so the old +1.5dB wasn't enough anymore.
const VOICE_GAIN_TRIM = { soprano: -1, alto: 0, tenor: 0.5, bass: 4, piano: 0, solo: 0, default: 0 }

// Humanization constants
const HUMAN_TIMING_MAX = 0.016   // random micro-timing jitter, seconds
const HUMAN_PITCH_MAX  = 3        // cents — subtle, was 6 (too much → "out of tune")
const HUMAN_VEL_MAX     = 1.0     // dB jitter on top of accent dynamics

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function rand(max) { return (Math.random() - 0.5) * 2 * max }

function voiceType(partLabel) {
  const l = (partLabel || '').toLowerCase()
  if (l.startsWith('pno') || l.startsWith('piano')) return 'piano'
  if (l === 'solo' || l === 'voice' || l === 'v')    return 'solo'
  if (l.startsWith('s'))                              return 'soprano'
  if (l.startsWith('a'))                              return 'alto'
  if (l.startsWith('t'))                              return 'tenor'
  if (l.startsWith('b'))                              return 'bass'
  return 'default'
}

// ─────────────────────────────────────────────────────────────────────────────
// SCHEDULE BUILDER
// ─────────────────────────────────────────────────────────────────────────────
function buildSchedule(score, tempo, partMutes) {
  const bpm         = Math.max(20, Math.min(300, tempo || score.tempo || 80))
  const secPerBeat  = 60 / bpm
  const secPerQUnit = secPerBeat / 4
  const events      = []
  const segments    = []   // one per played measure: { playStartSec, scoreStartBeat, beats }
  let globalSec     = 0

  const parts = score.parts || []
  const numM  = Math.max(...parts.map(p => p.measures.length), 0)

  // Score-position beat at the start of each measure (for cursor mapping).
  const measureBeatStart = []
  {
    let cum = 0
    for (let i = 0; i < numM; i++) {
      measureBeatStart.push(cum)
      // instruction (text) bars take no time
      const mm = migrateMeasure(parts[0]?.measures[i])
      cum += mm?.kind === 'text' ? 0 : (mm?.timeSignature?.beats || 4)
    }
  }

  // Dal Segno navigation: the order measures are actually played in. With no
  // Segno/D.S. markers this is just 0..numM-1, so behaviour is unchanged.
  // then repeats and 1st/2nd endings are unrolled on top of that order.
  const playOrder = expandRepeats(
    buildPlaySegments(markersFromNavigationMarkers(score.navigationMarkers, score), numM),
    score.repeats,
    score.voltas,
  )

  // Per-part "open note" carry state — a note whose sustain (`-`) chain ran
  // off the end of a measure without hitting a new note/rest. Cross-barline
  // sustains are the same bug shape already fixed once in solfaToStaff.js:
  // each measure used to be processed in isolation (a fresh `flat` array
  // per measure), so a sustain landing at the very start of the *next*
  // measure had no preceding note in that measure's `flat` to attach to —
  // it fell through the merge loop's `else { i++ }` branch and was silently
  // dropped, leaving the previous note's already-scheduled duration to
  // expire early (silence for the rest of the sustained span). Carrying a
  // reference to the still-open event across the measure boundary lets us
  // extend its `dur` in place instead of losing the sustain.
  const openNoteByPart = {}

  for (let k = 0; k < playOrder.length; k++) {
    // Each entry is a bar plus the slice of it to play: from a Segno/Coda note,
    // and/or up to (and including) the note a D.S./D.C./Fine/To Coda sits on.
    const entry = playOrder[k]
    const mIdx = entry.m
    const prevEntry = playOrder[k - 1]
    const fromQ = entry.from || 0
    // A jump (D.S., To Coda) breaks continuity — a sustain running out of
    // the previous measure must not extend into the measure jumped to.
    const continuous = prevEntry && prevEntry.m + 1 === mIdx && prevEntry.lastEnd === Infinity && fromQ === 0
    if (k > 0 && !continuous) {
      for (const id of Object.keys(openNoteByPart)) openNoteByPart[id] = null
    }

    const refM     = migrateMeasure(parts[0]?.measures[mIdx])
    if (refM?.kind === 'text') continue   // instruction bar: no events, no segment, no time
    const numBeats = refM?.timeSignature?.beats || 4
    const endQ = Math.min(numBeats * 4, entry.lastEnd)   // where the played slice of the bar ends
    segments.push({
      playStartSec: globalSec,
      scoreStartBeat: (measureBeatStart[mIdx] ?? 0) + fromQ / 4,
      beats: (endQ - fromQ) / 4,
    })

    for (const part of parts) {
      if (partMutes?.[part.id]) continue

      const measure = migrateMeasure(part.measures[mIdx])
      if (!measure?.beats) continue

      const vtype   = voiceType(part.label)
      const panPos  = STEREO_PAN[part.id] ?? STEREO_PAN[vtype] ?? 0
      const lean    = VOICE_TIMING_LEAN[vtype] ?? 0
      const gainTrim = VOICE_GAIN_TRIM[vtype] ?? 0

      // Flatten all events in this measure with absolute quarter-unit offset
      // plus their (beatIdx, eventIdx) position — needed to resolve the
      // active key per-note, since a modulation can land on any note, not
      // just a bar line.
      const flat = []
      let qAbs = 0
      measure.beats.forEach((beat, beatIdx) => {
        ;(beat.events || []).forEach((ev, eventIdx) => {
          flat.push({ ...ev, qAbs, beatIdx, eventIdx })
          qAbs += ev.duration
        })
      })

      // Sustains belong to the note they continue: a slice that includes a note
      // includes its sustains, one that skips the note skips them too.
      {
        let owner = null
        flat.forEach((ev) => {
          if (ev.type !== 'sustain') owner = ev.qAbs
          ev.ownerQ = ev.type === 'sustain' ? owner : ev.qAbs
        })
      }
      if (fromQ > 0 || entry.lastStart !== Infinity) {
        const keep = flat.filter((ev) =>
          ev.ownerQ === null ? fromQ === 0 : ev.ownerQ >= fromQ - 1e-6 && ev.ownerQ <= entry.lastStart + 1e-6)
        flat.length = 0
        flat.push(...keep)
      }

      let i = 0

      // Resolve any note left open by the previous measure BEFORE walking
      // this measure's own note/sustain pairs — its leading events may be
      // pure continuation (sustain) of that still-ringing note.
      if (openNoteByPart[part.id]) {
        while (i < flat.length && flat[i].type === 'sustain') {
          openNoteByPart[part.id].dur += flat[i].duration * secPerQUnit
          i++
        }
        // Closed out (measure didn't start with more sustains, or ran out
        // of measure entirely) — either way this reference is no longer
        // "the open note" once something else has been seen. If the whole
        // measure was consumed by sustains (i === flat.length) it's still
        // open and stays open below; otherwise it's resolved.
        if (i < flat.length) openNoteByPart[part.id] = null
      }

      // Walk remaining events, merging sustains into preceding note, and
      // look ahead to the next note for a small legato overlap.
      while (i < flat.length) {
        const ev = flat[i]
        if (ev.type === 'note' && ev.syllable) {
          let totalQ = ev.duration
          let j = i + 1
          while (j < flat.length && flat[j].type === 'sustain') {
            totalQ += flat[j].duration
            j++
          }

          const nominalStart = globalSec + (ev.qAbs - fromQ) * secPerQUnit
          const nominalDur   = totalQ * secPerQUnit

          // legato overlap — small, scaled to note length so short notes
          // don't overlap disproportionately
          const overlap = Math.min(0.05, nominalDur * 0.15)

          const timingOffset = rand(HUMAN_TIMING_MAX) + lean
          const pitchOffsetCents = rand(HUMAN_PITCH_MAX)

          const midi        = solfaToMidiForVoice(ev.syllable, ev.octave || 0, resolveKeyAt(score, mIdx, ev.beatIdx, ev.eventIdx), voiceIdOf(part))
          const pitchedMidi = midi + pitchOffsetCents / 100
          const hz          = midiToHz(pitchedMidi)

          // Dynamics: accent measure-downbeats, lighten weak subdivisions,
          // then layer in a little humanized jitter so no two notes are
          // identically loud.
          const isMeasureStart = ev.qAbs === 0
          const isBeatStart    = ev.qAbs % 4 === 0
          let accentDb = isMeasureStart ? 1.8 : (isBeatStart ? 0.8 : -0.6)
          const velocityDb = accentDb + gainTrim + rand(HUMAN_VEL_MAX)

          const scheduled = {
            time:         Math.max(0, nominalStart + timingOffset),
            dur:          Math.max(0.1, nominalDur - 0.025 + overlap),
            midi,
            velocity:     0.7,
            hz,
            vtype,
            panPos,
            partId:       part.id,
            partLabel:    part.label,
            measureIndex: mIdx,
            velocityDb,
          }
          events.push(scheduled)

          // If the sustain chain ran off the end of this measure's `flat`
          // (rather than stopping at a new note/rest), the note is still
          // ringing when the barline hits — remember it so the next
          // measure's leading sustains can extend `scheduled.dur` in place.
          openNoteByPart[part.id] = (j >= flat.length) ? scheduled : null

          i = j
        } else {
          i++
        }
      }
    }

    globalSec += (endQ - fromQ) * secPerQUnit
  }

  events.sort((a, b) => a.time - b.time)
  return { events, totalSecs: globalSec, tempo: bpm, segments }
}

// ── Playback time <-> score position ─────────────────────────────────────────
// With Dal Segno navigation, elapsed playback time no longer equals position
// in the score, so the cursor / seeking convert through the played segments.
function secToScoreBeat(segments, sec, secPerBeat) {
  if (!segments || segments.length === 0) return Math.max(0, sec / secPerBeat)
  for (let i = segments.length - 1; i >= 0; i--) {
    if (sec >= segments[i].playStartSec - 1e-6) {
      const within = Math.min(segments[i].beats, (sec - segments[i].playStartSec) / secPerBeat)
      return segments[i].scoreStartBeat + Math.max(0, within)
    }
  }
  return 0
}

function scoreBeatToSec(segments, beat, secPerBeat) {
  if (!segments || segments.length === 0) return Math.max(0, beat * secPerBeat)
  const seg = segments.find(sg => beat >= sg.scoreStartBeat - 1e-6 && beat < sg.scoreStartBeat + sg.beats)
  if (!seg) return Math.max(0, beat * secPerBeat)
  return seg.playStartSec + (beat - seg.scoreStartBeat) * secPerBeat
}

// ─────────────────────────────────────────────────────────────────────────────
// EQ CHAIN
// Returns { input, output, dispose }. If a voice has no EQ bands defined,
// input === output is a transparent passthrough Gain node.
// ─────────────────────────────────────────────────────────────────────────────
function buildEQChain(vtype) {
  const bands = VOICE_EQ[vtype] || []
  if (bands.length === 0) {
    const passthrough = new Tone.Gain(1)
    return { input: passthrough, output: passthrough, dispose: () => { try { passthrough.dispose() } catch (_) {} } }
  }
  const filters = bands.map(b => new Tone.Filter({
    type: b.type, frequency: b.frequency, Q: b.Q ?? 0.9, gain: b.gain ?? 0,
  }))
  for (let k = 0; k < filters.length - 1; k++) filters[k].connect(filters[k + 1])
  return {
    input:  filters[0],
    output: filters[filters.length - 1],
    dispose: () => filters.forEach(f => { try { f.dispose() } catch (_) {} }),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// VOICE CHANNEL
// One Sampler (+ optional sub-bass synth layer for the bass voice) per part.
// Chain: Sampler → EQ → [Chorus] → Panner → (partVolume passed in as
// outputNode) → shared reverb bus.
// The bass sub-layer bypasses the choir EQ (it's tuned for sample artifacts,
// not a pure tone) and goes Synth → Distortion (gentle, for harmonic
// presence on small speakers) → Lowpass (tame the added harmonics) → Panner.
// ─────────────────────────────────────────────────────────────────────────────
function buildVoiceChannel(vtype, panPos, outputNode, onLoad, presetId) {
  // "Piano Solo" means piano — every part plays through real piano samples,
  // not whatever choir voicing its label implies. Previously the preset only
  // changed the reverb/volume params and left every SATB part on choir_aahs,
  // so picking "Piano Solo" didn't actually change the instrument.
  const soundType = presetId === 'piano' ? 'piano' : vtype

  const program = VOICE_PROGRAM[soundType] || VOICE_PROGRAM.default
  const notes   = SAMPLE_NOTES[soundType]  || SAMPLE_NOTES.default
  const urls    = buildSampleUrls(program, notes)

  const panner = new Tone.Panner(panPos).connect(outputNode)
  // EQ is keyed by vtype (the real voice), not soundType (the preset-
  // overridden sample choice) specifically for bass — its low-shelf boost
  // is compensating for a frequency-register reality (low notes read as
  // quieter to the ear) that doesn't go away just because "Piano Solo" was
  // picked for the timbre. Every other voice's EQ is genuinely about
  // choir_aahs sample artifacts, so those still correctly follow
  // soundType and go silent (no artifacts to correct) under Piano Solo.
  const eq     = buildEQChain(vtype === 'bass' ? 'bass' : soundType)

  const chorusSettings = VOICE_CHORUS[soundType]
  let chorus = null
  if (chorusSettings) {
    chorus = new Tone.Chorus(chorusSettings).start()
    eq.output.connect(chorus)
    chorus.connect(panner)
  } else {
    eq.output.connect(panner)
  }

  const sampler = new Tone.Sampler({
    urls,
    attack:  VOICE_ATTACK[soundType]  ?? 0.06,
    release: VOICE_RELEASE[soundType] ?? 0.5,
    onload:  onLoad,
    // If a sample 503s / fails to fetch, still count this voice as "loaded"
    // rather than letting ensureGraph() sit at its load-gate for the full
    // timeout — a missing top note on one voice shouldn't stall or desync
    // the whole ensemble's playback.
    onerror: onLoad,
  }).connect(eq.input)

  // ── Sub-bass reinforcement layer (bass voice only) ──────────────────────
  // Gated on vtype, not soundType/presetId — a bass voice needs this
  // regardless of which sample timbre the preset picked. This used to be
  // choir-presets-only, on the assumption a piano's natural low end
  // wouldn't need it; in practice a piano sample pitch-shifted this far
  // down (see VOICE_OCTAVE_OFFSET) thins out same as any other sample
  // would, and a piano's percussive decay is quieter to begin with than a
  // sustained choir pad, so it needs the same reinforcement everyone else
  // gets.
  let subSynth = null, subDist = null, subLpf = null
  if (vtype === 'bass') {
    subSynth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fatsine', count: 3, spread: 12 },
      envelope:   { attack: 0.09, decay: 0.25, sustain: 0.85, release: 0.5 },
    })
    subSynth.volume.value = -11

    subDist = new Tone.Distortion({ distortion: 0.12, wet: 0.35 })
    subLpf  = new Tone.Filter({ type: 'lowpass', frequency: 1800, Q: 0.5 })

    subSynth.connect(subDist)
    subDist.connect(subLpf)
    subLpf.connect(panner)
  }

  function trigger(hz, durSec, audioTime, velocityDb) {
    try {
      const vel = Math.min(1, Math.max(0.05, Math.pow(10, (velocityDb ?? 0) / 20)))
      sampler.triggerAttackRelease(hz, durSec, audioTime, vel)
      if (subSynth) subSynth.triggerAttackRelease(hz, durSec, audioTime, vel)
    } catch (_) {}
  }

  function dispose() {
    try { sampler.dispose() } catch (_) {}
    try { chorus?.dispose() } catch (_) {}
    try { eq.dispose() } catch (_) {}
    try { panner.dispose() } catch (_) {}
    try { subSynth?.dispose() } catch (_) {}
    try { subDist?.dispose() } catch (_) {}
    try { subLpf?.dispose() } catch (_) {}
  }

  return { trigger, dispose, sampler }
}

const PRESET_PARAMS = {
  choir_african:   { reverbDecay:2.2, reverbWet:0.26, masterVol:-2  },
  choir_cathedral: { reverbDecay:5.0, reverbWet:0.48, masterVol:-4  },
  choir_gospel:    { reverbDecay:1.4, reverbWet:0.20, masterVol:-1  },
  piano:           { reverbDecay:1.8, reverbWet:0.18, masterVol:-3  },
}

// ─────────────────────────────────────────────────────────────────────────────
// HOOK
// ─────────────────────────────────────────────────────────────────────────────
export function useSolfaPlayback() {
  const score = useSolfaStore(s => s.score)

  // Audio graph
  const reverbRef        = useRef(null)
  const masterVolRef     = useRef(null)
  const compRef          = useRef(null)
  const limiterRef       = useRef(null)
  const voicesRef        = useRef({})
  const partVolsRef      = useRef({})
  const partMutesRef     = useRef({})
  const partDbRef        = useRef({})
  const presetRef        = useRef('choir_african')
  const graphReadyRef    = useRef(false)
  const samplesLoadedRef = useRef(false)

  // Transport
  const rafRef          = useRef(null)
  const isPlayingRef    = useRef(false)
  const isPausedRef     = useRef(false)
  const transportStart  = useRef(0)
  const engineRef       = useRef(false)
  const seekOffsetRef   = useRef(0)
  const totalSecsRef    = useRef(0)
  const segmentsRef     = useRef(null)  // played-measure segments of the last built schedule
  // A position chosen by seeking while stopped/paused: Play starts from here (like MuseScore),
  // and the tracker stays put instead of snapping back to 0.
  const parkedRef       = useRef(false)
  const schedCacheRef   = useRef({ score: null, eff: 0, sched: null })
  const pendingSeekRef  = useRef({ t: null, at: 0 })  // lets held-down arrows accumulate
  const seekTimerRef    = useRef(null)
  const aimRef          = useRef(null)  // target of a seek whose audio is still being re-aimed
  const engineSpecRef   = useRef(null)  // {score, eff} the engine currently holds (so a seek needn't rebuild it)
  const restartBusyRef  = useRef(false)
  const restartWantRef  = useRef(null)
  const tempoRef        = useRef(80)
  const userTempoRef    = useRef(null)
  const loopRef         = useRef(false)
  const metronomeOnRef  = useRef(false)
  const metronomeRef    = useRef(null)

  const onPlayingChange = useRef(null)
  const onErrorChange   = useRef(null)
  const beatListeners   = useRef(new Set())
  function notifyPlaying(v) { onPlayingChange.current?.(v) }
  function notifyError(message) { onErrorChange.current?.(message) }
  function notifyBeat(b)    { beatListeners.current.forEach(cb => { try { cb(b) } catch (_) {} }) }

  // ── Build audio graph ──────────────────────────────────────────────────────
  function buildGraph(presetId) {
    teardownGraph()

    const params  = PRESET_PARAMS[presetId] || PRESET_PARAMS.choir_african
    const reverb  = new Tone.Reverb({ decay: params.reverbDecay, preDelay: 0.02 })
    reverb.wet.value = params.reverbWet

    // Gentle bus compressor to glue the ensemble together.
    const comp = new Tone.Compressor({ threshold: -18, ratio: 2.5, attack: 0.05, release: 0.25 })
    const limiter = new Tone.Limiter(-1)
    const masterV = new Tone.Volume(params.masterVol)

    reverb.connect(masterV)
    masterV.connect(comp)
    comp.connect(limiter)
    limiter.toDestination()

    reverbRef.current    = reverb
    masterVolRef.current = masterV
    compRef.current       = comp
    limiterRef.current   = limiter

    samplesLoadedRef.current = false
    let loadCount    = 0
    const parts      = score.parts || []
    const totalParts = parts.length || 1

    for (const part of parts) {
      const db      = partDbRef.current[part.id] ?? 0
      const partVol = new Tone.Volume(db)
      partVol.connect(reverb)
      partVolsRef.current[part.id] = partVol
      if (partMutesRef.current[part.id]) partVol.mute = true

      const vtype  = voiceType(part.label)
      const panPos = STEREO_PAN[part.id] ?? STEREO_PAN[vtype] ?? 0

      const voice = buildVoiceChannel(vtype, panPos, partVol, () => {
        loadCount++
        if (loadCount >= totalParts) samplesLoadedRef.current = true
      }, presetId)
      voicesRef.current[part.id] = voice
    }

    graphReadyRef.current = true
  }

  function teardownGraph() {
    graphReadyRef.current    = false
    samplesLoadedRef.current = false
    Object.values(voicesRef.current).forEach(v => { try { v?.dispose() } catch (_) {} })
    voicesRef.current = {}
    Object.values(partVolsRef.current).forEach(v => { try { v?.dispose() } catch (_) {} })
    partVolsRef.current = {}
    try { reverbRef.current?.dispose()    } catch (_) {} ; reverbRef.current    = null
    try { compRef.current?.dispose()       } catch (_) {} ; compRef.current       = null
    try { masterVolRef.current?.dispose() } catch (_) {} ; masterVolRef.current = null
    try { limiterRef.current?.dispose()   } catch (_) {} ; limiterRef.current   = null
  }

  async function ensureGraph() {
    await Tone.start()
    let attempts = 0
    while (Tone.getContext().state !== 'running' && attempts < 20) {
      await new Promise(r => setTimeout(r, 100))
      attempts++
    }
    // graphReadyRef flips true the instant buildGraph() constructs the
    // Sampler objects — NOT once their samples have actually loaded (that's
    // samplesLoadedRef, polled below). So no fixed delay belongs here: it
    // was a blind guess at how long construction takes, on every single
    // first play, regardless of whether it was actually still in progress.
    if (!graphReadyRef.current) {
      buildGraph(presetRef.current)
    }
    // Real sample loading (fetch + decode, per voice part) is what
    // actually gates playback, and it can genuinely take several seconds
    // on a cold cache for a full SATB graph. The previous ~4.6s budget
    // (600ms + 40×100ms) was shorter than that in practice, so this loop
    // gave up and let playback start against a half-loaded instrument —
    // some notes silent or wrong — which is exactly why the first attempt
    // sounded broken and a retry (after loading finished in the
    // background) sounded fine. 20s matches the timeout the Staff side's
    // sampler already uses for the same real-world load time.
    let sWait = 0
    while (!samplesLoadedRef.current && sWait < 200) {
      await new Promise(r => setTimeout(r, 100))
      sWait++
    }
    // Tone.Reverb generates its impulse response asynchronously (per
    // Tone.js's own docs, nothing should play through it before `.ready`
    // resolves) and this was never awaited here either. It's normally
    // fast enough that the sample-load wait above already covers it
    // incidentally, but that's luck, not a guarantee — awaiting it
    // directly removes the gap instead of relying on it.
    if (reverbRef.current?.ready) {
      await reverbRef.current.ready
    }
  }

  // ── Cursor RAF ─────────────────────────────────────────────────────────────
  function startCursorLoop() {
    stopCursorLoop()
    const tick = () => {
      if (!isPlayingRef.current) return
      const elapsed = Tone.now() - transportStart.current
      const pos     = engineRef.current
        ? soundEngine.getPosition()
        : seekOffsetRef.current + elapsed
      const total   = totalSecsRef.current

      if (pos >= total - 0.05) {
        if (loopRef.current) {
          if (engineRef.current) {
            scheduleAndPlay(0).then(() => notifyBeat(0))
            return
          }
          Tone.getTransport().stop()
          Tone.getTransport().cancel()
          seekOffsetRef.current = 0
          _doSchedule(0).then(() => {
            Tone.getTransport().start()
            transportStart.current = Tone.now()
            notifyBeat(0)
            rafRef.current = requestAnimationFrame(tick)
          })
          return
        }
        doStop(false)
        notifyBeat(null)
        return
      }

      notifyBeat(secToScoreBeat(segmentsRef.current, pos, 60 / tempoRef.current))
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  function stopCursorLoop() {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
  }

  function doStop(clearBeat = true) {
    parkedRef.current = false
    aimRef.current = null
    restartWantRef.current = null
    clearTimeout(seekTimerRef.current)
    soundEngine.stop()
    engineRef.current = false
    Tone.getTransport().stop()
    Tone.getTransport().cancel()
    isPlayingRef.current = false
    isPausedRef.current  = false
    notifyPlaying(false)
    stopCursorLoop()
    if (clearBeat) { notifyBeat(null); seekOffsetRef.current = 0 }
  }

  // ── Inner schedule function (no Transport start) ───────────────────────────
  async function _doSchedule(startSec) {
    const effectiveTempo  = userTempoRef.current || score.tempo || 80
    const schedule        = buildSchedule(score, effectiveTempo, partMutesRef.current)
    totalSecsRef.current  = schedule.totalSecs
    segmentsRef.current   = schedule.segments
    tempoRef.current      = effectiveTempo
    seekOffsetRef.current = startSec

    if (schedule.events.length === 0) return

    const LEAD = 0.12

    for (const ev of schedule.events) {
      if (ev.time < startSec - 0.001) continue
      const relTime = ev.time - startSec + LEAD
      const voice   = voicesRef.current[ev.partId]
      if (!voice) continue

      Tone.getTransport().schedule((audioTime) => {
        voice.trigger(ev.hz, ev.dur, audioTime, ev.velocityDb)
      }, relTime)
    }

    // Metronome
    if (metronomeOnRef.current) {
      if (!metronomeRef.current) {
        metronomeRef.current = new Tone.MembraneSynth({
          pitchDecay: 0.04, octaves: 6,
          envelope: { attack:0.001, decay:0.06, sustain:0, release:0.05 },
          volume: -8,
        }).toDestination()
      }
      const met       = metronomeRef.current
      const spb       = 60 / effectiveTempo
      const remaining = schedule.totalSecs - startSec
      const numBeats  = Math.ceil(remaining / spb)
      const startBeat = Math.floor(startSec / spb)
      const bInBar    = score.timeSignature?.beats || 4
      for (let b = 0; b < numBeats; b++) {
        const t = b * spb + LEAD
        Tone.getTransport().schedule((audioTime) => {
          const isDown = (startBeat + b) % bInBar === 0
          met.triggerAttackRelease(isDown ? 'C2' : 'C3', '16n', audioTime)
        }, t)
      }
    }

    Tone.getTransport().bpm.value = effectiveTempo
  }

  // ── Full scheduleAndPlay (stops Transport, reschedules, starts) ────────────
  async function scheduleAndPlay(startSec) {
    Tone.getTransport().stop()
    Tone.getTransport().cancel()
    stopCursorLoop()
    if (engineRef.current) soundEngine.stop()
    engineRef.current = false

    const effectiveTempo = userTempoRef.current || score.tempo || 80
    const schedule = buildSchedule(score, effectiveTempo, partMutesRef.current)
    totalSecsRef.current = schedule.totalSecs
    segmentsRef.current = schedule.segments
    tempoRef.current = effectiveTempo
    seekOffsetRef.current = startSec

    if (await soundEngine.ready()) {
      soundEngine.setScore(buildSolfaSoundSpec(score, schedule))
      for (const part of score.parts || []) {
        const db = partDbRef.current[part.id] ?? 0
        soundEngine.setPartMix(part.id, {
          volume: db <= -60 ? 0 : Math.round(Math.pow(10, db / 20) * 100),
          mute: partMutesRef.current[part.id] ?? false,
        })
      }
      engineRef.current = true
      const startAt = await soundEngine.play(startSec)
      if (startAt != null) {
        notifyError(null)
        if (metronomeOnRef.current) {
          if (!metronomeRef.current) {
            metronomeRef.current = new Tone.MembraneSynth({
              pitchDecay: 0.04, octaves: 6,
              envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.05 },
              volume: -8,
            }).toDestination()
          }
          const met = metronomeRef.current
          const spb = 60 / effectiveTempo
          const firstBeat = Math.ceil(startSec / spb - 1e-6)
          const lastBeat = Math.min(Math.floor(schedule.totalSecs / spb), firstBeat + 600)
          const beatsPerBar = score.timeSignature?.beats || 4
          for (let beat = firstBeat; beat <= lastBeat; beat++) {
            const relativeTime = beat * spb - startSec
            Tone.getTransport().schedule((audioTime) => {
              met.triggerAttackRelease(beat % beatsPerBar === 0 ? 'C2' : 'C3', '16n', audioTime)
            }, Math.max(0, relativeTime))
          }
          Tone.getTransport().start(startAt)
        }
        engineSpecRef.current = { score, eff: effectiveTempo }
        soundEngine.prewarm(startSec)            // render the rest in the background: later seeks are instant
        isPlayingRef.current = true
        isPausedRef.current = false
        notifyPlaying(true)
        startCursorLoop()
        return
      }
      if (soundEngine.status !== 'error') return
      engineRef.current = false
      if (soundEngine.status === 'error') {
        notifyError(soundEngine.statusInfo?.message || 'ScoreApp audio rendering failed; using the Solfa fallback.')
      }
    } else {
      notifyError(`${soundEngine.statusInfo?.message || 'ScoreApp instrument sounds could not be loaded.'} Using the Solfa fallback.`)
    }

    engineRef.current = false
    await ensureGraph()
    await _doSchedule(startSec)

    if ((totalSecsRef.current - startSec) < 0.1) return

    Tone.getTransport().start()
    isPlayingRef.current   = true
    isPausedRef.current    = false
    notifyPlaying(true)
    transportStart.current = Tone.now()
    startCursorLoop()
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  const play = useCallback(async () => {
    await Tone.start()

    // The user moved the tracker while stopped/paused: start from there.
    if (parkedRef.current) {
      parkedRef.current = false
      await scheduleAndPlay(seekOffsetRef.current)
      return
    }

    if (isPausedRef.current && engineRef.current) {
      const resumeSec = seekOffsetRef.current
      Tone.getTransport().stop()
      Tone.getTransport().cancel()
      const startAt = await soundEngine.play(resumeSec)
      if (startAt == null) {
        notifyError(soundEngine.statusInfo?.message || 'Could not resume ScoreApp audio.')
        doStop(false)
        return
      }
      const schedule = buildSchedule(score, tempoRef.current, partMutesRef.current)
      if (metronomeOnRef.current) {
        if (!metronomeRef.current) {
          metronomeRef.current = new Tone.MembraneSynth({
            pitchDecay: 0.04, octaves: 6,
            envelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.05 },
            volume: -8,
          }).toDestination()
        }
        const met = metronomeRef.current
        const spb = 60 / tempoRef.current
        const firstBeat = Math.ceil(resumeSec / spb - 1e-6)
        const lastBeat = Math.min(Math.floor(schedule.totalSecs / spb), firstBeat + 600)
        const beatsPerBar = score.timeSignature?.beats || 4
        for (let beat = firstBeat; beat <= lastBeat; beat++) {
          const relativeTime = beat * spb - resumeSec
          Tone.getTransport().schedule((audioTime) => {
            met?.triggerAttackRelease(beat % beatsPerBar === 0 ? 'C2' : 'C3', '16n', audioTime)
          }, Math.max(0, relativeTime))
        }
        Tone.getTransport().start(startAt)
      }
      notifyError(null)
      isPlayingRef.current = true
      isPausedRef.current = false
      notifyPlaying(true)
      startCursorLoop()
      return
    }

    if (isPausedRef.current) {
      const resumeSec = seekOffsetRef.current
      Tone.getTransport().stop()
      Tone.getTransport().cancel()
      await _doSchedule(resumeSec)
      Tone.getTransport().start()
      isPlayingRef.current   = true
      isPausedRef.current    = false
      notifyPlaying(true)
      transportStart.current = Tone.now()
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
    } else {
      seekOffsetRef.current += Tone.now() - transportStart.current
    }
    Tone.getTransport().stop()
    Tone.getTransport().cancel()
    isPlayingRef.current = false
    isPausedRef.current  = true
    notifyPlaying(false)
    stopCursorLoop()
  }, [])

  const stop = useCallback(() => doStop(true), [])

  // ── Seeking ────────────────────────────────────────────────────────────────
  // The schedule only changes with the score or the tempo, so it is cached: scrubbing and held-down
  // arrow keys would otherwise rebuild it dozens of times a second.
  function getSched() {
    const eff = userTempoRef.current || score.tempo || 80
    const c = schedCacheRef.current
    if (c.sched && c.score === score && c.eff === eff) return c
    schedCacheRef.current = { score, eff, sched: buildSchedule(score, eff, partMutesRef.current) }
    return schedCacheRef.current
  }
  const clampSec = (sched, sec) => Math.max(0, Math.min(sec, Math.max(0, sched.totalSecs - 0.01)))

  // Re-aim the audio at `t` while playing. If the engine already holds this score (the usual case) it
  // just starts from `t` — its windows are rendered and cached — instead of rebuilding the schedule
  // and sound spec on every key press. Presses that arrive while one is in flight are coalesced:
  // only the latest target is played next.
  async function restartAt(t) {
    const held = engineSpecRef.current
    const eff = userTempoRef.current || score.tempo || 80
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
    segmentsRef.current  = sched.segments
    tempoRef.current     = eff
    pendingSeekRef.current = { t, at: performance.now() }
    if (isPlayingRef.current) {
      aimRef.current = t                      // the bar shows the target while the audio catches up
      notifyBeat(secToScoreBeat(sched.segments, t, 60 / eff))
      stopCursorLoop()                       // so the cursor doesn't jump back while we re-aim the audio
      requestRestart(t)
    } else {
      seekOffsetRef.current = t               // set BEFORE notifying: listeners read the position
      parkedRef.current = true
      notifyBeat(secToScoreBeat(sched.segments, t, 60 / eff))
    }
  }, [score])

  // Show the cursor at `sec` without touching the audio (used while dragging the seek bar).
  const previewSec = useCallback((sec) => {
    const { eff, sched } = getSched()
    if (isPlayingRef.current) stopCursorLoop()
    notifyBeat(secToScoreBeat(sched.segments, clampSec(sched, sec), 60 / eff))
  }, [score])

  const currentSecForSeek = () => {
    const p = pendingSeekRef.current
    if (p.t != null && performance.now() - p.at < 700) return p.t
    if (!isPlayingRef.current && !isPausedRef.current) return parkedRef.current ? seekOffsetRef.current : 0
    if (isPausedRef.current) return seekOffsetRef.current
    return engineRef.current ? soundEngine.getPosition() : seekOffsetRef.current + (Tone.now() - transportStart.current)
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

  const seekToBeat = useCallback(async (beat) => {
    await Tone.start()
    const { eff, sched } = getSched()
    await seekToSec(scoreBeatToSec(sched.segments, beat, 60 / eff))
  }, [score])

  const setTempo = useCallback((bpm) => {
    const oldTempo = tempoRef.current
    userTempoRef.current = bpm ? Math.max(20, Math.min(300, bpm)) : null
    const newTempo = userTempoRef.current || score.tempo || 80
    if (isPlayingRef.current) {
      const cur = engineRef.current
        ? soundEngine.getPosition()
        : seekOffsetRef.current + (Tone.now() - transportStart.current)
      scheduleAndPlay(engineRef.current ? cur * oldTempo / newTempo : cur)
    } else if (isPausedRef.current && engineRef.current) {
      const position = seekOffsetRef.current * oldTempo / newTempo
      const schedule = buildSchedule(score, newTempo, partMutesRef.current)
      totalSecsRef.current = schedule.totalSecs
      segmentsRef.current = schedule.segments
      tempoRef.current = newTempo
      seekOffsetRef.current = position
      soundEngine.setScore(buildSolfaSoundSpec(score, schedule))
      for (const part of score.parts || []) {
        const db = partDbRef.current[part.id] ?? 0
        soundEngine.setPartMix(part.id, {
          volume: db <= -60 ? 0 : Math.round(Math.pow(10, db / 20) * 100),
          mute: partMutesRef.current[part.id] ?? false,
        })
      }
    } else {
      tempoRef.current = newTempo
    }
  }, [score])

  const setPartVolume = useCallback((partId, pct) => {
    const db = pct <= 0 ? -60 : 20 * Math.log10(Math.max(0.001, pct / 100))
    partDbRef.current[partId] = db
    if (engineRef.current) soundEngine.setPartMix(partId, { volume: pct })
    if (partVolsRef.current[partId]) partVolsRef.current[partId].volume.value = db
  }, [])

  const setPartMute = useCallback((partId, muted) => {
    partMutesRef.current[partId] = muted
    if (engineRef.current) soundEngine.setPartMix(partId, { mute: muted })
    if (partVolsRef.current[partId]) partVolsRef.current[partId].mute = muted
  }, [])

  const getPartVolume = useCallback((partId) => {
    const db = partDbRef.current[partId] ?? 0
    return db <= -60 ? 0 : Math.round(Math.pow(10, db / 20) * 100)
  }, [])

  const getPartMuted = useCallback((partId) => partMutesRef.current[partId] ?? false, [])

  const toggleMetronome = useCallback(() => {
    metronomeOnRef.current = !metronomeOnRef.current
    return metronomeOnRef.current
  }, [])

  const toggleLoop = useCallback(() => {
    loopRef.current = !loopRef.current
    return loopRef.current
  }, [])

  const getCurrentSec = useCallback(() => {
    if (aimRef.current != null) return aimRef.current
    if (!isPlayingRef.current && !isPausedRef.current) return parkedRef.current ? seekOffsetRef.current : 0
    if (isPausedRef.current) return seekOffsetRef.current
    if (engineRef.current) return soundEngine.getPosition()
    return seekOffsetRef.current + (Tone.now() - transportStart.current)
  }, [])

  // Known from the first moment (not only after the first Play) so the seek bar works straight away.
  const getTotalSecs    = useCallback(() => {
    if (!totalSecsRef.current && !isPlayingRef.current) {
      try { totalSecsRef.current = getSched().sched.totalSecs } catch (_) {}
    }
    return totalSecsRef.current
  }, [score])
  useEffect(() => { if (!isPlayingRef.current) totalSecsRef.current = 0 }, [score])  // length may have changed
  const getCurrentTempo = useCallback(() => userTempoRef.current || score.tempo || 80, [score])
  const onPlaying = useCallback((cb) => { onPlayingChange.current = cb }, [])
  const onError = useCallback((cb) => { onErrorChange.current = cb }, [])
  const onBeat    = useCallback((cb) => {
    beatListeners.current.add(cb)
    return () => beatListeners.current.delete(cb)
  }, [])

  useEffect(() => {
    return () => {
      doStop(true)
      teardownGraph()
      try { metronomeRef.current?.dispose() } catch (_) {} ; metronomeRef.current = null
    }
  }, [])

  useEffect(() => {
    if (graphReadyRef.current) teardownGraph()
  }, [score.parts?.map(p => p.id).join(','), score.voiceCombo])   // rebuild when parts are added, removed or swapped

  return {
    play, pause, stop, seekToBeat, seekToSec, previewSec, seekByBeats, seekByBars, setTempo,
    toggleMetronome, toggleLoop,
    getCurrentSec, getTotalSecs, getCurrentTempo,
    setPartVolume, setPartMute, getPartVolume, getPartMuted,
    onPlaying, onError, onBeat,
    isMetronomeOn: () => metronomeOnRef.current,
    isLooping:     () => loopRef.current,
    isPaused:      () => isPausedRef.current,
    isPlaying:     () => isPlayingRef.current,
  }
}