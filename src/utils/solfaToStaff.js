// src/utils/solfaToStaff.js
//
// Converts a Solfa (tonic sol-fa) score into a Score (staff notation) score
// — the reverse of staffToSolfa.js, completing the round trip.
//
// Same v1 scope as the forward direction, for the same reasons (see the
// module comment in staffToSolfa.js): pitch + rhythm + chords + lyrics +
// mid-score modulation (resolveKeyAt() is called per-measure below, so a
// modulation recorded in score.keyChanges converts to the RIGHT pitches
// AND a real per-measure key signature, not just the score's starting
// key applied throughout) + slurs (sol-fa's own {startMeasure/startBeat/
// startEvent, endMeasure/endBeat/endEvent} slur shape is translated back
// into Score's slurStart/slurEnd note flags via a position→note-id map
// built during conversion — see convertSolfaBeatsToNotes's
// positionToNoteId param). Ties ARE produced here, but only the ones
// structurally required to represent a note held across a beat boundary
// (merging 'note'+'sustain' chains back into a single sustained pitch) —
// sol-fa has no concept of an independently-authored tie the way staff
// notation does (a sustain chain IS the only way sol-fa represents a held
// note, so there's nothing "extra" to carry over here — unlike the
// forward direction, where an existing tie between two already-valid
// note durations needed its own detection).
//
// ── Why this direction is actually easier ───────────────────────────────
//
// The pitch math re-uses solfaStore's own solfaToMidi() and scoreStore's
// own spellPitch() directly — both already existed for the mid-score
// modulation bridge-syllable feature, so there's no new pitch math to
// write at all here, just the plumbing between them.
//
// The rhythm side is the mirror image of the split staffToSolfa.js did:
// instead of breaking one long note into a note+sustain chain across
// beats, this MERGES a note+sustain chain back into one span, converts
// that span's length into Score's quarter-beat units, and decomposes it
// into Score's discrete duration+dots note values — tying multiple Score
// notes together (via tieStart) if no single note value covers the whole
// span exactly. That decomposition isn't new either: it reuses
// scoreStore's own beatsToRest(), the same greedy largest-fits-first
// algorithm normalizeMeasure() already uses when a note needs to be split
// across a measure boundary.

import { solfaToMidiForVoice, migrateMeasure, resolveKeyAt, isTextBar, voiceIdOf } from '../store/solfaStore.js'
import { spellPitch, spellingOctaveDelta, MAJOR_SCALES, beatsToRest, DURATION_BEATS, EMPTY_SCORE } from '../store/scoreStore.js'
import { portableVerses } from './lyricVerses.js'

// ─── Pitch ──────────────────────────────────────────────────────────────────

const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

function pitchClassOf(name) {
  let pc = STEP_PC[name[0]] ?? 0
  if (name[1] === '#') pc += 1
  else if (name[1] === 'b') pc -= 1
  return ((pc % 12) + 12) % 12
}

// Reverse of staffToSolfa's keySignatureToSolfaKey — Solfa's letter-name
// key back to Score's circle-of-fifths integer, via the same MAJOR_SCALES
// table both directions already share.
export function solfaKeyToKeySignature(key) {
  for (const [num, scale] of Object.entries(MAJOR_SCALES)) {
    if (scale[0] === key) return Number(num)
  }
  const pc = pitchClassOf(key)
  for (const [num, scale] of Object.entries(MAJOR_SCALES)) {
    if (pitchClassOf(scale[0]) === pc) return Number(num)
  }
  return 0
}

// Solfa's syllable+octave+key -> Score's step+accidental+octave.
// midi here is a real MIDI number (solfaToMidi's own convention, e.g.
// C4=60) — Score's own octave field uses standard scientific pitch
// notation too (matches VexFlow), so the conversion is the ordinary MIDI
// formula, NOT the +12-off formula Score uses for its own internal
// shiftPitchStep/HalfStep math (see staffToSolfa.js's comment on
// scorePitchToMidi for why those two are deliberately different).
//
// voiceId, if given, applies the same implicit per-voice octave offset
// playback uses (solfaStore's VOICE_OCTAVE_OFFSET) — Bass sounds a full
// octave lower than its written syllable by convention, so a converted
// Staff score needs that applied too, or it would show/sound a different
// pitch than the Solfa score it came from.
export function solfaToScorePitch(syllable, octave, key, voiceId) {
  const midi = solfaToMidiForVoice(syllable, octave, key, voiceId)
  const pc = ((midi % 12) + 12) % 12
  const scoreOctave = Math.floor(midi / 12) - 1
  const keySig = solfaKeyToKeySignature(key)
  const spelled = spellPitch(pc, keySig)
  // See spellingOctaveDelta()'s comment in scoreStore.js — B#/Cb cross the
  // octave-number boundary, so scoreOctave (computed above from plain MIDI
  // math, before spelling) needs a ±1 correction whenever spellPitch hands
  // back one of those two spellings.
  return { step: spelled.step, accidental: spelled.accidental, octave: scoreOctave + spellingOctaveDelta(spelled) }
}

// ─── Rhythm: merge beats/events back into a flat, tied Score note list ─────

const QUARTER_UNITS_PER_BEAT = 4

// Decomposes a quarter-beat duration into 1+ Score notes of the given
// pitch (or a rest, if pitch is null), tying them together with tieStart
// when no single Score duration value covers the whole span — the same
// greedy algorithm and the same tie-on-truncation convention
// normalizeMeasure() already uses, just applied here to build a span
// instead of to truncate one.
function notesFromSpan(qb, pitch, warnings, lyric, lyrics) {
  const notes = []
  let rem = qb
  let guard = 0
  let isFirstNote = true
  while (rem > 0.001 && guard++ < 20) {
    const { duration, dots } = beatsToRest(rem)
    const used = DURATION_BEATS[duration + (dots ? 'd' : '')] || DURATION_BEATS[duration] || 1
    notes.push({
      id: crypto.randomUUID(),
      isRest: !pitch,
      pitch: pitch || null,
      duration, dots,
      tieStart: !pitch ? undefined : (rem - used > 0.001 || undefined),
      // Only the first Score note this span decomposes into gets the
      // lyric — if a long solfa note has to become 2+ tied Score notes
      // (no single duration value covers it), the syllable belongs under
      // the onset, not repeated under each tied piece.
      lyric: (isFirstNote && pitch && lyric) ? lyric : undefined,
      lyrics: (isFirstNote && pitch && lyrics) ? lyrics : undefined,
    })
    rem -= used
    isFirstNote = false
  }
  if (guard >= 20) warnings.push('An unusually long note had to be capped while converting — check the result.')
  return notes
}

// Converts one Solfa measure's beats[] into a flat Score notes[] list.
//
// carryPitchIn: the pitch (or null for "was a rest") that was still open at
// the END of the PREVIOUS measure — or undefined if nothing was open. This
// is used ONLY to interpret a 'sustain' event that's the very FIRST event
// of THIS measure: that's the one case where "sustain with nothing open to
// continue" doesn't mean malformed data, it means the held note crossed
// the barline. Everything within a measure always fully resolves and
// flushes by the end of that same measure — Score's data model requires a
// measure's notes to sum to exactly that measure's own capacity, so a note
// can never literally span two measures as one object; a barline-crossing
// sustain has to become two separately-flushed, tied pieces, one per
// measure either side of it.
//
// Returns { notes, endOpenPitch, carryConsumed }:
//   endOpenPitch  — the pitch (or null) still open at the END of this
//                   measure, for the caller to pass as carryPitchIn to the
//                   NEXT measure's call. undefined if nothing was open.
//   carryConsumed — true if carryPitchIn was actually used (this measure's
//                   first event really was a continuing sustain), so the
//                   caller knows to go back and set tieStart:true on the
//                   PREVIOUS measure's last note.
export function convertSolfaBeatsToNotes(beats, timeSignature, key, voiceId, warnings, carryPitchIn, measureIdx, positionToNoteId) {
  const ts = timeSignature || { beats: 4, beatType: 4 }
  const qbPerSolfaBeat = 4 / ts.beatType
  const qbPerQuarterUnit = qbPerSolfaBeat / QUARTER_UNITS_PER_BEAT

  const notes = []
  let open = null // { pitch: {..}|null, qb: number } | null
  let carryConsumed = false
  // Position key(s) ("measureIdx:beatIdx:eventIdx") that should resolve to
  // whichever Score note `open` eventually becomes once flushed — set
  // when a fresh 'note' event starts a new open span, cleared by rests and
  // by a sustain that only extends an already-open span (a sustain is
  // never itself a new attack, so it's never a valid slur anchor point).
  let openPosKeys = []

  const flush = () => {
    if (!open) return
    const newNotes = notesFromSpan(open.qb, open.pitch, warnings, open.lyric, open.lyrics)
    notes.push(...newNotes)
    if (positionToNoteId && newNotes.length > 0) {
      for (const posKey of openPosKeys) positionToNoteId.set(posKey, newNotes[0].id)
    }
    open = null
    openPosKeys = []
  }

  for (let bi = 0; bi < beats.length; bi++) {
    const events = beats[bi]?.events || []

    // ── Triplet special case ────────────────────────────────────────────
    // A beat filled by exactly 3 events of duration 4/3 (a 'note' followed
    // by two 'sustain's, or occasionally a triplet on a rest) is exactly
    // how the app's own triplet feature encodes a triplet — see
    // exportSolfa.js / solfaStore's insertTriplet(). Handling it as its
    // own case here (rather than letting the generic merge logic treat
    // those fractional durations as one long tied span) keeps a triplet a
    // real Score triplet instead of an approximated chain of tied notes.
    if (events.length === 3 && events.every(e => Math.abs(e.duration - 4 / 3) < 0.01)) {
      flush()
      // Base duration = the Score note value for HALF of this beat's
      // quarter-beat span — 3 of that value at a 3:2 ratio fills the beat
      // exactly (the standard "3 in the time of 2" triplet definition).
      const half = beatsToRest(qbPerSolfaBeat / 2)
      let lastPitch = null
      events.forEach((ev, ei) => {
        let pitch = null
        if (ev.type === 'note' && ev.syllable) {
          pitch = solfaToScorePitch(ev.syllable, ev.octave || 0, key, voiceId)
          lastPitch = pitch
        } else if (ev.type === 'sustain') {
          // Continues whatever pitch the preceding 'note' in this triplet
          // was — this is the "one note held across the whole triplet,
          // just notated as a triplet region" case, distinct from (and
          // just as valid as) three separate triplet pitches.
          pitch = lastPitch
        }
        const tripletNote = {
          id: crypto.randomUUID(),
          isRest: !pitch,
          pitch,
          duration: half.duration, dots: half.dots,
          tuplet: { num: 3, den: 2 },
          lyric: (ev.type === 'note' && ev.lyric) ? ev.lyric : undefined,
          lyrics: (ev.type === 'note' && ev.lyrics) ? ev.lyrics : undefined,
        }
        // Unlike the general merge path, each triplet event maps 1:1 to
        // exactly one Score note — no span-decomposition to worry about —
        // so this can record its own position directly, closing the
        // "slur into a triplet doesn't resolve" gap noted above.
        if (positionToNoteId && measureIdx != null) {
          positionToNoteId.set(`${measureIdx}:${bi}:${ei}`, tripletNote.id)
        }
        notes.push(tripletNote)
      })
      continue
    }

    for (let ei = 0; ei < events.length; ei++) {
      const ev = events[ei]
      const evQb = ev.duration * qbPerQuarterUnit
      const isVeryFirstEvent = notes.length === 0 && !open

      if (ev.type === 'note' && ev.syllable) {
        flush()
        open = { pitch: solfaToScorePitch(ev.syllable, ev.octave || 0, key, voiceId), qb: evQb, lyric: ev.lyric || null, lyrics: ev.lyrics || null }
        openPosKeys = measureIdx != null ? [`${measureIdx}:${bi}:${ei}`] : []
      } else if (ev.type === 'sustain') {
        if (open && open.pitch) {
          open.qb += evQb
        } else if (isVeryFirstEvent && carryPitchIn !== undefined && carryPitchIn !== null) {
          // The barline-crossing case: this measure's very first event is
          // a sustain, and the previous measure ended with something open
          // — continue THAT pitch, starting fresh at this measure's own
          // beat 0 (not carrying over any accumulated duration, since
          // that duration already got flushed into the previous measure).
          open = { pitch: carryPitchIn, qb: evQb }
          // Not tagged with a position — this note's real "attack" position
          // is in the PREVIOUS measure, which already resolved its own
          // position mapping when IT flushed. A slur endpoint landing
          // exactly on this continuation event (rather than the original
          // attack) is a rare edge case that safely just won't resolve.
          openPosKeys = []
          carryConsumed = true
        } else {
          // Genuinely malformed — a sustain with nothing open to continue
          // and no barline carry-over to explain it.
          warnings.push('A held note was missing what it continues from — filled with a rest instead.')
          flush()
          open = { pitch: null, qb: evQb }
          openPosKeys = []
        }
      } else { // 'rest', or anything unrecognized
        if (open && !open.pitch) {
          open.qb += evQb
        } else {
          flush()
          open = { pitch: null, qb: evQb }
          openPosKeys = []
        }
      }
    }
  }

  const endOpenPitch = open ? open.pitch : undefined
  flush()

  return { notes, endOpenPitch, carryConsumed }
}

// ─── Part mapping ───────────────────────────────────────────────────────────

const VOICE_ID_TO_NAME = { s: 'Soprano', a: 'Alto', t: 'Tenor', b: 'Bass', piano: 'Piano', solo: 'Voice' }

// ─── Top-level entry point ─────────────────────────────────────────────────
//
// Returns { score: <staff score>, warnings: string[] }.
export function convertSolfaScoreToStaff(solfaScore) {
  const warnings = []
  const startKey = solfaScore.key || 'C'
  const startKeySig = solfaKeyToKeySignature(startKey)
  const startTs = solfaScore.timeSignature || { beats: 4, beatType: 4 }

  // Instruction (text) bars have no beats and no Staff equivalent — they are
  // skipped (indices stay the Solfa ones, so slur/key lookups still line up).
  const skippedTextBars = (solfaScore.parts?.[0]?.measures || []).filter(isTextBar).length
  if (skippedTextBars) warnings.push(`${skippedTextBars} instruction bar${skippedTextBars === 1 ? '' : 's'} skipped (the Staff app has no text bars).`)

  // Repeats / endings: Solfa bar indices count instruction bars, Staff ones don't.
  const textBefore = (i) => (solfaScore.parts?.[0]?.measures || []).slice(0, i).filter(isTextBar).length
  const toStaffIdx = (i) => i - textBefore(i)
  const mapRange = (o, ks, ke) => {
    const a = toStaffIdx(o[ks])
    const b = toStaffIdx(o[ke] + 1) - 1
    return b >= a ? { ...o, [ks]: a, [ke]: b } : null
  }
  const staffRepeats = (solfaScore.repeats || []).map(r => mapRange(r, 'start', 'end')).filter(Boolean)
  const staffVoltas = (solfaScore.voltas || []).map(v => mapRange(v, 'startMeasure', 'endMeasure')).filter(Boolean)


  const staffScore = {
    id: crypto.randomUUID(),
    title: solfaScore.title || 'Untitled',
    composer: solfaScore.composer || '',
    tempo: solfaScore.tempo || 120,
    dynamics: [], hairpins: [], rehearsalMarks: [], staffTexts: [], barlines: [], octaveLines: [],
    repeats: staffRepeats, voltas: staffVoltas,
    pageSettings: { ...EMPTY_SCORE.pageSettings },
    parts: [],
    ...(Array.isArray(solfaScore.verses) && solfaScore.verses.length ? { verses: portableVerses(solfaScore) } : {}),
  }

  staffScore.parts = (solfaScore.parts || []).map(voicePart => {
    // A part the user added or numbered (Tenor 2) keeps its own name; preset parts use the standard names.
    const voiceId = voiceIdOf(voicePart)
    const name = (voicePart.voice ? voicePart.name : VOICE_ID_TO_NAME[voicePart.id]) || voicePart.name || voicePart.label || 'Voice'
    // Tenor stays a plain treble clef: the Solfa tenor line is already at the octave it is
    // written in, so an 8-below clef would show every note an octave higher.
    const clef = voiceId === 'b' ? 'bass' : 'treble'

    const partMeasures = voicePart.measures || []
    const measures = []
    let carryPitch // undefined = nothing open yet
    // Records which Score note (by id) each sol-fa position
    // ("measureIdx:beatIdx:eventIdx") became, so this part's slurs (see
    // below) can be translated from sol-fa's position-pair shape into
    // Score's own slurStart/slurEnd note flags once conversion is done.
    const positionToNoteId = new Map()
    for (let mi = 0; mi < partMeasures.length; mi++) {
      if (isTextBar(partMeasures[mi])) continue
      const migrated = migrateMeasure(partMeasures[mi])
      const ts = migrated.timeSignature || startTs
      // The key actually in effect AT this measure — not just the score's
      // starting key — so a mid-score modulation (recorded via
      // score.keyChanges, e.g. by the Solfa editor's own native modulation
      // feature, or now by staffToSolfa.js's own conversion — see that
      // file) converts to the RIGHT pitches, not the pre-modulation ones.
      // This was a real correctness bug, not just a missing visual marker
      // the way the equivalent gap in the forward direction was: every
      // measure after a modulation was silently getting the WRONG pitches.
      const key = resolveKeyAt(solfaScore, mi, 0, 0)
      const keySig = solfaKeyToKeySignature(key)
      const { notes, endOpenPitch, carryConsumed } = convertSolfaBeatsToNotes(migrated.beats, ts, key, voiceId, warnings, carryPitch, mi, positionToNoteId)

      // If this measure's first note really did continue a sustain from
      // the previous measure, go back and mark the previous measure's
      // last note as tied forward into this one.
      if (carryConsumed && measures.length > 0) {
        const prevNotes = measures[measures.length - 1].notes
        const lastPrevNote = prevNotes[prevNotes.length - 1]
        if (lastPrevNote) lastPrevNote.tieStart = true
      }
      carryPitch = endOpenPitch

      measures.push({ id: crypto.randomUUID(), timeSignature: ts, keySignature: keySig, notes })
    }

    // Translate this part's sol-fa slurs (score.slurs, position-pair shape
    // — see solfaStore.js's addSlur) into Score's own slurStart/slurEnd
    // note flags, via the position→note-id map just built. Silently skips
    // (rather than warns) a slur whose start or end position didn't
    // resolve to a real note — the rare edge cases that can cause that
    // (documented above: a triplet region, or a position that landed on a
    // cross-barline continuation piece rather than a true attack) are
    // genuinely rare, and a dropped slur is a minor, silent visual
    // difference rather than a correctness problem worth interrupting the
    // user over.
    const noteById = new Map()
    for (const m of measures) for (const n of m.notes) noteById.set(n.id, n)
    for (const slur of (solfaScore.slurs || [])) {
      if (slur.partId !== voicePart.id) continue
      const startId = positionToNoteId.get(`${slur.startMeasure}:${slur.startBeat}:${slur.startEvent}`)
      const endId = positionToNoteId.get(`${slur.endMeasure}:${slur.endBeat}:${slur.endEvent}`)
      const startNote = startId && noteById.get(startId)
      const endNote = endId && noteById.get(endId)
      if (!startNote || !endNote || startNote === endNote) continue
      startNote.slurStart = true
      endNote.slurEnd = true
    }

    // each Solfa voice plays as that voice, not as a piano
    const instrument = { s: 'soprano-voice', a: 'alto-voice', t: 'tenor-voice', b: 'bass-voice', piano: 'piano' }[voiceId] || 'voice'
    return { id: crypto.randomUUID(), name, instrument, clef, measures }
  })

  return { score: staffScore, warnings: [...new Set(warnings)] }
}