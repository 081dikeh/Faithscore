// src/store/scoreStore.js
import { create } from 'zustand'
import { withNoteLyric, splitLyricText, nextVerseNumber } from '../utils/lyricVerses.js'
import { effectiveRepeats } from '../utils/segnoNavigation.js'

// ── Auto-save helpers ─────────────────────────────────────────────────────────
const AUTOSAVE_KEY = 'scoreai_autosave'
const MARKING_KEYS = { dynamic: 'dynamics', hairpin: 'hairpins', octaveLine: 'octaveLines', staffText: 'staffTexts' }

function saveToStorage(score) {
  try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(score)) } catch(e) {}
}
function loadFromStorage() {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch(e) { return null }
}
export function hasSavedScore() { return !!localStorage.getItem(AUTOSAVE_KEY) }
export function clearSavedScore() { localStorage.removeItem(AUTOSAVE_KEY) }

// ── Music theory: enharmonic spelling ───────────────────────────────────────
// Single source of truth for "how should this pitch be written, given the
// active key?" — used by chromatic note entry (shiftPitchHalfStep below) AND
// by the renderer's accidental display logic, so both always agree.
//
// This deliberately does NOT ask "is this a black key?" — a black key can
// legitimately be C#, Db, B##, or Dbb depending on context; spelling comes
// from the key signature, not the piano geometry.

// The correct 7-letter diatonic spelling for every major key signature,
// keyed by keySignature number (-7..7, sharps positive/flats negative).
// Each key uses every letter A–G exactly once, matching real notation
// (e.g. F# major has E#, not F — never two notes sharing a letter).
export const MAJOR_SCALES = {
  0: ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
  1: ['G', 'A', 'B', 'C', 'D', 'E', 'F#'],
  2: ['D', 'E', 'F#', 'G', 'A', 'B', 'C#'],
  3: ['A', 'B', 'C#', 'D', 'E', 'F#', 'G#'],
  4: ['E', 'F#', 'G#', 'A', 'B', 'C#', 'D#'],
  5: ['B', 'C#', 'D#', 'E', 'F#', 'G#', 'A#'],
  6: ['F#', 'G#', 'A#', 'B', 'C#', 'D#', 'E#'],
  7: ['C#', 'D#', 'E#', 'F#', 'G#', 'A#', 'B#'],
  '-1': ['F', 'G', 'A', 'Bb', 'C', 'D', 'E'],
  '-2': ['Bb', 'C', 'D', 'Eb', 'F', 'G', 'A'],
  '-3': ['Eb', 'F', 'G', 'Ab', 'Bb', 'C', 'D'],
  '-4': ['Ab', 'Bb', 'C', 'Db', 'Eb', 'F', 'G'],
  '-5': ['Db', 'Eb', 'F', 'Gb', 'Ab', 'Bb', 'C'],
  '-6': ['Gb', 'Ab', 'Bb', 'Cb', 'Db', 'Eb', 'F'],
  '-7': ['Cb', 'Db', 'Eb', 'Fb', 'Gb', 'Ab', 'Bb'],
}

// Order sharps/flats are added to a key signature (circle of fifths). Used
// to work out which letters a given key signature already alters, so notes
// matching those letters don't need a redundant accidental glyph.
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B']
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F']
export function keySignatureAccidentals(keySignature) {
  const n = keySignature || 0
  const map = {}
  if (n > 0) for (let i = 0; i < Math.min(n, 7); i++) map[SHARP_ORDER[i]] = '#'
  else if (n < 0) for (let i = 0; i < Math.min(-n, 7); i++) map[FLAT_ORDER[i]] = 'b'
  return map
}

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
function parseNoteName(nm) {
  return { step: nm[0], accidental: nm.length > 1 ? nm.slice(1) : null }
}
function noteNameToPc(nm) {
  const { step, accidental } = parseNoteName(nm)
  let pc = LETTER_PC[step]
  if (accidental === '#') pc += 1
  else if (accidental === 'b') pc -= 1
  return ((pc % 12) + 12) % 12
}

// The actual theory engine entry point: given an absolute pitch class
// (0-11) and a key signature, return the correctly-spelled {step, accidental}.
// Diatonic scale tones use their exact scale spelling; chromatic
// (non-diatonic) tones are spelled as a raised neighbor in sharp-side keys
// or a lowered neighbor in flat-side keys — standard engraving convention.
export function spellPitch(pitchClass, keySignature) {
  const pc = ((pitchClass % 12) + 12) % 12
  const scale = MAJOR_SCALES[String(keySignature || 0)] || MAJOR_SCALES['0']

  for (const nm of scale) {
    if (noteNameToPc(nm) === pc) return parseNoteName(nm)
  }

  const isFlatKey = (keySignature || 0) < 0
  if (!isFlatKey) {
    for (const nm of scale) {
      const { step, accidental } = parseNoteName(nm)
      // Skip a scale tone that's already sharped (e.g. F# in A major) —
      // raising it again would need a double-sharp (Fx), which this
      // function doesn't produce. Left unskipped, this silently returned
      // the SAME spelling as the unaltered neighbor (e.g. "F#" again for
      // the pitch a further semitone above real F#), which made repeated
      // chromatic arrow-key presses look "stuck" on heavily-sharped keys —
      // a real, reproducible bug, not just a display quirk.
      if (accidental === '#') continue
      if ((noteNameToPc(nm) + 1) % 12 === pc) {
        return { step, accidental: '#' }
      }
    }
  } else {
    for (const nm of scale) {
      const { step, accidental } = parseNoteName(nm)
      // Same reasoning as above, mirrored for flat keys — skip a scale
      // tone that's already flatted (e.g. Bb in Eb major) rather than
      // needing a double-flat.
      if (accidental === 'b') continue
      if (((noteNameToPc(nm) - 1) + 12) % 12 === pc) {
        return { step, accidental: 'b' }
      }
    }
  }
  // Fallback — either no neighbor was found, or the only neighbor was
  // already altered (skipped above). Spell chromatically using a plain
  // single-accidental table instead of a double-sharp/double-flat —
  // simpler and far more readable for church/choir notation than the
  // theoretically "purer" but visually confusing alternative.
  const SHARP_FALLBACK = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const FLAT_FALLBACK  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
  return parseNoteName((isFlatKey ? FLAT_FALLBACK : SHARP_FALLBACK)[pc])
}

// spellPitch() only returns {step, accidental} — it has no notion of
// octave. But B# and Cb are the one enharmonic pair that crosses the
// octave-number boundary (the boundary sits at B→C, not at any other
// letter pair): B#4 is the SAME pitch as C5, and Cb5 is the SAME pitch as
// B4. A caller that computes "which octave" from a plain pitch-class/12
// formula BEFORE spelling (as both shiftPitchHalfStep below and
// solfaToStaff.js's solfaToScorePitch do) gets that octave number right
// for a 'C'/'B' spelling, but it's off by exactly one octave if spellPitch
// hands back 'B#' or 'Cb' instead — a real bug that showed up as chromatic
// arrow-key presses occasionally jumping a full octave in certain key
// signatures. Centralized here so every caller applies the same
// correction instead of each reimplementing (or missing) it.
export function spellingOctaveDelta(spelled) {
  if (spelled.step === 'B' && spelled.accidental === '#') return -1
  if (spelled.step === 'C' && spelled.accidental === 'b') return 1
  return 0
}

export const DURATION_BEATS = {
  'w': 4, 'h': 2, 'q': 1, '8': 0.5, '16': 0.25, '32': 0.125, '64': 0.0625,
  'wd': 6, 'hd': 3, 'qd': 1.5, '8d': 0.75, '16d': 0.375, '32d': 0.1875,
  // Triplet durations: multiply by 2/3 (3 notes in space of 2)
  'qt': 2/3, '8t': 1/3, '16t': 1/6, 'ht': 4/3,
}

// ── measureCapacity: true quarter-beat capacity of a time signature ─────────
// Raw ts.beats is the count of the DENOMINATOR note-value beats, NOT quarter beats.
// 4/4 → 4 × (4/4) = 4 quarter beats
// 6/8 → 6 × (4/8) = 3 quarter beats  (= 6 eighth notes)
// 9/8 → 9 × (4/8) = 4.5 quarter beats (= 9 eighth notes)
// 12/8→ 12 × (4/8) = 6 quarter beats  (= 12 eighth notes)
export function measureCapacity(ts) {
  if (!ts || !ts.beats || !ts.beatType) return 4
  return ts.beats * (4 / ts.beatType)
}

export function noteDuration(note) {
  // ── Tuplet duration model ────────────────────────────────────────────────
  // A tuplet is defined by a ratio: num notes played in the time of den notes.
  // Example: triplet (3:2) means 3 notes fill the space of 2 of the same value.
  //   → each note duration = base_duration × (den / num)
  //   → quarter triplet: q × (2/3) = 2/3 beat each
  //   → eighth triplet:  8 × (2/3) = 1/3 beat each
  //   → quintuplet (5:4): base × (4/5)
  //
  // Legacy support: note.triplet (boolean) = shorthand for 3:2 ratio
  // Full support:   note.tuplet = { num: 3, den: 2 } for any ratio
  if (note.tuplet) {
    const base = DURATION_BEATS[note.duration] || 1
    return base * (note.tuplet.den / note.tuplet.num)
  }
  if (note.triplet) {
    // Legacy triplet flag — treat as 3:2
    return (DURATION_BEATS[note.duration] || 1) * 2 / 3
  }
  const key = note.duration + (note.dots ? 'd' : '')
  return DURATION_BEATS[key] || DURATION_BEATS[note.duration] || 1
}

// Returns best rest {duration, dots} to fill exactly `beats`
export function beatsToRest(beats) {
  if (beats >= 4)    return { duration: 'w',  dots: 0 }
  if (beats >= 3)    return { duration: 'h',  dots: 1 }
  if (beats >= 2)    return { duration: 'h',  dots: 0 }
  if (beats >= 1.5)  return { duration: 'q',  dots: 1 }
  if (beats >= 1)    return { duration: 'q',  dots: 0 }
  if (beats >= 0.75) return { duration: '8',  dots: 1 }
  if (beats >= 0.5)  return { duration: '8',  dots: 0 }
  if (beats >= 0.375)return { duration: '16', dots: 1 }
  if (beats >= 0.25) return { duration: '16', dots: 0 }
  if (beats >= 0.125) return { duration: '32', dots: 0 }
  return { duration: '64', dots: 0 }
}

// Build a minimal chain of rest notes to fill `beats`
function makeRests(beats, idPrefix) {
  const rests = []
  let rem = beats, i = 0
  while (rem > 0.001) {
    const { duration, dots } = beatsToRest(rem)
    const key = duration + (dots ? 'd' : '')
    const used = DURATION_BEATS[key] || DURATION_BEATS[duration] || 1
    // Always use a unique ID — prefix is kept for debugging but a random suffix
    // ensures no duplicate React keys even when normalizing multiple measures
    const uid = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2)}`
    rests.push({ id: `${idPrefix}_r${i++}_${uid}`, isRest: true, pitch: null, duration, dots })
    rem -= used
  }
  return rests
}

// ── Note placement planning ─────────────────────────────────────────────────
// Decides — WITHOUT changing anything — what putting a note of a given value
// at a given beat would do. The pointer ghost uses it to show whether a spot is
// valid, and dropNoteAtBeat uses the very same answer to commit, so what you
// see is what you get.
//
//   kind 'chord' : a sounding note already starts at that beat → add the pitch
//                  to it (never silently replace it)
//   kind 'note'  : the beat falls inside a rest → the note goes EXACTLY at the
//                  beat, the rest is split around it (before / after) and every
//                  other event in the bar is left untouched
//   ok:false     : inside a sounding note, no room, or outside the bar
const FIT_ORDER = [['w',0],['h',1],['h',0],['q',1],['q',0],['8',1],['8',0],['16',1],['16',0],['32',0],['64',0]]
function largestFit(beats) {
  for (const [d, dot] of FIT_ORDER) {
    const b = DURATION_BEATS[d + (dot ? 'd' : '')]
    if (b <= beats + 0.001) return { duration: d, dots: dot, beats: b }
  }
  return null
}

// A pitch entered by mouse is a plain letter + octave; in a key with sharps or
// flats the note must carry that key's accidental (F in D major is F#), exactly
// like the arrow-key pitch editing already does — otherwise the engraver draws
// a natural sign and the note sounds a semitone off the key. An accidental the
// caller set explicitly is left alone.
export function pitchInKey(pitch, measure) {
  if (!pitch) return pitch
  const acc = pitch.accidental ?? (keySignatureAccidentals(measure?.keySignature ?? 0)[pitch.step] || null)
  return { step: pitch.step, octave: pitch.octave, accidental: acc }
}

export function planPlacement(measure, beat, duration, dots = 0) {
  const EPS = 0.02
  const cap = measureCapacity(measure?.timeSignature)
  if (!measure || beat < -EPS || beat >= cap - EPS) return { ok: false, reason: 'outside' }

  let cursor = 0
  const events = []
  for (const n of measure.notes.filter(x => !x.chordWith)) {
    const d = noteDuration(n)
    events.push({ n, start: cursor, end: cursor + d })
    cursor += d
  }

  const onset = events.find(e => !e.n.isRest && Math.abs(e.start - beat) < EPS)
  if (onset) return { ok: true, kind: 'chord', noteId: onset.n.id, beat: onset.start }

  if (events.some(e => !e.n.isRest && beat > e.start + EPS && beat < e.end - EPS)) {
    return { ok: false, reason: 'occupied' }
  }

  const rest = events.find(e => e.n.isRest && beat >= e.start - EPS && beat < e.end - EPS)
  if (!rest) return { ok: false, reason: 'occupied' }

  const at = Math.abs(beat - rest.start) < EPS ? rest.start : beat
  const avail = rest.end - at
  const key = duration + (dots ? 'd' : '')
  const wanted = DURATION_BEATS[key] ?? DURATION_BEATS[duration] ?? 1
  let use = { duration, dots: dots || 0, beats: wanted }
  let clipped = false
  if (wanted > avail + 0.001) {
    const fit = largestFit(avail)
    if (!fit) return { ok: false, reason: 'no-room' }
    use = fit
    clipped = true
  }
  return {
    ok: true, kind: 'note', restId: rest.n.id, beat: at,
    before: at - rest.start, after: avail - use.beats,
    use, clipped, avail,
  }
}

// CORE: Normalize a measure so notes + rests always fill exactly maxBeats
// - Removes overflow
// - Fills gaps with rests
// - Merges adjacent rests where possible
export function normalizeMeasure(notes, maxBeats) {
  const nonChord = notes.filter(n => !n.chordWith)
  const chords   = notes.filter(n =>  n.chordWith)

  const result = []
  let cursor = 0

  for (const n of nonChord) {
    if (cursor >= maxBeats - 0.001) break

    const dur     = noteDuration(n)
    const allowed = maxBeats - cursor

    if (dur > allowed + 0.001) {
      // Note too long — truncate to fit, mark tieStart so it visually ties to next bar
      const fit    = beatsToRest(allowed)
      const fitDur = DURATION_BEATS[fit.duration + (fit.dots?'d':'')] || DURATION_BEATS[fit.duration] || 1
      if (fitDur > 0.001) {
        result.push({ ...n, duration: fit.duration, dots: fit.dots, tieStart: true })
        cursor += fitDur
      }
      break
    }

    // Keep the note/rest exactly as-is — preserves rest positions between notes
    result.push(n)
    cursor += dur
  }

  // Fill any remaining space with rests
  const remaining = maxBeats - cursor
  if (remaining > 0.001) {
    result.push(...makeRests(remaining, `fill_${cursor}`))
  }

  const finalIds    = new Set(result.map(n => n.id))
  const validChords = chords.filter(c => finalIds.has(c.chordWith))
  return [...result, ...validChords]
}

// Annotate notes with _beatStart for rendering
export function annotateBeats(notes) {
  let cursor = 0
  return notes.filter(n => !n.chordWith).map(n => {
    const annotated = { ...n, _beatStart: cursor }
    cursor += noteDuration(n)
    return annotated
  })
}

// ─── Data helpers ─────────────────────────────────────────────────────────────

// Octave the note-input cursor starts in for each clef.
function defaultOctaveForClef(clef) {
  return clef === 'bass' || clef === 'tenor' ? 3 : 4
}

export function makeEmptyMeasure(timeSig, keySig) {
  const ts = timeSig || { beats: 4, beatType: 4 }
  const ks = keySig ?? 0
  const rests = makeRests(measureCapacity(ts), 'init')
  return {
    id: crypto.randomUUID(),
    timeSignature: ts,
    keySignature: ks,
    notes: rests,
  }
}

function padPartsToCount(parts, count) {
  const ref = parts[0]
  const lastM = ref?.measures[ref.measures.length - 1]
  return parts.map(p => {
    if (p.measures.length >= count) return p
    const extra = Array.from({ length: count - p.measures.length }, () =>
      makeEmptyMeasure(lastM?.timeSignature, lastM?.keySignature)
    )
    return { ...p, measures: [...p.measures, ...extra] }
  })
}

export const EMPTY_SCORE = {
  id: crypto.randomUUID(),
  title: 'Untitled Score',
  composer: '',
  arranger:  '',   // e.g. "Arr. Jane Doe" — printed under the composer line
  copyright: '',   // e.g. "© 2026 Jane Doe. All rights reserved." — footer on every page
  ccli:      '',   // CCLI Song # — footer on every page, alongside copyright
  tempo: 120,
  parts: [
    { id: 'part-treble', name: 'Treble', instrument: 'piano', clef: 'treble', measures: Array.from({ length: 12 }, () => makeEmptyMeasure({ beats: 4, beatType: 4 }, 0)) },
    { id: 'part-bass',   name: 'Bass',   instrument: 'piano', clef: 'bass',   measures: Array.from({ length: 12 }, () => makeEmptyMeasure({ beats: 4, beatType: 4 }, 0)) },
  ],
  // Score-level markings (not attached to parts)
  // Each: { id, type, partId, measureIndex, beat, value/text }
  dynamics:         [],   // { id, partId, measureIndex, beat, value } e.g. value:'mf'
  hairpins:         [],   // { id, partId, startMeasure, startBeat, endMeasure, endBeat, type:'cresc'|'decresc' }
  rehearsalMarks:   [],   // { id, measureIndex, text } e.g. text:'A'
  staffTexts:       [],   // { id, partId, measureIndex, beat, text }
  repeats:          [],   // { id, start, end }  |: bar start ... :| bar end
  voltas:           [],   // { id, startMeasure, endMeasure, numbers:[1], label }  1st/2nd-time brackets
  barlines:         [],   // { id, measureIndex, type: 'double'|'final'|'repeat-start'|'repeat-end'|'repeat-both' }
  octaveLines:      [],   // { id, partId, startMeasure, endMeasure, type: '8va'|'8vb' }
  // Print/page layout — read by printScore() in utils/exportScore.js.
  pageSettings: {
    size: 'A4',              // 'A4' | 'Letter' | 'Legal' | 'A5'
    marginTop: 8, marginBottom: 8, marginSide: 14, // mm
  },
  // Mixed notation — shows the sung tonic sol-fa syllable above each note
  // in the staff view, the way real printed choir scores in this
  // tradition already do (sol-fa line above the staff, notation, lyrics
  // below). Purely a display overlay — doesn't touch the underlying note
  // data, just annotates it at render time using the same pitch→syllable
  // math staffToSolfa.js already uses for actual conversion.
  showSolfaAbove: false,
}

export const PAGE_SIZES_MM = {
  A4:     { w: 210,   h: 297   },
  Letter: { w: 215.9, h: 279.4 },
  Legal:  { w: 215.9, h: 355.6 },
  A5:     { w: 148,   h: 210   },
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const useScoreStore = create((set, get) => ({
  score: (() => {
    const saved = loadFromStorage()
    if (!saved) return EMPTY_SCORE

    // ── Migration: rebuild measure rests using correct measureCapacity ──
    // Old saves used raw ts.beats as capacity (e.g. 12 for 12/8) instead of
    // ts.beats*(4/ts.beatType) (= 6 for 12/8). This caused measures to have
    // 8 rest slots instead of 12 for 12/8, 8 instead of 9 for 9/8, etc.
    // We fix this on load by rebuilding rest slots from correct capacity.
    const migratedParts = (saved.parts || []).map(part => ({
      ...part,
      measures: (part.measures || []).map(measure => {
        const ts  = measure.timeSignature || { beats:4, beatType:4 }
        const cap = ts.beats * (4 / ts.beatType)  // correct capacity
        const notes = measure.notes || []
        // Keep real (non-rest) notes that fit within correct capacity
        const realNotes = notes.filter(n => !n.isRest)
        const keptNotes = []
        let cursor = 0
        for (const n of realNotes) {
          const key = n.duration + (n.dots ? 'd' : '')
          const dur = DURATION_BEATS[key] || DURATION_BEATS[n.duration] || 1
          if (cursor + dur > cap + 0.001) break
          keptNotes.push(n)
          cursor += dur
        }
        // Rebuild rest slots from scratch with correct remaining capacity
        const rem = cap - cursor
        const freshRests = rem > 0.001 ? makeRests(rem, 'mig') : []
        return { ...measure, notes: [...keptNotes, ...freshRests] }
      })
    }))

    return {
      dynamics: [], hairpins: [], rehearsalMarks: [], staffTexts: [], barlines: [], repeats: [], voltas: [], octaveLines: [],
      ...saved,
      pageSettings: { ...EMPTY_SCORE.pageSettings, ...(saved.pageSettings || {}) },
      showSolfaAbove: saved.showSolfaAbove ?? false,
      parts: migratedParts,
    }
  })(),

  // ── Undo / Redo history ────────────────────────────────────────────────
  _undoStack: [],   // array of score snapshots (max 50)
  _redoStack: [],

  // ── Clipboard ─────────────────────────────────────────────────────────
  clipboard: null,  // { notes, timeSignature } of copied measure

  // ── Multi-select ──────────────────────────────────────────────────────
  selectedMeasureRange: null,  // { start, end } column indices

  // ── Zoom ──────────────────────────────────────────────────────────────
  zoom: 0.8,        // default 80%

  selectedPartId: 'part-treble',
  selectedMeasureIndex: null,
  selectedNoteId: null,   // can be a real note OR a rest note id
  selectedMarking: null,  // { kind: 'dynamic'|'hairpin'|'staffText'|'octaveLine'|'rehearsalMark', id }
  showPlacementDebug: false,  // diagnostic overlay of the marking placement engine

  inputMode: 'select',
  selectedDuration: 'q',
  selectedDots: 0,
  selectedOctave: 4,
  selectedNote: { step: 'C', accidental: null, label: 'C' },
  chordMode: false,

  // ── Playback state ──────────────────────────────────────────────────────
  isPlaying:    false,    // true while Tone.js transport is running
  playbackBeat: null,     // fractional beat position (null = stopped/not started)

  setTitle: (t) => set(s => ({ score: { ...s.score, title: t } })),
  setCloudId: (id) => set(s => ({ score: { ...s.score, _cloudId: id } })),
  setComposer:  (c) => set(s => ({ score: { ...s.score, composer: c } })),
  setSubtitle:  (t) => set(s => ({ score: { ...s.score, subtitle: t } })),
  setLyricist:  (t) => set(s => ({ score: { ...s.score, lyricist: t } })),
  setArranger:  (a) => set(s => ({ score: { ...s.score, arranger: a } })),
  setCopyright: (c) => set(s => ({ score: { ...s.score, copyright: c } })),
  setCcli:      (c) => set(s => ({ score: { ...s.score, ccli: c } })),

  // ── Verses ───────────────────────────────────────────────────────────────
  // See utils/lyricVerses.js for the data model. Verse 1 lives in note.lyric,
  // verses 2+ in note.lyrics[n]; score.verses holds each verse's settings
  // (placement, which voices) and the text of "below the score" verses.

  // Which verse the Lyric box / 'L' shortcut writes to (transient, not saved).
  activeLyricVerse: 1,
  setActiveLyricVerse: (n) => set({ activeLyricVerse: n }),

  addVerse: (label) => {
    get()._snapshot()
    const number = nextVerseNumber(get().score)
    const score = { ...get().score, verses: [
      ...(get().score.verses || []),
      { number, tag: `${number}.`, label: label || `Verse ${number}`, placement: 'inline', voices: 'auto', text: '' },
    ] }
    saveToStorage(score)
    set({ score, activeLyricVerse: number })
    return number
  },

  // Create-or-update a verse's settings (verse 1 has no entry until changed).
  // Live text edits pass snapshot=false so typing isn't one undo step per key.
  setVerseProps: (number, patch, snapshot = true) => {
    if (snapshot) get()._snapshot()
    const cur = get().score
    const verses = cur.verses || []
    const base = { number, tag: `${number}.`, label: `Verse ${number}`, placement: 'inline', voices: 'auto', text: '' }
    const next = verses.some(v => v.number === number)
      ? verses.map(v => v.number === number ? { ...v, ...patch } : v)
      : [...verses, { ...base, ...patch }]
    const score = { ...cur, verses: next }
    saveToStorage(score)
    set({ score })
  },

  // Removing a verse also removes the syllables typed under notes for it.
  removeVerse: (number) => {
    if (number === 1) return
    get()._snapshot()
    const cur = get().score
    const score = {
      ...cur,
      verses: (cur.verses || []).filter(v => v.number !== number),
      parts: cur.parts.map(p => ({ ...p, measures: p.measures.map(m => ({
        ...m, notes: m.notes.map(n => (n.lyrics && n.lyrics[number]) ? withNoteLyric(n, number, '') : n),
      })) })),
    }
    saveToStorage(score)
    set(s => ({ score, activeLyricVerse: s.activeLyricVerse === number ? 1 : s.activeLyricVerse }))
  },

  // Spread typed lyrics over the NOTES of one or more voices, one syllable per
  // note from `fromMeasure` on. Rests, chord companions and notes that are the
  // far end of a tie get no syllable (a tie is one sung note). Whatever the
  // verse already had from that point is replaced, so running it twice gives
  // the same result.
  fillVerseFromText: (partIds, verse, text, fromMeasure = 0) => {
    const ids = Array.isArray(partIds) ? partIds : [partIds]
    const tokens = splitLyricText(text)
    get()._snapshot()
    const cur = get().score
    const score = { ...cur, parts: cur.parts.map(p => {
      if (!ids.includes(p.id)) return p
      let k = 0
      let afterTie = false
      const measures = p.measures.map((m, mi) => {
        if (mi < fromMeasure) return m
        const notes = m.notes.map(n => {
          if (n.chordWith) return n
          if (n.isRest) { afterTie = false; return n }
          if (afterTie) { afterTie = !!n.tieStart; return n }
          afterTie = !!n.tieStart
          const tok = k < tokens.length ? tokens[k] : ''
          k++
          return withNoteLyric(n, verse, tok)
        })
        return { ...m, notes }
      })
      return { ...p, measures }
    }) }
    saveToStorage(score)
    set({ score })
  },

  // A transient (non-persisted) callback the currently-mounted lyric
  // <input> registers itself under, so the global keyboard handler (App.jsx,
  // the 'L' shortcut) can focus THAT actual input on demand without either
  // component needing a direct reference to the other's DOM. NoteEditor
  // registers this on mount and clears it on unmount.
  _lyricInputFocuser: null,
  registerLyricInputFocuser: (fn) => set({ _lyricInputFocuser: fn }),
  setCopyright: (t) => set(s => ({ score: { ...s.score, copyright: t } })),

  setPartClef: (partId, clef) => set(s => ({
    score: { ...s.score, parts: s.score.parts.map(p =>
      p.id === partId ? { ...p, clef } : p
    )}
  })),

  // Mixer settings for a part ({ volume 0-100, pan -100..100, mute, solo, reverb 0-100 }) —
  // saved with the score. Not an undo step: moving a fader isn't an edit of the music.
  setPartMix: (partId, patch) => {
    set(s => ({
      score: { ...s.score, parts: s.score.parts.map(p =>
        p.id === partId ? { ...p, mix: { ...(p.mix || {}), ...patch } } : p
      )}
    }))
  },

  setPartInstrument: (partId, instrument) => set(s => ({
    score: { ...s.score, parts: s.score.parts.map(p =>
      p.id === partId ? { ...p, instrument } : p
    )}
  })),
  setTempo: (t) => set(s => ({ score: { ...s.score, tempo: t } })),
  setInputMode: (m) => set({ inputMode: m }),
  setDuration: (d) => set({ selectedDuration: d }),
  setSelectedDots: (d) => set({ selectedDots: d }),
  setSelectedOctave: (o) => set({ selectedOctave: o }),
  setSelectedNote: (n) => set({ selectedNote: n }),
  setChordMode: (v) => set({ chordMode: v }),

  setIsPlaying:    (v)    => set({ isPlaying: v }),

  setZoom: (z) => set({ zoom: Math.max(0.5, Math.min(2.0, z)) }),
  // autoLayout=true (default): bars-per-line is computed dynamically from
  // available width + measure content, MuseScore-style — measuresPerLine is
  // ignored. autoLayout=false: measuresPerLine is used as a fixed count.
  autoLayout: true,
  measuresPerLine: 4,
  staffSize: 10,
  setAutoLayout: (v) => set({ autoLayout: !!v }),
  setMeasuresPerLine: (v) => set({ measuresPerLine: Math.max(1, Math.min(16, Math.round(v))) }),
  setStaffSize: (v) => set({ staffSize: Math.max(6, Math.min(20, v)) }),
  setPageSettings: (patch) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, pageSettings: { ...(s.score.pageSettings||EMPTY_SCORE.pageSettings), ...patch } } }))
  },
  toggleSolfaAbove: () => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, showSolfaAbove: !s.score.showSolfaAbove } }))
  },

  // ── Unsaved-changes tracking ────────────────────────────────────────────
  isDirty: false,
  markSaved: () => set({ isDirty: false }),

  // ── Snapshot (call before any mutation that should be undoable) ────────
  _snapshot: () => {
    const { score, _undoStack } = get()
    const stack = [..._undoStack, JSON.parse(JSON.stringify(score))]
    set({ _undoStack: stack.slice(-50), _redoStack: [], isDirty: true })
  },

  undo: () => {
    const { _undoStack, _redoStack, score } = get()
    if (_undoStack.length === 0) return
    const prev = _undoStack[_undoStack.length - 1]
    set({
      score: prev,
      _undoStack: _undoStack.slice(0, -1),
      _redoStack: [JSON.parse(JSON.stringify(score)), ..._redoStack].slice(0, 50),
      selectedNoteId: null,
      isDirty: true,
    })
    saveToStorage(prev)
  },

  redo: () => {
    const { _undoStack, _redoStack, score } = get()
    if (_redoStack.length === 0) return
    const next = _redoStack[0]
    set({
      score: next,
      _undoStack: [..._undoStack, JSON.parse(JSON.stringify(score))].slice(-50),
      _redoStack: _redoStack.slice(1),
      selectedNoteId: null,
      isDirty: true,
    })
    saveToStorage(next)
  },

  // ── Copy / Paste ───────────────────────────────────────────────────────
  copyMeasure: (partId, measureIndex) => {
    const part    = get().score.parts.find(p => p.id === partId)
    const measure = part?.measures[measureIndex]
    if (!measure) return
    set({ clipboard: JSON.parse(JSON.stringify(measure)) })
  },

  copyMeasureRange: (startCol, endCol) => {
    // Copy all parts for all columns in range
    const { score } = get()
    const cols = []
    for (let c = startCol; c <= endCol; c++) {
      cols.push(score.parts.map(p => JSON.parse(JSON.stringify(p.measures[c] || null))))
    }
    set({ clipboard: { type: 'range', cols, partCount: score.parts.length } })
  },

  pasteMeasure: (partId, measureIndex) => {
    const { clipboard } = get()
    if (!clipboard) return
    get()._snapshot()
    if (clipboard.type === 'range') {
      clipboard.cols.forEach((partMeasures, ci) => {
        get().score.parts.forEach((p, pi) => {
          const m = partMeasures[pi]
          if (!m) return
          const newM = { ...JSON.parse(JSON.stringify(m)), id: crypto.randomUUID() }
          get()._applyToMeasure(p.id, measureIndex + ci, () => newM.notes)
        })
      })
    } else {
      // Single measure paste — regen IDs to avoid duplicates
      const newNotes = clipboard.notes.map(n => ({ ...n, id: crypto.randomUUID(),
        chordWith: n.chordWith ? undefined : undefined }))
      get()._applyToMeasure(partId, measureIndex, () => newNotes)
    }
    saveToStorage(get().score)
  },

  // ── Multi-measure selection ────────────────────────────────────────────
  setMeasureRange: (start, end) => set({
    selectedMeasureRange: start === null ? null : { start, end: end ?? start }
  }),

  extendMeasureRange: (colIndex) => {
    const { selectedMeasureRange, selectedMeasureIndex } = get()
    const base = selectedMeasureRange?.start ?? selectedMeasureIndex ?? colIndex
    const start = Math.min(base, colIndex)
    const end   = Math.max(base, colIndex)
    set({ selectedMeasureRange: { start, end } })
  },

  // ── Transpose ──────────────────────────────────────────────────────────
  transposeSelection: (semitones) => {
    // Transpose = shift the KEY SIGNATURE by semitones, not individual note pitches.
    // The circle of fifths maps semitone shifts to key signature accidental counts:
    //   +1 semitone = +7 sharps (mod 12, wrapping through flats)
    // We use a direct semitone → key number lookup instead:
    //   key number: 0=C, 1=G(1#), 2=D(2#), ... -1=F(1b), -2=Bb(2b), etc.
    // The standard mapping of chromatic semitone offset to key sig number:
    const SEMITONE_TO_KEY = {
      0: 0,   // C
      1: 7,   // Db → use 7 flats (Cb) or treat as C# (7 sharps) — use flats: -5 = Db
      2: 2,   // D
      3: -3,  // Eb
      4: 4,   // E
      5: -1,  // F
      6: 6,   // F# / Gb (use sharps)
      7: 1,   // G
      8: -4,  // Ab
      9: 3,   // A
      10: -2, // Bb
      11: 5,  // B
    }
    // Reverse lookup: key number → semitone offset
    const KEY_TO_SEMITONE = Object.fromEntries(
      Object.entries(SEMITONE_TO_KEY).map(([s, k]) => [k, Number(s)])
    )

    get()._snapshot()
    const { score } = get()

    // Get current key from first measure of first part
    const currentKey = score.parts[0]?.measures[0]?.keySignature ?? 0
    const currentSemitone = KEY_TO_SEMITONE[currentKey] ?? 0
    const newSemitone = ((currentSemitone + semitones) % 12 + 12) % 12
    const newKey = SEMITONE_TO_KEY[newSemitone] ?? 0

    // Apply new key signature to ALL measures of ALL parts
    set(s => ({
      score: {
        ...s.score,
        parts: s.score.parts.map(p => ({
          ...p,
          measures: p.measures.map(m => ({ ...m, keySignature: newKey })),
        })),
      },
    }))
    saveToStorage(get().score)
  },

  // ── Ties ──────────────────────────────────────────────────────────────
  // A tie links a note to the next note of the same pitch.
  toggleTie: () => {
    const { selectedNoteId, selectedPartId, selectedMeasureIndex, score } = get()
    if (!selectedNoteId) return
    const part    = score.parts.find(p => p.id === selectedPartId)
    const measure = part?.measures[selectedMeasureIndex]
    const note    = measure?.notes.find(n => n.id === selectedNoteId)
    if (!note || note.isRest) return
    get()._snapshot()

    const turningOn = !note.tieStart
    // Toggle tieStart on the selected note
    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, notes =>
      notes.map(n => n.id === selectedNoteId ? { ...n, tieStart: turningOn } : n)
    )

    // If turning ON: check if same-pitch note already follows in this bar
    if (turningOn && note.pitch) {
      const nonChord  = measure.notes.filter(n => !n.chordWith)
      const noteIdx   = nonChord.findIndex(n => n.id === selectedNoteId)
      const sameAfter = nonChord.slice(noteIdx + 1).find(n =>
        !n.isRest &&
        n.pitch?.step   === note.pitch.step &&
        n.pitch?.octave === note.pitch.octave
      )
      // No same-pitch note in this bar → insert continuation in next bar
      if (!sameAfter) {
        const nextIdx = selectedMeasureIndex + 1
        const nextM   = part?.measures[nextIdx]
        if (nextM) {
          const firstRest = nextM.notes.find(n => n.isRest)
          if (firstRest) {
            const restBeats = noteDuration(firstRest)
            const fitBts    = Math.min(noteDuration(note), restBeats)
            const fitDur    = beatsToRest(fitBts)
            const fitActual = DURATION_BEATS[fitDur.duration+(fitDur.dots?'d':'')] || DURATION_BEATS[fitDur.duration] || 1
            const contId    = crypto.randomUUID()
            get()._applyToMeasure(selectedPartId, nextIdx, (notes) => {
              const idx      = notes.findIndex(n => n.id === firstRest.id)
              const leftover = restBeats - fitActual
              const cont     = { id: contId, isRest: false, pitch: note.pitch,
                duration: fitDur.duration, dots: fitDur.dots }
              const leftovers = leftover > 0.001 ? makeRests(leftover, `tie_${contId}`) : []
              return [...notes.slice(0, idx), cont, ...leftovers, ...notes.slice(idx + 1)]
            }, true)
          }
        }
      }
    }
    saveToStorage(get().score)
  },

  // ── Slurs ─────────────────────────────────────────────────────────────
  // ── toggleSlurStart (S key) ─────────────────────────────────────────────────
  // MuseScore-style slur: press S on a note to begin a slur.
  // The arc immediately connects to the NEXT real note (visible right away).
  // Press S again on the same note to remove the slur.
  // Press E on any later note to explicitly set the slur end there.
  toggleSlurStart: () => {
    const { selectedNoteId, selectedPartId, selectedMeasureIndex, score } = get()
    if (!selectedNoteId) return
    const part    = score.parts.find(p => p.id === selectedPartId)
    const measure = part?.measures[selectedMeasureIndex]
    const note    = measure?.notes.find(n => n.id === selectedNoteId)
    if (!note) return
    get()._snapshot()

    const turningOn = !note.slurStart

    if (turningOn) {
      // Mark slurStart on this note
      get()._applyToMeasure(selectedPartId, selectedMeasureIndex, notes =>
        notes.map(n => n.id === selectedNoteId
          ? { ...n, slurStart: true, slurEnd: false } : n)
      )
      // Clear any previous slurEnd marks on earlier notes in this bar
      // (so only one slur group is active at a time in this measure)
    } else {
      // Remove slurStart from this note; also clear slurEnd from any note after it
      get()._applyToMeasure(selectedPartId, selectedMeasureIndex, notes => {
        const noteIdx = notes.findIndex(n => n.id === selectedNoteId)
        return notes.map((n, i) => {
          if (n.id === selectedNoteId) return { ...n, slurStart: false }
          if (i > noteIdx && n.slurEnd)  return { ...n, slurEnd: false }
          return n
        })
      })
    }
    saveToStorage(get().score)
  },

  // ── toggleSlurEnd (E key) ────────────────────────────────────────────────────
  // Press E on any note to explicitly mark it as the slur endpoint.
  // This overrides the default "connect to next note" behaviour.
  // Press E again to remove the slur end mark.
  toggleSlurEnd: () => {
    const { selectedNoteId, selectedPartId, selectedMeasureIndex, score } = get()
    if (!selectedNoteId) return
    const note = score.parts.find(p => p.id === selectedPartId)
      ?.measures[selectedMeasureIndex]?.notes.find(n => n.id === selectedNoteId)
    if (!note) return
    get()._snapshot()
    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, notes =>
      notes.map(n => n.id === selectedNoteId
        ? { ...n, slurEnd: !n.slurEnd, slurStart: false } : n)
    )
    saveToStorage(get().score)
  },
  setPlaybackBeat: (beat) => set({ playbackBeat: beat }),

  getDefaultOctaveForPart: (partId) => {
    const part = get().score.parts.find(p => p.id === partId)
    return defaultOctaveForClef(part?.clef)
  },

  // ── Selection ──────────────────────────────────────────────────────────────

  selectMeasure: (partId, measureIndex) => {
    const part = get().score.parts.find(p => p.id === partId)
    set({
      selectedPartId: partId,
      selectedMeasureIndex: measureIndex,
      selectedNoteId: null,
      selectedMarking: null,
      selectedOctave: defaultOctaveForClef(part?.clef),
    })
  },

  // Select any note or rest by id
  selectNote: (noteId, partId, measureIndex) => {
    const part = get().score.parts.find(p => p.id === partId)
    const note = part?.measures[measureIndex]?.notes.find(n => n.id === noteId)
    if (!note) return
    set({
      selectedNoteId: noteId,
      selectedPartId: partId,
      selectedMeasureIndex: measureIndex,
      selectedMarking: null,
      // Sync toolbar to match selected note
      selectedDuration: note.duration,
      selectedDots: note.dots || 0,
    })
  },

  clearNoteSelection: () => set({ selectedNoteId: null }),
  clearSelection: () => set({ selectedNoteId: null, selectedMeasureIndex: null }),

  getSelectedNote: () => {
    const { score, selectedNoteId, selectedPartId, selectedMeasureIndex } = get()
    const part = score.parts.find(p => p.id === selectedPartId)
    return part?.measures[selectedMeasureIndex]?.notes.find(n => n.id === selectedNoteId) || null
  },

  // ── Global settings ────────────────────────────────────────────────────────

  // DEPRECATED: applies to every measure, in every part, across the whole
  // score. Kept only so any leftover call sites don't crash — new UI uses
  // setKeySignatureFrom() below, which inserts a change (modulation)
  // starting at a given measure and lets it run until the next explicit
  // change (or the end of the score), matching how notation software
  // treats key signatures: a per-measure event, not a global setting.
  setGlobalKeySignature: (keySignature) => set(s => ({
    score: { ...s.score, parts: s.score.parts.map(p => ({ ...p, measures: p.measures.map(m => ({ ...m, keySignature })) })) },
  })),

  // Inserts a key-signature change (modulation) starting at `measureIndex`,
  // in effect until the next measure that already has its own explicit
  // key change (or the end of the score). Measures before `measureIndex`
  // are untouched. Unlike time signature, this never rewrites notes —
  // per standard notation practice, a key change only affects how
  // accidentals/spelling are read from here on, not the pitches already
  // written (that's a separate, explicit "Transpose Score" action).
  setKeySignatureFrom: (measureIndex, keySignature) => {
    set(s => {
      const ref = s.score.parts[0]?.measures || []
      let endIdx = ref.length
      for (let i = measureIndex + 1; i < ref.length; i++) {
        if (ref[i]?.keySigChange) { endIdx = i; break }
      }
      return {
        score: {
          ...s.score,
          parts: s.score.parts.map(p => ({
            ...p,
            measures: p.measures.map((m, mIdx) => {
              if (mIdx < measureIndex || mIdx >= endIdx) return m
              return { ...m, keySignature, keySigChange: mIdx === measureIndex }
            }),
          })),
        },
      }
    })
  },

  // DEPRECATED: applies to every measure, in every part, across the whole
  // score. Kept only so any leftover call sites don't crash — new UI uses
  // setTimeSignatureFrom() below, which inserts a change starting at a
  // given measure and lets it run until the next explicit change (or the
  // end of the score), matching how notation software actually treats
  // time signatures: a per-measure event, not a global setting.
  setGlobalTimeSignature: (beatsOrObj, beatType) => {
    // Accept either setGlobalTimeSignature({beats,beatType}) or setGlobalTimeSignature(beats, beatType)
    const ts = (typeof beatsOrObj === 'object' && beatsOrObj !== null)
      ? beatsOrObj
      : { beats: beatsOrObj, beatType }
    if (!ts.beats || !ts.beatType) return
    set(s => ({
      score: {
        ...s.score,
        parts: s.score.parts.map(p => ({
          ...p,
          measures: p.measures.map((m, mIdx) => {
            const cap = measureCapacity(ts)
            // Keep real notes, truncate if they overflow new capacity.
            // Rebuild rest slots from scratch with fresh IDs so React
            // doesn't reuse stale keys from the old time signature.
            const realNotes = m.notes.filter(n => !n.isRest)
            const keptNotes = []
            let cursor = 0
            for (const n of realNotes) {
              const dur = noteDuration(n)
              if (cursor + dur > cap + 0.001) break
              keptNotes.push(n)
              cursor += dur
            }
            const remaining = cap - cursor
            const freshRests = remaining > 0.001
              ? makeRests(remaining, 'ts_' + ts.beats + '_' + ts.beatType + '_m' + mIdx)
              : []
            return {
              ...m,
              timeSignature: ts,
              notes: [...keptNotes, ...freshRests],
            }
          }),
        })),
      },
    }))
  },

  // Inserts/replaces a time signature starting at `measureIndex`, in effect
  // until the next measure that already has its own explicit change (or
  // the end of the score) — like inserting a time-signature change in
  // notation software. Measures before `measureIndex` are untouched.
  setTimeSignatureFrom: (measureIndex, beatsOrObj, beatType) => {
    const ts = (typeof beatsOrObj === 'object' && beatsOrObj !== null)
      ? beatsOrObj
      : { beats: beatsOrObj, beatType }
    if (!ts.beats || !ts.beatType) return
    set(s => {
      const ref = s.score.parts[0]?.measures || []
      // Section runs up to (not including) the next measure that's
      // already an explicit change point, or to the end of the score.
      let endIdx = ref.length
      for (let i = measureIndex + 1; i < ref.length; i++) {
        if (ref[i]?.timeSigChange) { endIdx = i; break }
      }
      const cap = measureCapacity(ts)
      return {
        score: {
          ...s.score,
          parts: s.score.parts.map(p => ({
            ...p,
            measures: p.measures.map((m, mIdx) => {
              if (mIdx < measureIndex || mIdx >= endIdx) return m
              const realNotes = m.notes.filter(n => !n.isRest)
              const keptNotes = []
              let cursor = 0
              for (const n of realNotes) {
                const dur = noteDuration(n)
                if (cursor + dur > cap + 0.001) break
                keptNotes.push(n)
                cursor += dur
              }
              const remaining = cap - cursor
              const freshRests = remaining > 0.001
                ? makeRests(remaining, 'ts_' + ts.beats + '_' + ts.beatType + '_m' + mIdx)
                : []
              return {
                ...m,
                timeSignature: ts,
                timeSigChange: mIdx === measureIndex,
                notes: [...keptNotes, ...freshRests],
              }
            }),
          })),
        },
      }
    })
  },

  // ── Core note mutation: always normalizes after every change ───────────────

  _applyToMeasure: (partId, measureIndex, fn, skipNormalize = false) => {
    set(s => {
      const part = s.score.parts.find(p => p.id === partId)
      const measure = part?.measures[measureIndex]
      if (!measure) return s
      const newNotes = fn(measure.notes, measureCapacity(measure.timeSignature))
      const normalized = skipNormalize
        ? newNotes
        : normalizeMeasure(newNotes, measureCapacity(measure.timeSignature))
      const newScore = {
        ...s.score,
        parts: s.score.parts.map(p => p.id !== partId ? p : {
          ...p,
          measures: p.measures.map((m, i) => i !== measureIndex ? m : { ...m, notes: normalized }),
        }),
      }
      // Auto-save on every mutation
      saveToStorage(newScore)
      return { score: newScore }
    })
  },

  // ── Place a note at a selected rest position ───────────────────────────────
  // When user selects a rest then presses a note key or clicks chromatic
  fillSelectedRest: (pitch) => {
    get()._snapshot()
    const { selectedNoteId, selectedPartId, selectedMeasureIndex, selectedDuration, selectedDots } = get()
    if (!selectedNoteId || selectedMeasureIndex === null) return

    const part = get().score.parts.find(p => p.id === selectedPartId)
    const note = part?.measures[selectedMeasureIndex]?.notes.find(n => n.id === selectedNoteId)
    if (!note?.isRest) return

    // ── Triplet rest: replace in-place preserving triplet structure ───────────
    // Triplet notes must not be resized or moved — only the pitch changes.
    if (note.triplet) {
      const filled = { ...note, isRest: false, pitch }
      get()._applyToMeasure(selectedPartId, selectedMeasureIndex,
        notes => notes.map(n => n.id === selectedNoteId ? filled : n),
        true   // skipNormalize — triplet structure is fixed
      )
      // Auto-advance to the next triplet slot in the group
      const measure  = part.measures[selectedMeasureIndex]
      const nonChord = measure.notes.filter(n => !n.chordWith)
      const curIdx   = nonChord.findIndex(n => n.id === selectedNoteId)
      const nextTriplet = nonChord.find((n, i) =>
        i > curIdx && n.triplet && n.tripletGroupId === note.tripletGroupId && n.isRest
      )
      set({ selectedNoteId: nextTriplet ? nextTriplet.id : filled.id })
      saveToStorage(get().score)
      return
    }

    const restBeats = noteDuration(note)
    const newDurKey = selectedDuration + (selectedDots ? 'd' : '')
    const newBeats  = DURATION_BEATS[newDurKey] || DURATION_BEATS[selectedDuration] || 1

    if (newBeats > restBeats + 0.001) {
      // Can't fit — try to use the rest's own duration instead
      const fit = beatsToRest(restBeats)
      // Use the whole rest slot
      const newNote = {
        ...note,
        isRest: false,
        pitch,
        duration: fit.duration,
        dots: fit.dots,
      }
      get()._replaceNote(selectedNoteId, selectedPartId, selectedMeasureIndex, newNote)
      return
    }

    // Replace the rest: new note + leftover rest
    const newNoteObj = {
      id: note.id,
      isRest: false,
      pitch,
      duration: selectedDuration,
      dots: selectedDots || 0,
    }

    const leftover = restBeats - newBeats
    // skipNormalize=true: the leftover rest must stay RIGHT AFTER the new note,
    // not be moved to the end of the bar by normalizeMeasure
    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) => {
      const idx = notes.findIndex(n => n.id === selectedNoteId)
      if (idx === -1) return notes
      const before    = notes.slice(0, idx)
      const after     = notes.slice(idx + 1)
      const leftovers = leftover > 0.001 ? makeRests(leftover, `after_${note.id}`) : []
      return [...before, newNoteObj, ...leftovers, ...after]
    }, true) // <-- skipNormalize

    set({ selectedNoteId: newNoteObj.id })
  },

  // Replace a specific note in-place (used internally)
  _replaceNote: (noteId, partId, measureIndex, newNote) => {
    get()._applyToMeasure(partId, measureIndex, (notes) =>
      notes.map(n => n.id === noteId ? newNote : n)
    )
    set({ selectedNoteId: newNote.id })
  },

  // ── Change duration of selected note/rest ──────────────────────────────────
  // This is the key feature: resize any note or rest
  changeSelectedDuration: (newDuration, newDots) => {
    const { selectedNoteId, selectedPartId, selectedMeasureIndex } = get()
    if (!selectedNoteId || selectedMeasureIndex === null) return

    const part = get().score.parts.find(p => p.id === selectedPartId)
    const measure = part?.measures[selectedMeasureIndex]
    if (!measure) return

    const note = measure.notes.find(n => n.id === selectedNoteId)
    if (!note) return

    const newKey   = newDuration + (newDots ? 'd' : '')
    const newBeats = DURATION_BEATS[newKey] || DURATION_BEATS[newDuration] || 1

    // CRITICAL FIX: Only count real NOTES (non-rests) as occupied beats.
    // Rests are free space — if we counted them, a note could never grow
    // back after being shrunk (e.g. whole → quarter → whole would be blocked).
    // normalizeMeasure will automatically absorb or recreate rests around
    // the resized note to keep the measure exactly full.
    const otherRealNotes = measure.notes.filter(n =>
      !n.chordWith && !n.isRest && n.id !== selectedNoteId
    )
    const othersBeats = otherRealNotes.reduce((sum, n) => sum + noteDuration(n), 0)
    const available = measureCapacity(measure.timeSignature) - othersBeats

    if (newBeats > available + 0.001) {
      // Note overflows the bar.
      // Step 1: fit what we can into this bar (with tieStart so VexFlow draws the tie)
      const fit      = beatsToRest(available)
      const fitKey   = fit.duration + (fit.dots ? 'd' : '')
      const fitBeats = DURATION_BEATS[fitKey] || DURATION_BEATS[fit.duration] || 1
      if (fitBeats < 0.001) return

      get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) =>
        notes.map(n => n.id === selectedNoteId
          ? { ...n, duration: fit.duration, dots: fit.dots, tieStart: true }
          : n)
      )
      set({ selectedDuration: newDuration, selectedDots: newDots || 0 })

      // Step 2: insert continuation note in the next bar (the overflow beats)
      const overflowBeats = newBeats - fitBeats
      if (overflowBeats > 0.001 && note.pitch && !note.isRest) {
        const nextIdx  = selectedMeasureIndex + 1
        const nextPart = get().score.parts.find(p => p.id === selectedPartId)
        const nextM    = nextPart?.measures[nextIdx]
        if (nextM) {
          const contBeats = Math.min(overflowBeats, measureCapacity(nextM.timeSignature))
          const contDur   = beatsToRest(contBeats)
          const contId    = crypto.randomUUID()
          get()._applyToMeasure(selectedPartId, nextIdx, (notes) => {
            const firstRestIdx = notes.findIndex(n => n.isRest && !n.chordWith)
            if (firstRestIdx < 0) return notes
            const firstRest = notes[firstRestIdx]
            const restBeats = noteDuration(firstRest)
            const contNote  = {
              id: contId, isRest: false, pitch: note.pitch,
              duration: contDur.duration, dots: contDur.dots,
            }
            const leftover  = restBeats - contBeats
            const leftovers = leftover > 0.001 ? makeRests(leftover, `cont_${contId}`) : []
            return [
              ...notes.slice(0, firstRestIdx),
              contNote,
              ...leftovers,
              ...notes.slice(firstRestIdx + 1),
            ]
          }, true) // skipNormalize so continuation note stays in position
        }
      }
      return
    }

    // Normal case: note fits within bar.
    // Use skipNormalize=true and manually manage the rest(s) around the note
    // so the freed/consumed space stays RIGHT NEXT TO the changed note.
    const oldBeats = noteDuration(note)
    const delta    = newBeats - oldBeats  // positive = growing, negative = shrinking

    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) => {
      const idx = notes.findIndex(n => n.id === selectedNoteId)
      if (idx < 0) return notes

      // Apply new duration to the note itself
      const newNote = { ...notes[idx], duration: newDuration, dots: newDots || 0, tieStart: false }
      const result  = [...notes]
      result[idx]   = newNote

      if (delta < -0.001) {
        // ── Shrinking: insert freed rest immediately after the note ──────────
        const freed = -delta
        const newRests = makeRests(freed, `shrink_${selectedNoteId}`)
        result.splice(idx + 1, 0, ...newRests)

        // Remove any duplicate rests that normalizeMeasure would have left
        // (there shouldn't be any since we're using skipNormalize, but trim
        //  if total beats now exceed maxBeats)
        let total = 0
        const trimmed = []
        for (const n of result.filter(x => !x.chordWith)) {
          const d = noteDuration(n)
          if (total + d > measureCapacity(measure.timeSignature) + 0.001) {
            // Trim this rest to fit
            const rem = measureCapacity(measure.timeSignature) - total
            if (rem > 0.001) trimmed.push(...makeRests(rem, `trim_${n.id}`))
            break
          }
          trimmed.push(n)
          total += d
        }
        // Re-attach chords
        const chords = result.filter(x => x.chordWith)
        const ids    = new Set(trimmed.map(n => n.id))
        return [...trimmed, ...chords.filter(c => ids.has(c.chordWith))]

      } else if (delta > 0.001) {
        // ── Growing: consume rests immediately after the note ────────────────
        let toAbsorb = delta
        let i = idx + 1
        while (toAbsorb > 0.001 && i < result.length) {
          const n = result[i]
          if (n.chordWith) { i++; continue }
          if (!n.isRest) break  // hit a real note — can't absorb
          const rd = noteDuration(n)
          if (rd <= toAbsorb + 0.001) {
            result.splice(i, 1)  // remove entire rest
            toAbsorb -= rd
          } else {
            // Partially consume this rest
            const remaining = rd - toAbsorb
            const newRests  = makeRests(remaining, `grow_${n.id}`)
            result.splice(i, 1, ...newRests)
            toAbsorb = 0
          }
        }
        return result

      } else {
        return result  // no change in duration
      }
    }, true)  // skipNormalize — we managed positions manually above

    set({ selectedDuration: newDuration, selectedDots: newDots || 0 })
  },

  // ── Standard note add (appends to end of real notes) ──────────────────────

  // ── Drop note at specific beat position (drag-and-drop from toolbar) ────────
  // beatPosition = fractional beat index within the measure (0 = start, 1 = after beat 1, etc.)
  // The note is inserted at the rest slot whose beat range contains beatPosition.
  // Place a note at an exact beat. One undo step. Returns the plan, so callers
  // can tell a placement ({ ok:true }) from a refusal ({ ok:false, reason }).
  //   • a sounding note already starts there  → the pitch joins it as a chord
  //   • otherwise the beat must fall inside a rest: the note goes exactly at
  //     that beat, the rest is split around it, nothing else in the bar moves
  //   • too long for the rest → shortened to the biggest value that fits
  dropNoteAtBeat: (partId, measureIndex, pitch, duration, dots, beatPosition) => {
    const part    = get().score.parts.find(p => p.id === partId)
    const measure = part?.measures[measureIndex]
    if (!measure) return { ok: false, reason: 'outside' }

    const plan = planPlacement(measure, beatPosition, duration, dots)
    if (!plan.ok) return plan
    pitch = pitchInKey(pitch, measure)

    if (plan.kind === 'chord') {
      get().addChordNote(partId, measureIndex, plan.noteId, pitch)
      return plan
    }

    get()._snapshot()
    const newId   = crypto.randomUUID()
    const newNote = { id: newId, isRest: false, pitch, duration: plan.use.duration, dots: plan.use.dots }

    get()._applyToMeasure(partId, measureIndex, (notes) => {
      const idx = notes.findIndex(n => n.id === plan.restId)
      if (idx < 0) return notes
      const pre  = plan.before > 0.001 ? makeRests(plan.before, `pre_${newId}`)  : []
      const post = plan.after  > 0.001 ? makeRests(plan.after,  `drop_${newId}`) : []
      return [...notes.slice(0, idx), ...pre, newNote, ...post, ...notes.slice(idx + 1)]
    })

    set({
      selectedPartId:       partId,
      selectedMeasureIndex: measureIndex,
      selectedNoteId:       newId,
    })
    return { ...plan, noteId: newId }
  },

  // Move a note (with its chord tones) into another bar — one undo step.
  // It goes into the first rest in that bar big enough to hold it; the spot
  // it leaves becomes a rest of the same length. Nothing is overwritten:
  // if the target bar has no room, nothing changes.
  moveNote: (noteId, fromPartId, fromMeasure, toPartId, toMeasure) => {
    if (fromPartId === toPartId && fromMeasure === toMeasure) return { ok: false, reason: 'same' }
    const sc  = get().score
    const src = sc.parts.find(p => p.id === fromPartId)?.measures[fromMeasure]
    const dst = sc.parts.find(p => p.id === toPartId)?.measures[toMeasure]
    const note = src?.notes.find(n => n.id === noteId)
    if (!note || note.isRest || note.chordWith || !dst) return { ok: false, reason: 'invalid' }

    // first rest in the target that holds the whole note without shortening it
    let slot = null
    let cursor = 0
    for (const n of dst.notes.filter(x => !x.chordWith)) {
      if (n.isRest) {
        const plan = planPlacement(dst, cursor, note.duration, note.dots || 0)
        if (plan.ok && plan.kind === 'note' && !plan.clipped) { slot = plan; break }
      }
      cursor += noteDuration(n)
    }
    if (!slot) return { ok: false, reason: 'no-room' }

    get()._snapshot()
    const companions = src.notes.filter(n => n.chordWith === noteId)

    // 1) leave a rest of the same length behind
    get()._applyToMeasure(fromPartId, fromMeasure, (notes) =>
      notes
        .filter(n => n.chordWith !== noteId)
        .flatMap(n => n.id === noteId ? makeRests(noteDuration(n), `mv_${noteId}`) : [n])
    )

    // 2) put it (and its chord tones) into the target rest
    const newId = crypto.randomUUID()
    const moved = { ...note, id: newId, tieStart: undefined }
    const movedCompanions = companions.map(c => ({ ...c, id: crypto.randomUUID(), chordWith: newId }))
    get()._applyToMeasure(toPartId, toMeasure, (notes) => {
      const idx = notes.findIndex(n => n.id === slot.restId)
      if (idx < 0) return notes
      const pre  = slot.before > 0.001 ? makeRests(slot.before, `pre_${newId}`)  : []
      const post = slot.after  > 0.001 ? makeRests(slot.after,  `drop_${newId}`) : []
      return [...notes.slice(0, idx), ...pre, moved, ...movedCompanions, ...post, ...notes.slice(idx + 1)]
    })

    set({ selectedPartId: toPartId, selectedMeasureIndex: toMeasure, selectedNoteId: newId })
    return { ok: true, noteId: newId }
  },

  // Change a note's pitch (e.g. by dragging its notehead). One undo step; the
  // note keeps its id, duration and position. Returns false if nothing changed.
  setNotePitch: (partId, measureIndex, noteId, pitch) => {
    const measure = get().score.parts.find(p => p.id === partId)?.measures[measureIndex]
    const note = measure?.notes.find(n => n.id === noteId)
    if (!note || note.isRest || !pitch) return false
    if (note.pitch && note.pitch.step === pitch.step && note.pitch.octave === pitch.octave) return false
    const next = pitchInKey({ step: pitch.step, octave: pitch.octave, accidental: null }, measure)
    get()._snapshot()
    get()._applyToMeasure(partId, measureIndex, (notes) =>
      notes.map(n => n.id === noteId ? { ...n, pitch: next } : n)
    )
    return true
  },

  // ── Add a note as a chord companion to an existing note ──────────────────
  // baseNoteId must be a real (non-rest) note. The new pitch is stacked on
  // the same beat with the same duration. Works regardless of chordMode.
  addChordNote: (partId, measureIndex, baseNoteId, pitch) => {
    get()._snapshot()
        const part    = get().score.parts.find(p => p.id === partId)
    const measure = part?.measures[measureIndex]
    if (!measure || !pitch) return

    const base = measure.notes.find(n => n.id === baseNoteId && !n.isRest)
    if (!base) return

    // Don't add duplicate pitch
    const existingChords = measure.notes.filter(n => n.chordWith === baseNoteId)
    const allPitches = [base, ...existingChords]
    const alreadyExists = allPitches.some(n =>
      n.pitch?.step === pitch.step &&
      n.pitch?.octave === pitch.octave &&
      (n.pitch?.accidental ?? null) === (pitch.accidental ?? null)
    )
    if (alreadyExists) return

    const newId = crypto.randomUUID()
    set(s => ({
      selectedNoteId: baseNoteId,  // keep selection on the BASE note for continued chording
      score: {
        ...s.score,
        parts: s.score.parts.map(p => p.id !== partId ? p : {
          ...p,
          measures: p.measures.map((m, i) => i !== measureIndex ? m : {
            ...m,
            notes: [...m.notes, {
              id: newId,
              isRest: false,
              pitch,
              duration: base.duration,
              dots: base.dots,
              chordWith: baseNoteId,
            }],
          }),
        }),
      },
    }))
  },

  addNote: (partId, measureIndex, noteData) => {
    get()._snapshot()
        const state = get()
    const { chordMode, selectedNoteId } = state

    // Ensure column exists
    const totalCols = Math.max(...state.score.parts.map(p => p.measures.length))
    if (measureIndex >= totalCols) {
      set(s => ({ score: { ...s.score, parts: padPartsToCount(s.score.parts, measureIndex + 1) } }))
    }

    const part = get().score.parts.find(p => p.id === partId)
    const measure = part?.measures[measureIndex]
    if (!measure) return

    // Chord mode: if chordMode is on AND a real note is selected in this measure,
    // stack the new note on top of the selected one (same beat, same duration)
    if (chordMode && selectedNoteId) {
      const base = measure.notes.find(n => n.id === selectedNoteId && !n.isRest)
      if (base) {
        get().addChordNote(partId, measureIndex, selectedNoteId, noteData.pitch)
        return
      }
    }

    // Check if the selected note is a rest — fill it instead
    const selNote = measure.notes.find(n => n.id === selectedNoteId)
    if (selNote?.isRest) {
      get().fillSelectedRest(noteData.pitch)
      return
    }

    // Find how many beats are already used by real (non-rest, non-chord) notes
    const realNotes = measure.notes.filter(n => !n.chordWith && !n.isRest)
    const usedBeats = realNotes.reduce((sum, n) => sum + noteDuration(n), 0)
    const available = measureCapacity(measure.timeSignature) - usedBeats

    if (available < 0.001) {
      // Measure full — advance to next
      const nextIdx = measureIndex + 1
      const newTotal = Math.max(...get().score.parts.map(p => p.measures.length), nextIdx + 1)
      set(s => ({ score: { ...s.score, parts: padPartsToCount(s.score.parts, newTotal) } }))

      const newPart = get().score.parts.find(p => p.id === partId)
      const nextMeasure = newPart?.measures[nextIdx]
      if (!nextMeasure) return

      const newId = crypto.randomUUID()
      get()._applyToMeasure(partId, nextIdx, (notes) => {
        const rests = notes.filter(n => n.isRest)
        const firstRest = rests[0]
        if (!firstRest) return notes
        const restBeats = noteDuration(firstRest)
        const nb = noteDuration(noteData)
        const newNote = { id: newId, ...noteData, dots: nb <= restBeats ? (noteData.dots || 0) : 0 }
        const leftover = restBeats - noteDuration(newNote)
        const idx = notes.findIndex(n => n.id === firstRest.id)
        const leftovers = leftover > 0.001 ? makeRests(leftover, `adv_${newId}`) : []
        // Only remove the specific rest slot we replaced, keep everything else
        return [...notes.slice(0, idx), newNote, ...leftovers, ...notes.slice(idx + 1)]
      })
      set({ selectedMeasureIndex: nextIdx, selectedNoteId: newId })
      return
    }

    // Insert into current measure — replaces the first rest slot
    const newId = crypto.randomUUID()
    get()._applyToMeasure(partId, measureIndex, (notes) => {
      const firstRest = notes.find(n => n.isRest)
      if (!firstRest) return notes

      const restBeats = noteDuration(firstRest)
      const durKey = noteData.duration + (noteData.dots ? 'd' : '')
      let nb = DURATION_BEATS[durKey] || DURATION_BEATS[noteData.duration] || 1
      if (nb > restBeats + 0.001) nb = restBeats  // clamp

      const fit = nb <= restBeats + 0.001 ? noteData : { ...noteData, ...beatsToRest(restBeats) }
      const newNote = { id: newId, ...fit, isRest: false, pitch: noteData.pitch }
      const leftover = restBeats - noteDuration(newNote)
      const idx = notes.findIndex(n => n.id === firstRest.id)
      const leftovers = leftover > 0.001 ? makeRests(leftover, `fill2_${newId}`) : []
      // Only replace this specific rest slot; keep other notes/rests in place
      return [...notes.slice(0, idx), newNote, ...leftovers, ...notes.slice(idx + 1)]
    })
    set({ selectedNoteId: newId })
  },

  // ── Update note properties ─────────────────────────────────────────────────
  updateNote: (partId, measureIndex, noteId, changes) => {
    // If duration is changing, use changeSelectedDuration for safety
    if (changes.duration !== undefined || changes.dots !== undefined) {
      const note = get().score.parts.find(p => p.id === partId)?.measures[measureIndex]?.notes.find(n => n.id === noteId)
      if (note) {
        const newDur  = changes.duration !== undefined ? changes.duration : note.duration
        const newDots = changes.dots !== undefined ? changes.dots : (note.dots || 0)
        // Temporarily select this note, change duration, then restore selection
        const prev = { partId: get().selectedPartId, idx: get().selectedMeasureIndex, noteId: get().selectedNoteId }
        set({ selectedNoteId: noteId, selectedPartId: partId, selectedMeasureIndex: measureIndex })
        get().changeSelectedDuration(newDur, newDots)
        // Apply remaining non-duration changes
        const otherChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => k !== 'duration' && k !== 'dots'))
        if (Object.keys(otherChanges).length > 0) {
          get()._applyToMeasure(partId, measureIndex, (notes) =>
            notes.map(n => n.id === noteId ? { ...n, ...otherChanges } : n)
          )
        }
        return
      }
    }
    get()._applyToMeasure(partId, measureIndex, (notes) =>
      notes.map(n => n.id === noteId ? { ...n, ...changes } : n)
    )
  },

  // ── Delete note → becomes a rest ──────────────────────────────────────────
  deleteNote: (partId, measureIndex, noteId) => {
    get()._snapshot()
        get()._applyToMeasure(partId, measureIndex, (notes) => {
      const note = notes.find(n => n.id === noteId)
      if (!note || note.isRest) return notes
      // Replace with rest of same duration
      const rest = { ...beatsToRest(noteDuration(note)), id: noteId, isRest: true, pitch: null }
      return notes.map(n => n.id === noteId ? rest : n).filter(n => n.chordWith !== noteId)
    })
    set({ selectedNoteId: null })
  },

  // ── Delete last real note in measure ──────────────────────────────────────
  deleteLastNote: (partId, measureIndex) => {
    get()._applyToMeasure(partId, measureIndex, (notes) => {
      const realNotes = notes.filter(n => !n.isRest && !n.chordWith)
      if (realNotes.length === 0) return notes
      const last = realNotes[realNotes.length - 1]
      const rest = { ...beatsToRest(noteDuration(last)), id: last.id, isRest: true, pitch: null }
      return notes.map(n => n.id === last.id ? rest : n).filter(n => n.chordWith !== last.id)
    })
    set({ selectedNoteId: null })
  },

  // ── Measure operations ─────────────────────────────────────────────────────

  clearMeasureColumn: (colIndex) => set(s => ({
    selectedNoteId: null,
    score: {
      ...s.score,
      parts: s.score.parts.map(p => ({
        ...p,
        measures: p.measures.map((m, i) => i !== colIndex ? m : {
          ...m,
          notes: normalizeMeasure([], measureCapacity(m.timeSignature)),
        }),
      })),
    },
  })),

  deleteMeasureColumn: (colIndex) => {
    if (get().score.parts[0]?.measures.length <= 1) return
    // repeats / endings are bar ranges: shrink them, drop one that was only this bar
    const shrink = (s0, e0, ks, ke, o) => (s0 === colIndex && e0 === colIndex) ? null
      : ({ ...o, [ks]: s0 > colIndex ? s0 - 1 : s0, [ke]: e0 >= colIndex ? e0 - 1 : e0 })
    set(s => ({
      selectedNoteId: null,
      selectedMeasureIndex: Math.max(0, colIndex - 1),
      score: {
        ...s.score,
        repeats: (s.score.repeats || []).map(r => shrink(r.start, r.end, 'start', 'end', r)).filter(Boolean),
        voltas: (s.score.voltas || []).map(v => shrink(v.startMeasure, v.endMeasure, 'startMeasure', 'endMeasure', v)).filter(Boolean),
        parts: s.score.parts.map(p => ({
          ...p,
          measures: p.measures.filter((_, i) => i !== colIndex),
        })),
      },
    }))
  },

  addMeasure: () => {
    const state = get()
    const count = Math.max(...state.score.parts.map(p => p.measures.length))
    set(s => ({
      selectedMeasureIndex: count,
      selectedNoteId: null,
      score: { ...s.score, parts: padPartsToCount(s.score.parts, count + 1) },
    }))
  },

  addPart: (clef = 'treble', name) => {
    const state = get()
    const count = Math.max(...state.score.parts.map(p => p.measures.length), 1)
    const lastM = state.score.parts[0]?.measures[count - 1]
    const measures = Array.from({ length: count }, () =>
      makeEmptyMeasure(lastM?.timeSignature, lastM?.keySignature)
    )
    set(s => ({
      score: {
        ...s.score,
        parts: [...s.score.parts, {
          id: crypto.randomUUID(),
          name: name || (clef === 'bass' ? 'Bass' : 'Treble'),
          instrument: 'piano', clef, measures,
        }],
      },
    }))
  },

  removePart: (partId) => set(s => ({
    selectedPartId: s.selectedPartId === partId
      ? s.score.parts.find(p => p.id !== partId)?.id : s.selectedPartId,
    score: { ...s.score, parts: s.score.parts.filter(p => p.id !== partId) },
  })),

  // ── Navigation ─────────────────────────────────────────────────────────────
  navigateNote: (dir) => {
    const { score, selectedNoteId, selectedPartId, selectedMeasureIndex } = get()
    const part     = score.parts.find(p => p.id === selectedPartId)
    const measures = part?.measures
    if (!measures || selectedMeasureIndex === null) return

    const curNotes = measures[selectedMeasureIndex]?.notes.filter(n => !n.chordWith) || []
    const idx      = curNotes.findIndex(n => n.id === selectedNoteId)
    if (idx === -1) return

    const nextInBar = curNotes[idx + dir]
    if (nextInBar) {
      // Normal case: move within this bar
      set({
        selectedNoteId:       nextInBar.id,
        selectedMeasureIndex,
        selectedDuration:     nextInBar.duration,
        selectedDots:         nextInBar.dots || 0,
      })
      return
    }

    // Reached end/start of bar — cross into adjacent bar
    if (dir > 0 && selectedMeasureIndex < measures.length - 1) {
      const nextM     = measures[selectedMeasureIndex + 1]
      const nextNotes = nextM?.notes.filter(n => !n.chordWith) || []
      const first     = nextNotes[0]
      if (first) {
        set({
          selectedNoteId:       first.id,
          selectedMeasureIndex: selectedMeasureIndex + 1,
          selectedDuration:     first.duration,
          selectedDots:         first.dots || 0,
        })
      }
    } else if (dir < 0 && selectedMeasureIndex > 0) {
      const prevM     = measures[selectedMeasureIndex - 1]
      const prevNotes = prevM?.notes.filter(n => !n.chordWith) || []
      const last      = prevNotes[prevNotes.length - 1]
      if (last) {
        set({
          selectedNoteId:       last.id,
          selectedMeasureIndex: selectedMeasureIndex - 1,
          selectedDuration:     last.duration,
          selectedDots:         last.dots || 0,
        })
      }
    }
  },

  // ── Pitch operations ───────────────────────────────────────────────────────
  shiftPitchHalfStep: (dir) => {
    const base = {C:0,D:2,E:4,F:5,G:7,A:9,B:11}
    const { score, selectedNoteId, selectedPartId, selectedMeasureIndex } = get()
    const measure = score.parts.find(p => p.id === selectedPartId)?.measures[selectedMeasureIndex]
    const note = measure?.notes.find(n => n.id === selectedNoteId)
    if (!note?.pitch) return
    const { step, accidental, octave } = note.pitch
    let semi = base[step] + octave * 12
    if (accidental === '#') semi++
    if (accidental === 'b') semi--
    semi += dir
    const oct2 = Math.floor(semi / 12)
    const pc = ((semi % 12) + 12) % 12
    // Spell the new pitch according to the ACTIVE key signature (not a
    // fixed sharps-only table) — e.g. stepping into a black key in Bb
    // major now correctly yields Eb, not D#.
    const spelled = spellPitch(pc, measure?.keySignature ?? 0)
    const np = { step: spelled.step, accidental: spelled.accidental, octave: oct2 + spellingOctaveDelta(spelled) }
    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) =>
      notes.map(n => n.id === selectedNoteId ? { ...n, pitch: np } : n)
    )
  },

  // Plain ↑↓ = move by ONE STAFF STEP (next letter name up/down), NOT a
  // chromatic semitone. A semitone doesn't reliably move a line/space on
  // the staff (C→C# is the same line, just with a sharp added), which is
  // what made arrow-key movement look like it was "skipping" — some
  // presses visibly moved a line, others silently just added an
  // accidental in place. Moving by letter name is always exactly one
  // staff position per press, and the accidental is taken straight from
  // the active key signature so it's spelled correctly automatically
  // (e.g. in G major, E→F lands on F#, not F natural).
  shiftPitchStep: (dir) => {
    const LETTERS = ['C','D','E','F','G','A','B']
    const { score, selectedNoteId, selectedPartId, selectedMeasureIndex } = get()
    const measure = score.parts.find(p => p.id === selectedPartId)?.measures[selectedMeasureIndex]
    const note = measure?.notes.find(n => n.id === selectedNoteId)
    if (!note?.pitch) return
    const { step, octave } = note.pitch
    let idx = LETTERS.indexOf(step) + dir
    let octaveDelta = 0
    if (idx >= 7) { idx -= 7; octaveDelta = 1 }
    if (idx < 0)  { idx += 7; octaveDelta = -1 }
    const newLetter = LETTERS[idx]
    const alteredLetters = keySignatureAccidentals(measure?.keySignature ?? 0)
    const np = { step: newLetter, accidental: alteredLetters[newLetter] || null, octave: octave + octaveDelta }
    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) =>
      notes.map(n => n.id === selectedNoteId ? { ...n, pitch: np } : n)
    )
  },

  // Shift+↑↓ = octave jump
  shiftPitchOctave: (dir) => {
    const { score, selectedNoteId, selectedPartId, selectedMeasureIndex } = get()
    const note = score.parts.find(p => p.id === selectedPartId)
      ?.measures[selectedMeasureIndex]?.notes.find(n => n.id === selectedNoteId)
    if (!note?.pitch) return
    const np = { ...note.pitch, octave: note.pitch.octave + dir }
    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) =>
      notes.map(n => n.id === selectedNoteId ? { ...n, pitch: np } : n)
    )
  },

  loadScore: (score) => set({
    score, _undoStack: [], _redoStack: [], isDirty: true,
    selectedNoteId: null, selectedMeasureIndex: null, selectedPartId: null,
  }),

  // ── Move a part up or down in the list ──────────────────────────────────
  movePartUp: (partId) => {
    set(s => {
      const parts = [...s.score.parts]
      const idx   = parts.findIndex(p => p.id === partId)
      if (idx <= 0) return s
      ;[parts[idx-1], parts[idx]] = [parts[idx], parts[idx-1]]
      return { score: { ...s.score, parts } }
    })
  },

  movePartDown: (partId) => {
    set(s => {
      const parts = [...s.score.parts]
      const idx   = parts.findIndex(p => p.id === partId)
      if (idx < 0 || idx >= parts.length - 1) return s
      ;[parts[idx], parts[idx+1]] = [parts[idx+1], parts[idx]]
      return { score: { ...s.score, parts } }
    })
  },

  // ── Insert a triplet group ────────────────────────────────────────────────
  // Inserts 3 notes of duration `baseDuration` as a triplet (each = 2/3 of base)
  // into the selected measure at the current cursor position.
  // e.g. baseDuration='q' → 3 quarter-note triplets filling 2 beats
  // Divides the CURRENTLY SELECTED note/rest into 3 equal triplet parts —
  // e.g. select a quarter-note-long rest (one beat in 4/4), click Triplet,
  // and it becomes 3 eighth-note-triplet rests filling that same beat,
  // ready for pitches to be typed into each. This does NOT use the
  // toolbar's globally-selected duration preset — it reads the actual
  // selected note/rest's own duration, since that's the "beat" the user
  // is pointing at.
  insertTriplet: () => {
    const { selectedPartId, selectedMeasureIndex, selectedNoteId } = get()
    if (selectedMeasureIndex === null || !selectedNoteId) return

    const part    = get().score.parts.find(p => p.id === selectedPartId)
    const measure = part?.measures[selectedMeasureIndex]
    if (!measure) return

    const nonChord = measure.notes.filter(n => !n.chordWith)
    const target = nonChord.find(n => n.id === selectedNoteId)
    if (!target) return

    const targetBeats = noteDuration(target)

    // The triplet's base note value is whichever standard duration's beat
    // length is closest to HALF the selected note's duration — e.g.
    // selecting a quarter (1 beat) picks '8' (eighth, 0.5 beats), since
    // 3 eighth-triplets (each 1/3 beat) fill exactly 1 beat = 2 eighths'
    // worth. This generalizes to any selected duration, not just quarters.
    const CANDIDATES = ['w', 'h', 'q', '8', '16', '32', '64']
    let baseDuration = 'q'
    let bestDiff = Infinity
    for (const c of CANDIDATES) {
      const diff = Math.abs(DURATION_BEATS[c] - targetBeats / 2)
      if (diff < bestDiff) { bestDiff = diff; baseDuration = c }
    }

    const key = baseDuration + 't'
    const tripletBeats = DURATION_BEATS[key] || (DURATION_BEATS[baseDuration] * 2 / 3)
    const totalBeats   = tripletBeats * 3

    // Only proceed if the triplet actually fits the selected note's exact
    // duration — otherwise silently bail rather than corrupt the measure.
    if (Math.abs(totalBeats - targetBeats) > 0.01) return

    get()._snapshot()
    const groupId = crypto.randomUUID()
    const tripletNotes = [0, 1, 2].map(i => ({
      id: crypto.randomUUID(),
      isRest: true,
      pitch: null,
      duration: baseDuration,
      dots: 0,
      // Both legacy flag and new structured tuplet data
      triplet: true,
      tuplet: { num: 3, den: 2, groupId },   // 3 notes in space of 2
      tripletGroupId: groupId,
      tripletIndex: i,
      tripletOf: 3,
    }))

    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) => {
      const idx    = notes.findIndex(n => n.id === target.id)
      const before = notes.slice(0, idx)
      const after  = notes.slice(idx + 1)
      return [...before, ...tripletNotes, ...after]
    })

    // Select the first triplet slot so the user can start typing pitches
    // straight into it.
    set({ selectedNoteId: tripletNotes[0].id })
    saveToStorage(get().score)
  },

  // ── General tuplet insertion ──────────────────────────────────────────────
  // insertTuplet(baseDuration, num, den)
  // Example: insertTuplet('q', 3, 2) = triplet
  //          insertTuplet('8', 5, 4) = quintuplet of 8th notes
  //          insertTuplet('q', 7, 4) = septuplet
  insertTuplet: (baseDuration, num, den) => {
    const { selectedPartId, selectedMeasureIndex } = get()
    if (selectedMeasureIndex === null) return
    get()._snapshot()
    const part    = get().score.parts.find(p => p.id === selectedPartId)
    const measure = part?.measures[selectedMeasureIndex]
    if (!measure) return

    // Each tuplet note fills: base_duration × (den/num) beats
    const baseDurBeats  = DURATION_BEATS[baseDuration] || 1
    const noteBeats     = baseDurBeats * (den / num)
    const totalBeats    = noteBeats * num   // = baseDurBeats × den

    const nonChord = measure.notes.filter(n => !n.chordWith)
    let targetRest = null
    for (const n of nonChord) {
      if (n.isRest && noteDuration(n) >= totalBeats - 0.001) { targetRest = n; break }
    }
    if (!targetRest) return

    const restBeats = noteDuration(targetRest)
    const leftover  = restBeats - totalBeats
    const groupId   = crypto.randomUUID()

    const tupletNotes = Array.from({ length: num }, (_, i) => ({
      id: crypto.randomUUID(),
      isRest: true, pitch: null,
      duration: baseDuration, dots: 0,
      triplet: num === 3 && den === 2,  // legacy compat
      tuplet: { num, den, groupId },
      tripletGroupId: groupId,
      tripletIndex: i,
      tripletOf: num,
    }))

    get()._applyToMeasure(selectedPartId, selectedMeasureIndex, (notes) => {
      const idx      = notes.findIndex(n => n.id === targetRest.id)
      const before   = notes.slice(0, idx)
      const after    = notes.slice(idx + 1).filter(n => !n.isRest)
      const leftovers = leftover > 0.001 ? makeRests(leftover, `tuplet_after`) : []
      return [...before, ...tupletNotes, ...leftovers, ...after]
    })

    set({ selectedNoteId: tupletNotes[0].id })
    saveToStorage(get().score)
  },

  // ── Dynamics ────────────────────────────────────────────────────────────
  addDynamic: (partId, measureIndex, beat, value) => {
    get()._snapshot()
    const id = crypto.randomUUID()
    set(s => ({ score: { ...s.score,
      dynamics: [...(s.score.dynamics||[]).filter(
        d => !(d.partId===partId && d.measureIndex===measureIndex && Math.abs(d.beat-beat)<0.1)
      ), { id, partId, measureIndex, beat, value }]
    }}))
    saveToStorage(get().score)
  },
  removeDynamic: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, dynamics: (s.score.dynamics||[]).filter(d => d.id !== id) }}))
    saveToStorage(get().score)
  },

  // ── Hairpins ────────────────────────────────────────────────────────────
  addHairpin: (partId, startMeasure, startBeat, endMeasure, endBeat, type) => {
    get()._snapshot()
    const id = crypto.randomUUID()
    set(s => ({ score: { ...s.score,
      hairpins: [
        ...(s.score.hairpins||[]).filter(h => !(h.partId === partId && h.startMeasure === startMeasure && Math.abs(h.startBeat - startBeat) < 0.01)),
        { id, partId, startMeasure, startBeat, endMeasure, endBeat, type },
      ]
    }}))
    saveToStorage(get().score)
  },
  removeHairpin: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, hairpins: (s.score.hairpins||[]).filter(h => h.id !== id) }}))
    saveToStorage(get().score)
  },

  // ── Rehearsal marks ──────────────────────────────────────────────────────
  addRehearsalMark: (measureIndex, text) => {
    get()._snapshot()
    const id = crypto.randomUUID()
    set(s => ({ score: { ...s.score,
      rehearsalMarks: [...(s.score.rehearsalMarks||[]).filter(r => r.measureIndex !== measureIndex),
        { id, measureIndex, text }]
    }}))
    saveToStorage(get().score)
  },
  removeRehearsalMark: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, rehearsalMarks: (s.score.rehearsalMarks||[]).filter(r => r.id !== id) }}))
    saveToStorage(get().score)
  },

  // ── Staff text ────────────────────────────────────────────────────────────
  addStaffText: (partId, measureIndex, beat, text, onNote = false) => {
    get()._snapshot()
    const id = crypto.randomUUID()
    set(s => ({ score: { ...s.score,
      staffTexts: [...(s.score.staffTexts||[]), { id, partId, measureIndex, beat, text, onNote }]
    }}))
    saveToStorage(get().score)
  },
  removeStaffText: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, staffTexts: (s.score.staffTexts||[]).filter(t => t.id !== id) }}))
    saveToStorage(get().score)
  },

  // ── Selecting / deleting a placed marking (dynamic, hairpin, staff text, octave line, rehearsal mark) ──
  selectMarking: (kind, id) => set({ selectedMarking: { kind, id }, selectedNoteId: null }),
  setShowPlacementDebug: (v) => set({ showPlacementDebug: !!v }),

  // User offset (in STAFF SPACES, {x,y}) or null to reset. Applied last by the placement engine.
  setMarkingOffset: (kind, id, offset) => {
    const key = MARKING_KEYS[kind]
    if (!key) return
    const list = get().score[key] || []
    if (!list.some(m => m.id === id)) return
    get()._snapshot()
    set(s => ({ score: { ...s.score, [key]: (s.score[key] || []).map(m => {
      if (m.id !== id) return m
      const { offset: _o, ...rest } = m
      return offset ? { ...rest, offset: { x: +offset.x || 0, y: +offset.y || 0 } } : rest
    }) } }))
    saveToStorage(get().score)
  },

  // Side override: 'above' | 'below', or null to go back to the default for the staff.
  setMarkingPlacement: (kind, id, placement) => {
    const key = MARKING_KEYS[kind]
    if (!key) return
    const list = get().score[key] || []
    if (!list.some(m => m.id === id)) return
    get()._snapshot()
    set(s => ({ score: { ...s.score, [key]: (s.score[key] || []).map(m => {
      if (m.id !== id) return m
      const { placement: _p, ...rest } = m
      return (placement === 'above' || placement === 'below') ? { ...rest, placement } : rest
    }) } }))
    saveToStorage(get().score)
  },
  clearMarkingSelection: () => set(s => s.selectedMarking ? { selectedMarking: null } : s),
  deleteSelectedMarking: () => {
    const m = get().selectedMarking
    if (!m) return
    const removers = {
      dynamic: get().removeDynamic,
      hairpin: get().removeHairpin,
      staffText: get().removeStaffText,
      octaveLine: get().removeOctaveLine,
      rehearsalMark: get().removeRehearsalMark,
    }
    removers[m.kind]?.(m.id)
    set({ selectedMarking: null })
  },

  // ── Barlines ────────────────────────────────────────────────────────────
  // type: 'normal' (clears) | 'double' | 'final' | 'repeat-start' | 'repeat-end' | 'repeat-both'
  setBarline: (measureIndex, type) => {
    get()._snapshot()
    set(s => {
      const filtered = (s.score.barlines||[]).filter(b => b.measureIndex !== measureIndex)
      if (type === 'normal') return { score: { ...s.score, barlines: filtered } }
      return { score: { ...s.score, barlines: [...filtered, { id: crypto.randomUUID(), measureIndex, type }] } }
    })
    saveToStorage(get().score)
  },

  // -- Repeats & 1st / 2nd-time endings (same model as the Solfa app) ----------
  addRepeat: (start, end) => {
    if (start == null) return
    get()._snapshot()
    const e = Math.max(start, end ?? start)
    set(s => ({ score: { ...s.score, repeats: [...(s.score.repeats||[]), { id: crypto.randomUUID(), start, end: e }] } }))
    saveToStorage(get().score)
  },
  updateRepeat: (id, patch) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, repeats: (s.score.repeats||[]).map(r => r.id === id ? { ...r, ...patch } : r) } }))
    saveToStorage(get().score)
  },
  removeRepeat: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, repeats: (s.score.repeats||[]).filter(r => r.id !== id) } }))
    saveToStorage(get().score)
  },
  // numbers: the passes the bracket plays on ([1], [2], [1,2] ...). A bracket that
  // plays on pass 1 and ends where no repeat ends gets a repeat added there
  // (back to the start of the piece, or just after the previous repeat).
  addVolta: (startMeasure, endMeasure, numbers = [1], label = null) => {
    if (startMeasure == null) return
    const end = Math.max(startMeasure, endMeasure ?? startMeasure)
    const nums = [...new Set((numbers || [1]).map(Number).filter(n => n >= 1))].sort((a, b) => a - b)
    if (!nums.length) return
    get()._snapshot()
    set(s => {
      const sc = s.score
      let repeats = sc.repeats || []
      const hasEnd = effectiveRepeats(sc).some(r => r.end === end)
      if (nums[0] === 1 && !hasEnd) {
        const prev = repeats.filter(r => r.end < startMeasure).reduce((m, r) => Math.max(m, r.end + 1), 0)
        repeats = [...repeats, { id: crypto.randomUUID(), start: Math.min(prev, startMeasure), end }]
      }
      return { score: { ...sc, repeats, voltas: [...(sc.voltas || []), { id: crypto.randomUUID(), startMeasure, endMeasure: end, numbers: nums, label: label || null }] } }
    })
    saveToStorage(get().score)
  },
  updateVolta: (id, patch) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, voltas: (s.score.voltas||[]).map(v => v.id === id ? { ...v, ...patch } : v) } }))
    saveToStorage(get().score)
  },
  removeVolta: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, voltas: (s.score.voltas||[]).filter(v => v.id !== id) } }))
    saveToStorage(get().score)
  },

  // ── Octave lines (8va / 8vb) ──────────────────────────────────────────────
  addOctaveLine: (partId, startMeasure, endMeasure, type) => {
    get()._snapshot()
    const id = crypto.randomUUID()
    set(s => ({ score: { ...s.score,
      // Replace any existing octave line starting on this same bar/part instead
      // of stacking a new one on top — repeated clicks (e.g. while testing)
      // would otherwise pile up multiple overlapping 8va/8vb markings.
      octaveLines: [
        ...(s.score.octaveLines||[]).filter(o => !(o.partId === partId && o.startMeasure === startMeasure)),
        { id, partId, startMeasure, endMeasure, type },
      ]
    }}))
    saveToStorage(get().score)
  },
  removeOctaveLine: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, octaveLines: (s.score.octaveLines||[]).filter(o => o.id !== id) }}))
    saveToStorage(get().score)
  },

  // ── Articulations (per-note marks: staccato, tenuto, accent, marcato, fermata, trill, vibrato…) ──
  // A note can carry several marks at once (e.g. accent + marcato), stored as
  // `articulations: string[]`. Toggles the mark on a single note (clicking the
  // same mark again removes just that one, leaving any others in place).
  setArticulation: (partId, measureIndex, noteId, type) => {
    get()._snapshot()
    get()._applyToMeasure(partId, measureIndex, notes =>
      notes.map(n => {
        if (n.id !== noteId) return n
        const current = n.articulations || (n.articulation ? [n.articulation] : [])
        const next = current.includes(type)
          ? current.filter(a => a !== type)
          : [...current, type]
        const { articulation, ...rest } = n
        return { ...rest, articulations: next }
      })
    )
    saveToStorage(get().score)
  },
  // Applies (not toggles) a mark to every real note across a range of measures for one part.
  // Used when the user has a bar (or bar range) selected but no single note selected.
  applyArticulationToRange: (partId, startMeasure, endMeasure, type) => {
    get()._snapshot()
    for (let m = startMeasure; m <= endMeasure; m++) {
      get()._applyToMeasure(partId, m, notes =>
        notes.map(n => {
          if (n.isRest || n.chordWith) return n
          const current = n.articulations || (n.articulation ? [n.articulation] : [])
          if (current.includes(type)) return n
          const { articulation, ...rest } = n
          return { ...rest, articulations: [...current, type] }
        })
      , true)
    }
    saveToStorage(get().score)
  },

  // Beat offset (0-based, in quarter-beats) of a note within its measure.
  getNoteBeatPosition: (partId, measureIndex, noteId) => {
    const part = get().score.parts.find(p => p.id === partId)
    const notes = part?.measures[measureIndex]?.notes.filter(n => !n.chordWith) || []
    let beat = 0
    for (const n of notes) {
      if (n.id === noteId) return beat
      beat += noteDuration(n)
    }
    return 0
  },
}))