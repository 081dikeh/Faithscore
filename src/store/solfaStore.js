// src/store/solfaStore.js
// FaithScore — Solfa Store
//
// ══════════════════════════════════════════════════════════════════════════
// CORE MODEL
// ══════════════════════════════════════════════════════════════════════════
//
// 1 beat = 4 quarter-units (Q1 Q2 Q3 Q4)
//
// A measure has N beats (N = time-sig numerator).
// Each beat has an array of EVENTS. An event occupies 1–4 quarter-units.
// The events in a beat must sum to exactly 4 quarter-units.
// Any quarter-unit not covered by a note/sustain is a REST (blank).
//
// EVENT:
//   { id, type:'note'|'sustain'|'rest', syllable, octave, lyric,
//     duration: 1|2|3|4 }   // in quarter-units
//
// NOTATION RENDERING:
//   duration=4  → "d"       (whole beat)
//   duration=3  → "d.,"     (3/4 beat — dot+comma suffix)
//   duration=2  → "d."      (half beat — dot suffix)   OR ".d" (if offset=2)
//   duration=1  → "d,"      (quarter — comma suffix)   OR ",d" ",",d etc.
//
// The OFFSET of each event = sum of durations of all previous events in beat.
// From the offset we derive the prefix notation:
//   offset=0 → no prefix
//   offset=1 → prefix ","
//   offset=2 → prefix "."
//   offset=3 → prefix ".,,"
//
// EMPTY BEAT: one rest event of duration=4 → renders as blank (no character)
//
// SLASH "/" positions (beat index AFTER which "/" appears — fixed per time sig):
//   2/x → none
//   3/x → none
//   4/x → after idx 1   → d :r / :m :f
//   5/x → after idx 2   → 3+2
//   6/x → after idx 2   → 3+3
//   7/x → after idx 3   → 4+3
//   8/x → after idx 3   → 4+4
//   9/x → after idx 2,5 → 3+3+3
//  12/x → after idx 2,5,8

import { create } from 'zustand'
import { withNoteLyric, splitLyricText, resolveVerses, nextVerseNumber } from '../utils/lyricVerses.js'
import { tileSlots } from '../utils/solfaBeat.js'

export const SOLFA_SEMITONES = {d:0,de:1,r:2,ri:3,m:4,f:5,fe:6,s:7,se:8,l:9,ta:10,t:11}
// Full 12-semitone chromatic cycle, derived from SOLFA_SEMITONES itself
// (rather than a separately-hardcoded parallel list) so it can never drift
// out of sync with it: d, de, r, ri, m, f, fe, s, se, l, ta, t.
const CHROMATIC_ORDER = Object.entries(SOLFA_SEMITONES).sort((a, b) => a[1] - b[1]).map(([syl]) => syl)
// Shifts a syllable+octave by `dir` semitones (±1) through the full
// chromatic cycle above — not just the 7 diatonic scale degrees — rolling
// into the adjacent octave when crossing the t/d boundary.
export function shiftSolfaChromatic(syllable, octave, dir) {
  const idx = CHROMATIC_ORDER.indexOf(syllable)
  if (idx === -1) return { syllable, octave }
  let newIdx = idx + dir
  let newOctave = octave
  if (newIdx >= CHROMATIC_ORDER.length) { newIdx -= CHROMATIC_ORDER.length; newOctave += 1 }
  if (newIdx < 0)                       { newIdx += CHROMATIC_ORDER.length; newOctave -= 1 }
  return { syllable: CHROMATIC_ORDER[newIdx], octave: newOctave }
}
export const KEY_ROOTS = {
  C:60,'C#':61,Db:61,D:62,'D#':63,Eb:63,E:64,F:65,'F#':66,Gb:66,
  G:67,'G#':68,Ab:68,A:69,'A#':70,Bb:70,B:71,
}
export function solfaToMidi(syllable,octave=0,key='C') {
  return (KEY_ROOTS[key]??60)+(SOLFA_SEMITONES[syllable?.toLowerCase()]??0)+octave*12
}

// Real tonic sol-fa practice: Bass conventionally sounds a full octave
// lower than its written syllable, without every single note needing an
// explicit octave marker to say so — the reader/singer just understands
// Bass sits in its own naturally lower register. Every other voice's
// octave markers are already correct as literally written. This is a
// PERMANENT, automatic correction applied wherever a voice's notes get
// turned into an actual pitch (playback, staff-notation conversion) — not
// a one-off data fix — so it's retroactive for every existing note in a
// Bass part and requires nothing to be re-entered or manually shifted.
export const VOICE_OCTAVE_OFFSET = { b: -1 }

// Same as solfaToMidi, but also applies the voice's implicit octave
// offset above. Use this (not solfaToMidi directly) anywhere an event's
// actual sounding pitch is being computed and the voice/part id is known.
export function solfaToMidiForVoice(syllable, octave, key, voiceId) {
  return solfaToMidi(syllable, (octave || 0) + (VOICE_OCTAVE_OFFSET[voiceId] || 0), key)
}

export const VOICE_COMBOS = {
  solo:       {label:'Solo',        voices:[{id:'solo',name:'Voice',  label:'V'}]},
  sa:         {label:'SA',          voices:[{id:'s',name:'Soprano',label:'S'},{id:'a',name:'Alto',label:'A'}]},
  tb:         {label:'TB',          voices:[{id:'t',name:'Tenor',  label:'T'},{id:'b',name:'Bass', label:'B'}]},
  sab:        {label:'SAB',         voices:[{id:'s',name:'Soprano',label:'S'},{id:'a',name:'Alto',label:'A'},{id:'b',name:'Bass',label:'B'}]},
  satb:       {label:'SATB',        voices:[{id:'s',name:'Soprano',label:'S'},{id:'a',name:'Alto',label:'A'},{id:'t',name:'Tenor',label:'T'},{id:'b',name:'Bass',label:'B'}]},
  solo_satb:  {label:'Solo + SATB', voices:[{id:'solo',name:'Solo',label:'Solo'},{id:'s',name:'Soprano',label:'S'},{id:'a',name:'Alto',label:'A'},{id:'t',name:'Tenor',label:'T'},{id:'b',name:'Bass',label:'B'}]},
  satb_piano: {label:'SATB + Piano',voices:[{id:'s',name:'Soprano',label:'S'},{id:'a',name:'Alto',label:'A'},{id:'t',name:'Tenor',label:'T'},{id:'b',name:'Bass',label:'B'},{id:'piano',name:'Piano',label:'Pno'}]},
  solo_piano: {label:'Solo + Piano',voices:[{id:'solo',name:'Solo',label:'Solo'},{id:'piano',name:'Piano',label:'Pno'}]},
}

function uid() { return crypto.randomUUID() }

// One event inside a beat
function makeEvent(type='rest', duration=4, syllable=null, octave=0, lyric=null) {
  return { id:uid(), type, syllable, octave, lyric, duration }
}

// An empty beat = one rest of duration 4 (fills whole beat, renders as blank)
function makeEmptyBeat() {
  return { id:uid(), events:[makeEvent('rest',4)] }
}

// A measure with `numBeats` empty beats
function makeEmptyMeasure(numBeats=4, beatType=4) {
  return {
    id:uid(),
    timeSignature:{beats:numBeats,beatType},
    beats:Array.from({length:numBeats},()=>makeEmptyBeat()),
  }
}

// An instruction bar: a bar-shaped box that holds free text ("Repeat 3 times",
// "Chorus", "Piano interlude — 4 bars") instead of beats. It exists as one
// column across EVERY voice, takes no time in playback, and is not counted
// when bars are numbered. It carries the previous bar's time signature so the
// meter-change marker doesn't fire around it.
export const isTextBar = (m) => m?.kind === 'text'

import { barNumberOf as _bn, indexOfBarNumber as _ib } from '../utils/segnoNavigation.js'
export const barNumberOf = _bn
export const indexOfBarNumber = _ib

export { voltaLabel } from '../utils/segnoNavigation.js'

function makeTextMeasure(text, ts) {
  return {
    id: uid(),
    kind: 'text',
    text: text || '',
    wide: false, // true = takes a whole line to itself
    timeSignature: ts || { beats: 4, beatType: 4 },
    beats: [],
  }
}

// Move every stored measure INDEX after an insertion (delta +1 at `at`) or a
// deletion (delta -1 at `at`), so markers, marks, slurs, ties, key changes,
// sections and instrumental bars keep pointing at the bar they were on.
// Things that pointed AT a deleted bar are dropped.
function shiftRange(s, e, at, delta, ks, ke, obj) {
  if (delta > 0) return { ...obj, [ks]: s >= at ? s + 1 : s, [ke]: e >= at ? e + 1 : e }
  if (s === at && e === at) return null
  return { ...obj, [ks]: s > at ? s - 1 : s, [ke]: e >= at ? e - 1 : e }
}

function shiftMeasureRefs(score, at, delta) {
  const mv = (i) => (typeof i !== 'number' ? i : i >= at ? i + delta : i)
  const gone = (i) => delta < 0 && i === at
  return {
    ...score,
    marks: (score.marks || []).filter(m => !gone(m.measureIdx)).map(m => ({ ...m, measureIdx: delta < 0 && m.measureIdx > at ? m.measureIdx + delta : delta > 0 ? mv(m.measureIdx) : m.measureIdx })),
    slurs: (score.slurs || []).filter(x => !gone(x.startMeasure) && !gone(x.endMeasure)).map(x => ({ ...x, startMeasure: delta < 0 ? (x.startMeasure > at ? x.startMeasure + delta : x.startMeasure) : mv(x.startMeasure), endMeasure: delta < 0 ? (x.endMeasure > at ? x.endMeasure + delta : x.endMeasure) : mv(x.endMeasure) })),
    ties: (score.ties || []).filter(x => !gone(x.startMeasure) && !gone(x.endMeasure)).map(x => ({ ...x, startMeasure: delta < 0 ? (x.startMeasure > at ? x.startMeasure + delta : x.startMeasure) : mv(x.startMeasure), endMeasure: delta < 0 ? (x.endMeasure > at ? x.endMeasure + delta : x.endMeasure) : mv(x.endMeasure) })),
    navigationMarkers: (score.navigationMarkers || []).filter(m => !gone(m.atMeasure)).map(m => ({ ...m, atMeasure: delta < 0 ? (m.atMeasure > at ? m.atMeasure + delta : m.atMeasure) : mv(m.atMeasure) })),
    instrumentalMeasures: (score.instrumentalMeasures || []).filter(i => !gone(i)).map(i => delta < 0 ? (i > at ? i + delta : i) : mv(i)),
    keyChanges: (score.keyChanges || []).filter(k => !gone(k.measureIdx)).map(k => ({ ...k, measureIdx: delta < 0 ? (k.measureIdx > at ? k.measureIdx + delta : k.measureIdx) : mv(k.measureIdx) })),
    // repeats & numbered endings: ranges of bars. Inserting inside a range
    // grows it; deleting a bar shrinks it; a range of just that bar is dropped.
    repeats: (score.repeats || []).map(r => shiftRange(r.start, r.end, at, delta, 'start', 'end', r)).filter(Boolean),
    voltas: (score.voltas || []).map(v => shiftRange(v.startMeasure, v.endMeasure, at, delta, 'startMeasure', 'endMeasure', v)).filter(Boolean),
    sections: (score.sections || []).map(sec => ({
      ...sec,
      startMeasure: delta < 0 ? (sec.startMeasure > at ? sec.startMeasure + delta : sec.startMeasure) : mv(sec.startMeasure),
      endMeasure:   delta < 0 ? (sec.endMeasure   >= at && sec.endMeasure > sec.startMeasure ? sec.endMeasure + delta : sec.endMeasure) : mv(sec.endMeasure),
    })),
  }
}

function makePart(voiceDef, numMeasures=12, numBeats=4, beatType=4) {
  return {
    id:voiceDef.id, name:voiceDef.name, label:voiceDef.label,
    measures:Array.from({length:numMeasures},()=>makeEmptyMeasure(numBeats,beatType)),
  }
}

// ── Parts: add / remove / reorder ────────────────────────────────────────────
// A part's `id` is its unique identity; its `voice` is the FAMILY it belongs to ('s' 'a' 't' 'b'
// 'solo' 'piano'), which is what decides pitch offset, instrument, pan and staff clef. Parts from
// the preset arrangements have no `voice` field and use their id as the family, so older scores
// keep working untouched. Two or more parts of one family are numbered: Tenor 1 / Tenor 2 (T1, T2).
export const VOICE_FAMILIES = {
  s:     { name: 'Soprano', label: 'S'   },
  a:     { name: 'Alto',    label: 'A'   },
  t:     { name: 'Tenor',   label: 'T'   },
  b:     { name: 'Bass',    label: 'B'   },
  solo:  { name: 'Voice',   label: 'V'   },
  piano: { name: 'Piano',   label: 'Pno' },
}
const FAMILY_RANK = { solo: 0, s: 1, a: 2, t: 3, b: 4, piano: 5 }

/** The voice family of a part: its `voice` if it has one, else its id (preset parts). */
export const voiceIdOf = (part) => part?.voice || part?.id

/** Does this part hold any notes, sustains or lyrics? (so Remove can warn before deleting work) */
export function partHasContent(part) {
  return (part?.measures || []).some(m => (m.beats || []).some(b => (b.events || []).some(e => e.type !== 'rest')))
}

/** "SATB" for a preset arrangement as created; otherwise the part labels, e.g. "S1 · S2 · A · T · B". */
export function arrangementLabel(score) {
  const parts = score?.parts || []
  const combo = VOICE_COMBOS[score?.voiceCombo]
  if (combo && combo.voices.length === parts.length && combo.voices.every((v, i) => v.id === parts[i].id && v.label === parts[i].label)) return combo.label
  return parts.map(p => p.label).join(' · ') || 'No parts'
}

// Number a family when it has 2+ parts (Tenor 1, Tenor 2); a lone numbered part goes back to plain.
function relabelFamily(parts, voice) {
  const fam = VOICE_FAMILIES[voice]
  const idx = parts.map((p, i) => (voiceIdOf(p) === voice ? i : -1)).filter(i => i >= 0)
  if (!fam || !idx.length) return parts
  const out = [...parts]
  if (idx.length === 1) {
    const p = out[idx[0]]
    if (/\s\d+$/.test(p.name || '')) out[idx[0]] = { ...p, name: fam.name, label: fam.label }
  } else {
    idx.forEach((pi, k) => { out[pi] = { ...out[pi], voice, name: `${fam.name} ${k + 1}`, label: `${fam.label}${k + 1}` } })
  }
  return out
}

/** A new empty part of `voice`, with the same bars (and instruction bars) as the existing parts. */
export function addPartToScore(score, voice) {
  const fam = VOICE_FAMILIES[voice]
  if (!fam || !score?.parts?.length) return score
  const used = new Set(score.parts.map(p => p.id))
  let id = voice
  if (used.has(id)) { let n = 2; while (used.has(voice + n)) n++; id = voice + n }
  const ref = [...score.parts].reverse().find(p => voiceIdOf(p) === voice) || score.parts[0]
  const dflt = score.timeSignature?.beats || 4
  const measures = ref.measures.map(m => isTextBar(m)
    ? { ...m, id: uid() }
    : { ...makeEmptyMeasure(m.timeSignature?.beats || dflt), timeSignature: { ...(m.timeSignature || { beats: dflt, beatType: 4 }) } })
  const part = { id, name: fam.name, label: fam.label, voice, measures }
  // next to its own family if it has one, otherwise in the usual choir order (Solo S A T B Piano)
  let at = 0
  const lastOfFamily = score.parts.reduce((acc, p, i) => (voiceIdOf(p) === voice ? i : acc), -1)
  if (lastOfFamily >= 0) at = lastOfFamily + 1
  else score.parts.forEach((p, i) => { if ((FAMILY_RANK[voiceIdOf(p)] ?? 9) <= FAMILY_RANK[voice]) at = i + 1 })
  const parts = [...score.parts.slice(0, at), part, ...score.parts.slice(at)]
  return { ...score, parts: relabelFamily(parts, voice) }
}

/** Remove a part and everything that pointed at it. The last remaining part cannot be removed. */
export function removePartFromScore(score, partId) {
  const gone = (score?.parts || []).find(p => p.id === partId)
  if (!gone || score.parts.length <= 1) return score
  const keep = (x) => x.partId !== partId
  return {
    ...score,
    parts: relabelFamily(score.parts.filter(p => p.id !== partId), voiceIdOf(gone)),
    slurs: (score.slurs || []).filter(keep),
    ties: (score.ties || []).filter(keep),
    marks: (score.marks || []).filter(keep),
    navigationMarkers: (score.navigationMarkers || []).filter(keep),
    verses: (score.verses || []).map(v => (Array.isArray(v.voices) ? { ...v, voices: v.voices.filter(id => id !== partId) } : v)),
  }
}

/** Move a part up (dir -1) or down (dir +1) in the score. */
export function movePartInScore(score, partId, dir) {
  const parts = score?.parts || []
  const i = parts.findIndex(p => p.id === partId)
  const j = i + (dir < 0 ? -1 : 1)
  if (i < 0 || j < 0 || j >= parts.length) return score
  const next = [...parts]
  ;[next[i], next[j]] = [next[j], next[i]]
  return { ...score, parts: next }
}

export function buildEmptySolfaScore(voiceComboKey='satb',key='C',beats=4,numMeasures=12,beatType=4) {
  const combo=VOICE_COMBOS[voiceComboKey]||VOICE_COMBOS.satb
  return {
    id:uid(), type:'solfa', title:'Untitled', key,
    composer:'', arranger:'', copyright:'', ccli:'',
    // Mirrors the staff app's score.pageSettings shape exactly (see
    // scoreStore.js) so exportSolfa.js's resolvePageGeometry() and the
    // staff app's Page Settings modal pattern both work the same way here.
    // Side margin defaults to 10mm (not the staff app's 14mm) — see the
    // comment on DEFAULT_SF_MARGIN_SIDE in exportSolfa.js for why.
    pageSettings: { size: 'A4', marginTop: 8, marginBottom: 8, marginSide: 10 },
    tempo:80, timeSignature:{beats,beatType},
    voiceCombo:voiceComboKey,
    parts:combo.voices.map(v=>makePart(v,numMeasures,beats,beatType)),
    sections:[], slurs:[], ties:[], marks:[], _savedAt:null, _cloudId:null,
    lyricLayout:'inline', lyricDuplication:'per-voice-copy',
    verses:[], navigationMarkers:[], instrumentalMeasures:[], repeats:[], voltas:[],
    // Modulations — a SPECIFIC NOTE's position where the key changes,
    // not a measure boundary. `key` is what's active starting exactly at
    // that note (and every note after it, until the next entry or the
    // end of the score). `score.key` above remains the STARTING key
    // (the key in effect before the first entry here).
    // { measureIdx, beatIdx, eventIdx, key }, sorted ascending by position.
    keyChanges: [],
  }
}

// ── Key-change position helpers ─────────────────────────────────────────────
// A modulation is anchored to an exact NOTE (measure, beat, event), not a
// bar line — real tonic sol-fa scores pivot key mid-bar, on whatever note
// the composer chose as the bridge. These helpers compare/resolve those
// positions.
function comparePos(a, b) {
  if (a.measureIdx !== b.measureIdx) return a.measureIdx - b.measureIdx
  if (a.beatIdx !== b.beatIdx) return a.beatIdx - b.beatIdx
  return (a.eventIdx || 0) - (b.eventIdx || 0)
}

// The key in effect AT (and from) a given note position — the most recent
// keyChanges entry at or before it, falling back to the score's starting key.
export function resolveKeyAt(score, measureIdx, beatIdx, eventIdx = 0) {
  const changes = score.keyChanges || []
  const here = { measureIdx, beatIdx, eventIdx }
  let active = score.key || 'C'
  for (const c of changes) {
    if (comparePos(c, here) <= 0) active = c.key
    else break
  }
  return active
}

// The key in effect immediately BEFORE a given position — i.e. what a
// singer would have been reading right up until this note. Used to compute
// the bridge/pivot syllable shown as a superscript at a modulation.
export function resolveKeyBefore(score, measureIdx, beatIdx, eventIdx = 0) {
  const changes = score.keyChanges || []
  const here = { measureIdx, beatIdx, eventIdx }
  let active = score.key || 'C'
  for (const c of changes) {
    if (comparePos(c, here) < 0) active = c.key
    else break
  }
  return active
}

// Reverse of solfaToMidi: given an absolute MIDI pitch and a key, what
// sol-fa syllable names that pitch in that key? Used to compute the pivot
// syllable — e.g. the pitch sung as "r" in G was "s" in D.
const SEMITONE_TO_SOLFA = Object.fromEntries(
  Object.entries(SOLFA_SEMITONES).map(([syl, s]) => [s, syl]),
)
export function midiToSolfaSyllable(midi, key = 'C') {
  const root = KEY_ROOTS[key] ?? 60
  const semis = (((midi - root) % 12) + 12) % 12
  return SEMITONE_TO_SOLFA[semis] ?? 'd'
}

// The bridge/pivot syllable for a modulation: given the note as WRITTEN
// (its syllable + octave, read in the NEW key), what would this same
// pitch have been called in the OLD key? Returns null if there's no real
// key change (nothing to bridge from).
export function bridgeSyllable(syllable, octave, newKey, oldKey) {
  if (!oldKey || !newKey || oldKey === newKey || !syllable) return null
  const midi = solfaToMidi(syllable, octave, newKey)
  return midiToSolfaSyllable(midi, oldKey)
}

// ── MIGRATION from old formats ────────────────────────────────────────────────
export function migrateMeasure(measure) {
  if (!measure) return makeEmptyMeasure(4)
  // An instruction ("text") bar has no beats — leave it exactly as it is
  if (measure.kind === 'text') return measure
  // Already new format (has beats with events arrays)
  if (Array.isArray(measure.beats) && measure.beats[0]?.events) return measure
  // Old slot-based format (beats with slots[])
  if (Array.isArray(measure.beats) && measure.beats[0]?.slots) {
    const nb=measure.beats.length
    const beats=measure.beats.map(b=>{
      const s=b.slots[0]
      if (s&&s.type!=='rest') {
        return {id:uid(), events:[makeEvent(s.type,4,s.syllable,s.octave||0,s.lyric||null)]}
      }
      return makeEmptyBeat()
    })
    return {...measure,beats}
  }
  // Old notes[] format
  const top=measure.timeSignature?.beats||4
  const beats=Array.from({length:top},(_,bi)=>{
    const note=(measure.notes||[]).find(n=>Math.abs(Math.floor(n.beatPos)-bi)<0.01)
    if (note&&note.type!=='rest')
      return {id:uid(),events:[makeEvent(note.type,4,note.syllable||null,note.octave||0,note.lyric||null)]}
    return makeEmptyBeat()
  })
  return {...measure,beats}
}

export function migrateScore(score) {
  if (!score) return buildEmptySolfaScore()
  return {
    ...score,
    slurs: score.slurs || [],
    ties: score.ties || [],
    marks: score.marks || [],
    lyricLayout: score.lyricLayout || 'inline',
    lyricDuplication: score.lyricDuplication || 'per-voice-copy',
    verses: score.verses || [],
    navigationMarkers: score.navigationMarkers || [],
    repeats: score.repeats || [],
    voltas: score.voltas || [],
    instrumentalMeasures: score.instrumentalMeasures || [],
    parts:(score.parts||[]).map(p=>({
      ...p,measures:(p.measures||[]).map(m=>migrateMeasure(m)),
    })),
  }
}

// ── SLASH POSITIONS ───────────────────────────────────────────────────────────
// Returns Set of beat indices (0-based) AFTER which "/" appears.
export function slashPositions(beats,_beatType) {
  const n=beats
  if (n<=3)  return new Set()
  if (n===4) return new Set([1])
  if (n===5) return new Set([2])
  if (n===6) return new Set([2])
  if (n===7) return new Set([3])
  if (n===8) return new Set([3])
  if (n===9) return new Set([2,5])
  if (n===10)return new Set([4])
  if (n===12)return new Set([2,5,8])
  return new Set()
}

// ── BEAT MATH ────────────────────────────────────────────────────────────────
// Given a beat's events array, return the total quarter-units used
export function beatUsed(events) {
  return (events||[]).reduce((s,e)=>s+e.duration,0)
}

// Given a beat, return remaining quarter-units available (max 4)
export function beatRemaining(beat) {
  return 4 - beatUsed(beat?.events||[])
}

// Change one event's length inside a beat. Pure: returns the beat's new events, or null when
// nothing should change (same length, a triplet beat, no room, or a note is in the way).
//
//   · a REST re-tiles its empty span into slots of the new size, so choosing Half on an empty beat
//     gives two half slots (the dot appears), Quarter gives four, ¾ gives ¾ + ¼ — and each slot
//     can then be filled, or left empty;
//   · a NOTE / SUSTAIN grows over the empty slots after it (never over another note) and, when it
//     shrinks, the freed time becomes empty slots of the new size.
export function retimeEvent(events, idx, newDur) {
  const evs = events || []
  const ev = evs[idx]
  if (!ev || !(newDur >= 1 && newDur <= 4) || ev.duration === newDur) return null
  if (evs.some(e => e.tuplet)) return null
  const rest = (d) => makeEvent('rest', d)
  const before = evs.slice(0, idx)
  const start = before.reduce((a, e) => a + e.duration, 0)
  const after = evs.slice(idx + 1)

  if (ev.type === 'rest') {
    let span = ev.duration, j = 0
    while (span < newDur && j < after.length && after[j].type === 'rest') { span += after[j].duration; j++ }
    if (span < newDur) return null
    const slots = [newDur, ...tileSlots(span - newDur, newDur)]
    return [...before, ...slots.map((d, k) => k === 0 ? { ...ev, duration: d } : rest(d)), ...after.slice(j)]
  }

  const oldEnd = start + ev.duration, newEnd = start + newDur
  if (newEnd > 4) return null
  if (newDur < ev.duration) {
    return [...before, { ...ev, duration: newDur }, ...tileSlots(oldEnd - newEnd, newDur).map(rest), ...after]
  }
  // grow: swallow the empty slots in the way, but stop at a note
  let cursor = oldEnd, j = 0
  const tail = []
  while (cursor < newEnd && j < after.length) {
    const nx = after[j]
    if (nx.type !== 'rest') return null
    const nxEnd = cursor + nx.duration
    if (nxEnd > newEnd) tail.push(rest(nxEnd - newEnd))
    cursor = nxEnd; j++
  }
  if (cursor < newEnd) return null
  return [...before, { ...ev, duration: newDur }, ...tail, ...after.slice(j)]
}

// ── STORE ────────────────────────────────────────────────────────────────────
export const useSolfaStore = create((set,get) => ({
  score:              buildEmptySolfaScore(),
  selectedPartId:     null,
  selectedMeasureIdx: null,
  selectedBeatIdx:    null,
  selectedEventIdx:   null,   // which event within the beat
  inputMode:          'select',
  selectedDuration:   4,      // quarter-units: 4=whole, 3=3/4, 2=half, 1=quarter
  selectedOctave:     0,
  _undoStack:         [],

  // A selected mark (tempo / dynamic / expression text) or navigation marker (D.C., D.S., Fine,
  // segno, coda, verse tag): { kind: 'mark' | 'nav', id } | null — it can be dragged or deleted.
  selectedMarking:    null,

  // Slur placement state
  slurStart:          null,   // { partId, measureIdx, beatIdx, eventIdx } | null
  // Tie placement state — same shape as slurStart, but a tie only connects
  // two notes of the IDENTICAL pitch (that's what makes it a tie and not
  // a slur), enforced in addTie() below.
  tieStart:           null,

  setTitle:   t  => set(s=>({score:{...s.score,title:t}})),
  // The toolbar's composer input already called this action before it
  // existed here — score.composer never had a matching setter defined in
  // this store, so every edit silently failed (or threw, depending on
  // React's error boundaries) instead of actually saving anything.
  setComposer: c => set(s=>({score:{...s.score,composer:c}})),
  setArranger: a => set(s=>({score:{...s.score,arranger:a}})),
  setCopyright: c => set(s=>({score:{...s.score,copyright:c}})),
  setCcli:     c => set(s=>({score:{...s.score,ccli:c}})),
  setPageSettings: patch => set(s=>({score:{...s.score,pageSettings:{...s.score.pageSettings,...patch}}})),
  // DEPRECATED for mid-score use: rewrites the score's starting key only —
  // it does NOT touch any measure's key. Kept for score creation (Wizard)
  // where there's nothing to modulate from yet. For modulating partway
  // through a piece, use changeKeyAt() below.
  setKey:     k  => set(s=>({score:{...s.score,key:k}})),
  setTempo:   t  => set(s=>({score:{...s.score,tempo:t}})),
  setCloudId: id => set(s=>({score:{...s.score,_cloudId:id}})),
  setInputMode:       m => set({inputMode:m, slurStart: m !== 'slur' ? null : get().slurStart, tieStart: m !== 'tie' ? null : get().tieStart}),
  setSelectedDuration:d => set({selectedDuration:d}),
  setSelectedOctave:  o => set({selectedOctave:o}),

  // ── Slur actions ─────────────────────────────────────────────────────────
  setSlurStart: (ref) => set({ slurStart: ref }),
  clearSlurStart: () => set({ slurStart: null }),

  addSlur: (partId, startMeasure, startBeat, startEvent, endMeasure, endBeat, endEvent) => {
    get()._snapshot()
    const slur = {
      id: uid(), partId,
      startMeasure, startBeat, startEvent,
      endMeasure, endBeat, endEvent,
    }
    set(s => ({ score: { ...s.score, slurs: [...(s.score.slurs||[]), slur] } }))
  },

  removeSlur: (slurId) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, slurs: (s.score.slurs||[]).filter(sl => sl.id !== slurId) } }))
  },

  // ── Tie actions ──────────────────────────────────────────────────────────
  // A tie looks like a slur (a curved connecting line) but means something
  // different: it joins two notes of the SAME pitch to extend one sung
  // duration across a beat or bar line, rather than phrasing across
  // different pitches. addTie() enforces that — same syllable AND same
  // octave — and refuses (returns false) otherwise, so a tie can never be
  // planted between two different notes by mistake.
  setTieStart: (ref) => set({ tieStart: ref }),
  clearTieStart: () => set({ tieStart: null }),

  addTie: (partId, startMeasure, startBeat, startEvent, endMeasure, endBeat, endEvent) => {
    const s = get()
    const part = s.score.parts.find(p => p.id === partId)
    const startEv = part?.measures[startMeasure]?.beats[startBeat]?.events[startEvent]
    const endEv = part?.measures[endMeasure]?.beats[endBeat]?.events[endEvent]
    if (!startEv || !endEv || startEv.type !== 'note' || endEv.type !== 'note') return false
    if (startEv.syllable !== endEv.syllable || (startEv.octave || 0) !== (endEv.octave || 0)) return false
    get()._snapshot()
    const tie = { id: uid(), partId, startMeasure, startBeat, startEvent, endMeasure, endBeat, endEvent }
    set(st => ({ score: { ...st.score, ties: [...(st.score.ties||[]), tie] } }))
    return true
  },

  removeTie: (tieId) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, ties: (s.score.ties||[]).filter(t => t.id !== tieId) } }))
  },

  // ── Active part (sidebar "Parts" tab) ─────────────────────────────────────
  setActivePart: (partId) => set({ selectedPartId: partId }),

  // ── Parts ────────────────────────────────────────────────────────────────
  addPart: (voice) => {
    const before = get().score
    const next = addPartToScore(before, voice)
    if (next === before) return
    get()._snapshot()
    const added = next.parts.find(p => !before.parts.some(q => q.id === p.id))
    set({ score: next, selectedPartId: added?.id ?? get().selectedPartId })
  },
  removePart: (partId) => {
    const before = get().score
    const next = removePartFromScore(before, partId)
    if (next === before) return
    get()._snapshot()
    const i = before.parts.findIndex(p => p.id === partId)
    const neighbour = next.parts[Math.min(i, next.parts.length - 1)]
    set({ score: next, ...(get().selectedPartId === partId ? { selectedPartId: neighbour?.id ?? null } : {}) })
  },
  movePart: (partId, dir) => {
    const before = get().score
    const next = movePartInScore(before, partId, dir)
    if (next === before) return
    get()._snapshot()
    set({ score: next })
  },

  // Shifts every 'note' event in one part by a full octave (dir = +1 or
  // -1). Sustain/rest events carry no pitch of their own so there's
  // nothing on them to shift — they just continue whatever the
  // (now-shifted) preceding note is. Meant for exactly the case above:
  // fixing a part that got entered at the wrong default octave, in one
  // action instead of hand-editing every note.
  transposePartOctave: (partId, dir) => {
    get()._snapshot()
    set(s => ({
      score: {
        ...s.score,
        parts: s.score.parts.map(p => {
          if (p.id !== partId) return p
          return {
            ...p,
            measures: p.measures.map(m => ({
              ...m,
              beats: (m.beats || []).map(b => ({
                ...b,
                events: (b.events || []).map(ev =>
                  ev.type === 'note' ? { ...ev, octave: (ev.octave || 0) + dir } : ev
                ),
              })),
            })),
          }
        }),
      },
    }))
  },

  // ── Marks: tempo text / dynamics / expression text pinned above a beat ────
  addMark: (partId, measureIdx, beatIdx, value, kind='text') => {
    if (partId==null || measureIdx==null || beatIdx==null) return
    get()._snapshot()
    const mark = { id: uid(), partId, measureIdx, beatIdx, value, kind }
    set(s => ({ score: { ...s.score, marks: [...(s.score.marks||[]), mark] } }))
  },

  removeMark: (markId) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, marks: (s.score.marks||[]).filter(m => m.id !== markId) }, selectedMarking: s.selectedMarking?.id === markId ? null : s.selectedMarking }))
  },

  // ── Lyric layout system ────────────────────────────────────────────────────
  setLyricLayout: (layout) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, lyricLayout: layout } }))
  },

  setLyricDuplication: (mode) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, lyricDuplication: mode } }))
  },

  // ── Verses ─────────────────────────────────────────────────────────────────
  // See utils/lyricVerses.js for the data model. Verse 1 lives in event.lyric;
  // verses 2+ live in event.lyrics[n]. score.verses holds each verse's SETTINGS
  // (where it prints, under which voices) and, for "below score" verses, text.

  // Which verse a click under a note writes to (transient — not saved).
  activeLyricVerse: 1,
  setActiveLyricVerse: (n) => set({ activeLyricVerse: n }),

  addVerse: (label) => {
    get()._snapshot()
    const number = nextVerseNumber(get().score)
    set(s => ({
      activeLyricVerse: number,
      score: { ...s.score, verses: [
        ...(s.score.verses || []),
        { number, tag: `${number}.`, label: label || `Verse ${number}`, placement: 'inline', voices: 'auto', text: '' },
      ] },
    }))
    return number
  },

  // Create-or-update a verse's settings (verse 1 has no entry until changed).
  // Live text edits pass snapshot=false so typing isn't one undo step per key.
  setVerseProps: (number, patch, snapshot = true) => {
    if (snapshot) get()._snapshot()
    set(s => {
      const verses = s.score.verses || []
      const exists = verses.some(v => v.number === number)
      const base = { number, tag: `${number}.`, label: `Verse ${number}`, placement: 'inline', voices: 'auto', text: '' }
      const next = exists
        ? verses.map(v => v.number === number ? { ...v, ...patch } : v)
        : [...verses, { ...base, ...patch }]
      return { score: { ...s.score, verses: next } }
    })
  },

  // kept for older call sites
  updateVerse: (number, patch) => get().setVerseProps(number, patch, false),

  // Removing a verse also removes the syllables typed under notes for it.
  removeVerse: (number) => {
    if (number === 1) return
    get()._snapshot()
    set(s => ({
      activeLyricVerse: s.activeLyricVerse === number ? 1 : s.activeLyricVerse,
      score: {
        ...s.score,
        verses: (s.score.verses||[]).filter(v => v.number !== number),
        parts: s.score.parts.map(p => ({ ...p, measures: p.measures.map(m0 => {
          const m = migrateMeasure(m0)
          return { ...m, beats: m.beats.map(b => ({ ...b, events: b.events.map(ev =>
            ev.lyrics && ev.lyrics[number] ? withNoteLyric(ev, number, '') : ev) })) }
        }) })),
      },
    }))
  },

  // Spread typed lyrics over the NOTES of one or more voices, one syllable per
  // note, starting at `fromMeasure`. Whatever the verse already had from that
  // point on is replaced, so running it twice gives the same result.
  fillVerseFromText: (partIds, verse, text, fromMeasure = 0) => {
    const ids = Array.isArray(partIds) ? partIds : [partIds]
    const tokens = splitLyricText(text)
    get()._snapshot()
    set(s => ({
      score: { ...s.score, parts: s.score.parts.map(p => {
        if (!ids.includes(p.id)) return p
        let k = 0
        const measures = p.measures.map((m0, mi) => {
          if (mi < fromMeasure) return m0
          const m = migrateMeasure(m0)
          return { ...m, beats: m.beats.map(b => ({ ...b, events: b.events.map(ev => {
            if (ev.type !== 'note') return ev
            const tok = k < tokens.length ? tokens[k] : ''
            k++
            return withNoteLyric(ev, verse, tok)
          }) })) }
        })
        return { ...p, measures }
      }) },
    }))
  },

  // beatIdx / eventIdx / partId: the NOTE the marker sits on (Segno, Coda, D.S., D.C.,
  // Fine, To Coda ... act at that note, not at the bar). Omit them for a bar-level marker.
  addNavigationMarker: (type, atMeasure, label, verseNumber=null, beatIdx=null, eventIdx=null, partId=null) => {
    if (atMeasure==null) return
    get()._snapshot()
    const onNote = beatIdx != null
    set(s => ({ score: { ...s.score, navigationMarkers: [...(s.score.navigationMarkers||[]), { id: uid(), type, atMeasure, label, verseNumber, ...(onNote ? { beatIdx, eventIdx: eventIdx || 0, partId } : {}) }] } }))
  },

  // ── Repeats & numbered endings (1st / 2nd time brackets) ──────────────────
  addRepeat: (start, end) => {
    if (start == null) return
    const e = Math.max(start, end ?? start)
    get()._snapshot()
    set(s => ({ score: { ...s.score, repeats: [...(s.score.repeats||[]), { id: uid(), start, end: e }] } }))
  },
  updateRepeat: (id, patch) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, repeats: (s.score.repeats||[]).map(r => r.id === id ? { ...r, ...patch } : r) } }))
  },
  removeRepeat: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, repeats: (s.score.repeats||[]).filter(r => r.id !== id) } }))
  },
  // numbers: passes the bracket plays on, e.g. [1] or [1,2]. A bracket that
  // plays on pass 1 and ends where no repeat ends gets a repeat added there
  // (back to the start of the piece, or just after the previous repeat).
  addVolta: (startMeasure, endMeasure, numbers=[1], label=null) => {
    if (startMeasure == null) return
    const end = Math.max(startMeasure, endMeasure ?? startMeasure)
    const nums = [...new Set((numbers||[1]).map(Number).filter(n => n >= 1))].sort((a,b)=>a-b)
    if (!nums.length) return
    get()._snapshot()
    set(s => {
      const sc = s.score
      let repeats = sc.repeats || []
      if (nums[0] === 1 && !repeats.some(r => r.end === end)) {
        const prev = repeats.filter(r => r.end < startMeasure).reduce((m, r) => Math.max(m, r.end + 1), 0)
        // implicit: only drives playback — no repeat signs are drawn, the barlines stay as they are
        repeats = [...repeats, { id: uid(), start: Math.min(prev, startMeasure), end, implicit: true }]
      }
      return { score: { ...sc, repeats, voltas: [...(sc.voltas||[]), { id: uid(), startMeasure, endMeasure: end, numbers: nums, label: label || null }] } }
    })
  },
  updateVolta: (id, patch) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, voltas: (s.score.voltas||[]).map(v => v.id === id ? { ...v, ...patch } : v) } }))
  },
  removeVolta: (id) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, voltas: (s.score.voltas||[]).filter(v => v.id !== id) } }))
  },

  removeNavigationMarker: (markerId) => {
    get()._snapshot()
    set(s => ({ score: { ...s.score, navigationMarkers: (s.score.navigationMarkers||[]).filter(m => m.id !== markerId) }, selectedMarking: s.selectedMarking?.id === markerId ? null : s.selectedMarking }))
  },

  toggleInstrumentalMeasure: (measureIdx) => {
    get()._snapshot()
    set(s => {
      const cur = s.score.instrumentalMeasures || []
      const next = cur.includes(measureIdx) ? cur.filter(m => m !== measureIdx) : [...cur, measureIdx]
      return { score: { ...s.score, instrumentalMeasures: next } }
    })
  },

  loadScore: rawScore => {
    const score=migrateScore(rawScore)
    set({score,selectedPartId:score.parts[0]?.id??null,
      selectedMeasureIdx:null,selectedBeatIdx:null,selectedEventIdx:null})
  },

  // Select an event within a beat
  selectEvent: (partId,measureIdx,beatIdx,eventIdx) => set({
    selectedPartId:partId, selectedMeasureIdx:measureIdx,
    selectedBeatIdx:beatIdx, selectedEventIdx:eventIdx,
    selectedMarking:null,
  }),

  // ── Marks & navigation markers: select / drag ───────────────────────────────
  selectMarking: (kind, id) => set({ selectedMarking: { kind, id } }),
  clearMarkingSelection: () => set({ selectedMarking: null }),
  // offset = { x, y } in score pixels, added to the automatic position; null puts it back.
  setMarkingOffset: (kind, id, offset) => {
    const key = kind === 'nav' ? 'navigationMarkers' : kind === 'mark' ? 'marks' : null
    if (!key || !(get().score[key] || []).some(m => m.id === id)) return
    get()._snapshot()
    set(s => ({ score: { ...s.score, [key]: (s.score[key] || []).map(m => {
      if (m.id !== id) return m
      const { offset: _o, ...rest } = m
      return offset ? { ...rest, offset: { x: +offset.x || 0, y: +offset.y || 0 } } : rest
    }) } }))
  },
  clearSelection: () => set({
    selectedPartId:null,selectedMeasureIdx:null,selectedBeatIdx:null,selectedEventIdx:null,
  }),

  // ── Unsaved-changes tracking ────────────────────────────────────────────
  isDirty: false,
  markSaved: () => set({ isDirty: false }),

  _snapshot: () => {
    const {score,_undoStack}=get()
    set({_undoStack:[..._undoStack.slice(-30),JSON.parse(JSON.stringify(score))], isDirty:true})
  },
  undo: () => {
    const {_undoStack}=get()
    if (!_undoStack.length) return
    set({score:_undoStack[_undoStack.length-1],_undoStack:_undoStack.slice(0,-1), isDirty:true})
  },

  // ── Place a note/rest/sustain event into a beat ───────────────────────────
  // This replaces whatever was at the cursor position (beatIdx) with a new
  // event of the given syllable and selectedDuration, adjusting the beat's
  // event array so it always sums to 4.
  //
  // Strategy:
  //   1. Start fresh: the beat gets one rest of duration 4.
  //   2. If there are existing events we want to keep, we preserve them.
  //   But the simplest correct model:
  //   - placeEvent inserts at beatOffset (quarter-unit offset within beat).
  //   - It removes any events that overlap, then fills the rest with rests.
  // Directly sets ONE event by index — preserves that event's existing
  // duration/tuplet tags untouched. placeEvent() (below) rebuilds the whole
  // beat around a beatOffset+duration from the toolbar's global duration
  // preset, which works for normal input but is WRONG for a triplet slot:
  // it would overwrite the slot's 4/3 duration with the preset's value and
  // silently drop the tuplet tag from neighbouring slots during its gap-
  // filling pass. Used specifically when the selected event is a triplet
  // member (see doInsert/doRest/doSustain in SolfaApp).
  setEventInPlace: (partId, measureIdx, beatIdx, eventIdx, type, syllable, octave) => {
    get()._snapshot()
    set(s => {
      const parts = s.score.parts.map(p => {
        if (p.id !== partId) return p
        const measures = p.measures.map((m, mi) => {
          if (mi !== measureIdx) return m
          const beats = m.beats.map((b, bi) => {
            if (bi !== beatIdx) return b
            const events = (b.events || []).map((ev, ei) =>
              ei === eventIdx
                ? { ...ev, type, syllable: syllable || null, octave: octave || 0 }
                : ev,
            )
            return { ...b, events }
          })
          return { ...m, beats }
        })
        return { ...p, measures }
      })
      return { score: { ...s.score, parts } }
    })
  },

  // Shifts the currently selected event's pitch through the full 12-
  // semitone chromatic cycle (d, de, r, ri, m, f, fe, s, se, l, ta, t), not
  // just the 7 diatonic scale degrees — dir is +1 or -1.
  //
  // Only acts on 'note' events. A 'sustain' event has no pitch of its own
  // (it inherits whatever the 'note' event it continues from was singing —
  // see the CORE MODEL comment at the top of this file), so shifting one
  // in isolation would just detach it from the note it's supposed to be
  // continuing; that needs walking back to the originating note instead,
  // which isn't handled yet. Rests have no pitch to shift at all.
  shiftSelectedEventChromatic: (dir) => {
    const { score, selectedPartId, selectedMeasureIdx, selectedBeatIdx, selectedEventIdx } = get()
    if (selectedPartId == null || selectedMeasureIdx == null || selectedBeatIdx == null || selectedEventIdx == null) return
    const part = score.parts.find(p => p.id === selectedPartId)
    const meas = migrateMeasure(part?.measures?.[selectedMeasureIdx])
    const ev = meas?.beats?.[selectedBeatIdx]?.events?.[selectedEventIdx]
    if (!ev || ev.type !== 'note' || !ev.syllable) return
    const { syllable, octave } = shiftSolfaChromatic(ev.syllable, ev.octave || 0, dir)
    get().setEventInPlace(selectedPartId, selectedMeasureIdx, selectedBeatIdx, selectedEventIdx, 'note', syllable, octave)
  },

  placeEvent: (partId,measureIdx,beatIdx,beatOffset,syllable,duration) => {
    get()._snapshot()
    const st=get()
    const dur = duration!==undefined ? duration : st.selectedDuration
    const oct = st.selectedOctave
    const type = syllable ? 'note' : 'rest'

    set(s=>{
      const parts=s.score.parts.map(p=>{
        if (p.id!==partId) return p
        const measures=p.measures.map((m,mi)=>{
          if (mi!==measureIdx) return m
          const beats=m.beats.map((b,bi)=>{
            if (bi!==beatIdx) return b

            // Build new events array:
            // Remove events that overlap [beatOffset, beatOffset+dur)
            // then insert the new event, then fill gaps with rests
            const existing=b.events||[makeEvent('rest',4)]
            const newEnd=beatOffset+dur
            const kept=[]
            let cursor=0

            for (const ev of existing) {
              const evEnd=cursor+ev.duration
              // Does this event overlap the new range?
              if (evEnd<=beatOffset || cursor>=newEnd) {
                // no overlap — keep it
                kept.push({...ev, _start:cursor})
              }
              cursor+=ev.duration
            }

            // Rebuild events array with kept events + new event + rests for gaps
            const newEvent=makeEvent(type,dur,syllable||null,oct,null)
            const allEvents=[
              ...kept.map(e=>({...e})),
              {_start:beatOffset, ...newEvent},
            ].sort((a,b)=>a._start-b._start)

            // Fill gaps
            const final=[]
            let pos=0
            for (const ev of allEvents) {
              const st2=ev._start
              if (st2>pos) final.push(makeEvent('rest',st2-pos))
              const evDur=ev.duration
              const cleanEv={...ev}
              delete cleanEv._start
              final.push(cleanEv)
              pos=st2+evDur
            }
            if (pos<4) final.push(makeEvent('rest',4-pos))

            return {...b, events:final}
          })
          return {...m,beats}
        })
        return {...p,measures}
      })
      return {score:{...s.score,parts}}
    })
  },

  // ── Triplet (tonic sol-fa: three equal parts of one beat, e.g. d'r'm) ──────
  // Replaces the ENTIRE selected beat with 3 empty rest slots that share a
  // tuplet tag — the renderer separates them with an apostrophe (') instead
  // of the normal comma/dot subdivision marks, matching standard tonic
  // sol-fa triplet notation. Each slot's `duration` is 4/3 (three equal
  // thirds of a beat's 4 quarter-units) — deliberately non-integer, but the
  // three always sum to exactly one beat's capacity, so nothing downstream
  // that already sums event durations needs to change.
  insertTriplet: (partId, measureIdx, beatIdx) => {
    get()._snapshot()
    const groupId = uid()
    set(s => {
      const parts = s.score.parts.map(p => {
        if (p.id !== partId) return p
        const measures = p.measures.map((m, mi) => {
          if (mi !== measureIdx) return m
          const beats = m.beats.map((b, bi) => {
            if (bi !== beatIdx) return b
            const events = [0, 1, 2].map(i => ({
              ...makeEvent('rest', 4 / 3, null, 0, null),
              tuplet: { num: 3, den: 2, groupId },
              tripletIndex: i,
              tripletOf: 3,
            }))
            return { ...b, events }
          })
          return { ...m, beats }
        })
        return { ...p, measures }
      })
      return { score: { ...s.score, parts } }
    })
    // Select the first triplet slot so the user can start typing pitches
    // straight into it.
    set({ selectedPartId: partId, selectedMeasureIdx: measureIdx, selectedBeatIdx: beatIdx, selectedEventIdx: 0 })
  },

  // Place a sustain/hold into the beat at beatOffset
  placeSustain: (partId,measureIdx,beatIdx,beatOffset,duration) => {
    const st=get()
    const dur=duration!==undefined?duration:st.selectedDuration
    get().placeEvent(partId,measureIdx,beatIdx,beatOffset,null,dur)
    // Then mark it as sustain
    set(s=>{
      const parts=s.score.parts.map(p=>{
        if (p.id!==partId) return p
        const measures=p.measures.map((m,mi)=>{
          if (mi!==measureIdx) return m
          const beats=m.beats.map((b,bi)=>{
            if (bi!==beatIdx) return b
            const events=b.events.map(ev=>{
              // find the event at beatOffset
              let pos=0
              let found=false
              for (const e of b.events) {
                if (pos===beatOffset) { found=true; break }
                pos+=e.duration
              }
              return ev
            })
            // Actually just update the event at beatOffset
            let pos=0
            const updEvents=b.events.map(ev=>{
              const start=pos
              pos+=ev.duration
              if (start===beatOffset) return {...ev,type:'sustain',syllable:null}
              return ev
            })
            return {...b,events:updEvents}
          })
          return {...m,beats}
        })
        return {...p,measures}
      })
      return {score:{...s.score,parts}}
    })
  },

  // Change the duration of a selected event
  changeEventDuration: (partId,measureIdx,beatIdx,eventIdx,newDuration) => {
    const cur = get().score.parts.find(p=>p.id===partId)?.measures?.[measureIdx]?.beats?.[beatIdx]
    const next = retimeEvent(cur?.events, eventIdx, newDuration)
    if (!next) return
    get()._snapshot()
    set(s=>({score:{...s.score,parts:s.score.parts.map(p=>p.id!==partId?p:{...p,
      measures:p.measures.map((m,mi)=>mi!==measureIdx?m:{...m,
        beats:m.beats.map((b,bi)=>bi!==beatIdx?b:{...b,events:next})})})}}))
  },

  // Change octave of selected event
  changeEventOctave: (partId,measureIdx,beatIdx,eventIdx,newOctave) => {
    get()._snapshot()
    set(s=>{
      const parts=s.score.parts.map(p=>{
        if (p.id!==partId) return p
        const measures=p.measures.map((m,mi)=>{
          if (mi!==measureIdx) return m
          const beats=m.beats.map((b,bi)=>{
            if (bi!==beatIdx) return b
            const events=b.events.map((ev,ei)=>ei===eventIdx?{...ev,octave:newOctave}:ev)
            return {...b,events}
          })
          return {...m,beats}
        })
        return {...p,measures}
      })
      return {score:{...s.score,parts}}
    })
  },

  setLyric: (partId,measureIdx,beatIdx,eventIdx,lyric,verse=1) => {
    set(s=>{
      const parts=s.score.parts.map(p=>{
        if (p.id!==partId) return p
        const measures=p.measures.map((m,mi)=>{
          if (mi!==measureIdx) return m
          const beats=m.beats.map((b,bi)=>{
            if (bi!==beatIdx) return b
            const events=b.events.map((ev,ei)=>ei===eventIdx?withNoteLyric(ev,verse,lyric):ev)
            return {...b,events}
          })
          return {...m,beats}
        })
        return {...p,measures}
      })
      return {score:{...s.score,parts}}
    })
  },

  // ── Measures ──────────────────────────────────────────────────────────────
  // Delete selected event — replaces it with a rest of same duration,
  // then merges adjacent rests so the beat stays clean.
  deleteEvent: (partId, measureIdx, beatIdx, eventIdx) => {
    get()._snapshot()
    set(s => {
      const parts = s.score.parts.map(p => {
        if (p.id !== partId) return p
        const measures = p.measures.map((m, mi) => {
          if (mi !== measureIdx) return m
          const beats = m.beats.map((b, bi) => {
            if (bi !== beatIdx) return b
            const events = [...(b.events || [])]
            if (eventIdx >= events.length) return b
            // Replace with rest of same duration
            const ev = events[eventIdx]
            events[eventIdx] = { id: crypto.randomUUID(), type: 'rest',
              syllable: null, octave: 0, lyric: null, duration: ev.duration }
            // Merge adjacent rests
            const merged = []
            for (const e of events) {
              const last = merged[merged.length - 1]
              if (last && last.type === 'rest' && e.type === 'rest') {
                last.duration += e.duration
              } else {
                merged.push({...e})
              }
            }
            return { ...b, events: merged }
          })
          return { ...m, beats }
        })
        return { ...p, measures }
      })
      return { score: { ...s.score, parts } }
    })
  },

  // ── Instruction ("text") bars ──────────────────────────────────────────────
  // Insert a text bar AFTER bar `afterIdx` (or at the end when null). It spans
  // every voice. Returns the new bar's index. One undo step.
  insertTextBar: (afterIdx = null, text = '') => {
    get()._snapshot()
    let newIdx = 0
    set(s => {
      const ref = s.score.parts[0]?.measures || []
      newIdx = afterIdx == null ? ref.length : Math.min(ref.length, afterIdx + 1)
      // inherit the meter of the bar it follows so no meter-change marker appears
      const before = ref[Math.max(0, newIdx - 1)]
      const ts = before?.timeSignature || s.score.timeSignature
      const parts = s.score.parts.map(p => {
        const ms = [...p.measures]
        ms.splice(newIdx, 0, makeTextMeasure(text, ts))
        return { ...p, measures: ms }
      })
      const shifted = shiftMeasureRefs({ ...s.score, parts }, newIdx, +1)
      return { score: shifted, selectedMeasureIdx: newIdx, selectedBeatIdx: null, selectedEventIdx: null }
    })
    return newIdx
  },

  // Edit a text bar (all voices share the same text). `snapshot` false while
  // typing so a keystroke isn't an undo step; the editor commits with true.
  setTextBar: (measureIdx, patch, snapshot = true) => {
    if (snapshot) get()._snapshot()
    set(s => ({
      score: { ...s.score, parts: s.score.parts.map(p => ({
        ...p,
        measures: p.measures.map((m, i) => (i === measureIdx && m.kind === 'text') ? { ...m, ...patch } : m),
      })) },
    }))
  },

  addMeasure: () => {
    set(s=>{
      // Inherit whatever time signature is currently active at the END of
      // the score (the last measure's own ts), not the score-wide starting
      // one — so appending bars after a mid-score meter change keeps that
      // meter going. Key doesn't need this: it's resolved per-note via
      // resolveKeyAt(), which already looks past the end of the measures
      // array correctly (falls back to the last keyChanges entry).
      const lastM = s.score.parts[0]?.measures?.[s.score.parts[0].measures.length - 1]
      const beats = lastM?.timeSignature?.beats || s.score.timeSignature.beats
      const beatType = lastM?.timeSignature?.beatType || s.score.timeSignature.beatType || 4
      const parts=s.score.parts.map(p=>({
        ...p,measures:[...p.measures,{ ...makeEmptyMeasure(beats), timeSignature: { beats, beatType } }],
      }))
      return {score:{...s.score,parts}}
    })
  },

  deleteMeasure: (measureIdx) => {
    const {score,selectedMeasureIdx}=get()
    const numM=score.parts[0]?.measures?.length||0
    if (numM<=1) return
    get()._snapshot()
    const idx=measureIdx!==undefined?measureIdx:selectedMeasureIdx!==null?selectedMeasureIdx:numM-1
    const newSel=Math.max(0,Math.min(idx,numM-2))
    set(s=>{
      const parts=s.score.parts.map(p=>({
        ...p,measures:p.measures.filter((_,i)=>i!==idx),
      }))
      // a score always keeps at least one real (non-text) bar
      if (!parts[0].measures.some(m => m.kind !== 'text')) return {}
      return {score:shiftMeasureRefs({...s.score,parts}, idx, -1),selectedMeasureIdx:newSel,selectedBeatIdx:null,selectedEventIdx:null}
    })
  },

  // DEPRECATED: applies to the whole score, every measure, every part.
  // Kept only so any leftover call sites don't crash. New UI should use
  // changeTimeSigAt() below, which matches how notation software actually
  // treats time signatures — as a per-measure event, not a global setting.
  changeTimeSig: (newBeats,newBeatType) => {
    set(s=>{
      const ts={beats:newBeats,beatType:newBeatType}
      const parts=s.score.parts.map(p=>({
        ...p,
        measures:p.measures.map(m=>{
          if (m.kind === 'text') return m
          let beats=[...(m.beats||[])]
          while (beats.length<newBeats) beats.push(makeEmptyBeat())
          if (beats.length>newBeats) beats=beats.slice(0,newBeats)
          return {...m,timeSignature:ts,beats}
        }),
      }))
      return {score:{...s.score,timeSignature:ts,parts}}
    })
  },

  // Inserts/replaces a time signature starting at `measureIdx`, in effect
  // until the next measure that already has its own explicit change (or
  // the end of the score) — exactly like inserting a time signature change
  // in notation software. Measures before `measureIdx` are untouched.
  changeTimeSigAt: (measureIdx, newBeats, newBeatType) => {
    get()._snapshot()
    set(s => {
      const ts = { beats: newBeats, beatType: newBeatType }
      const ref = s.score.parts[0]?.measures || []
      // Find the next measure (after this one) that's already an explicit
      // change point — our new section runs up to, but not including, it.
      let endIdx = ref.length
      for (let i = measureIdx + 1; i < ref.length; i++) {
        if (ref[i]?.timeSigChange) { endIdx = i; break }
      }
      const parts = s.score.parts.map(p => ({
        ...p,
        measures: p.measures.map((m, i) => {
          if (i < measureIdx || i >= endIdx) return m
          // a text bar has no beats; it just follows the meter around it
          if (m.kind === 'text') return { ...m, timeSignature: ts }
          let beats = [...(m.beats || [])]
          while (beats.length < newBeats) beats.push(makeEmptyBeat())
          if (beats.length > newBeats) beats = beats.slice(0, newBeats)
          return { ...m, timeSignature: ts, beats, timeSigChange: i === measureIdx }
        }),
      }))
      // score.timeSignature represents the piece's *starting* meter (used
      // when appending brand-new measures past the end, and shown in the
      // page header) — only move it if the change point is bar 1 itself.
      const scoreTs = measureIdx === 0 ? ts : s.score.timeSignature
      return { score: { ...s.score, timeSignature: scoreTs, parts } }
    })
  },

  // Inserts a modulation (key change) anchored to a SPECIFIC NOTE —
  // measure, beat, and event index — not a bar line. Real sol-fa scores
  // pivot key mid-bar, on whatever note the composer chose as the bridge,
  // so this does NOT snap to measure boundaries like changeTimeSigAt does.
  // Since sol-fa syllables are stored literally (movable-doh), modulating
  // does NOT rewrite any existing note — it only changes which absolute
  // pitch each syllable maps to, from this note onward (affects playback/
  // export pitch, and the "Doh is X" + pivot-syllable superscript shown
  // at this note — see resolveKeyAt/bridgeSyllable above).
  changeKeyAt: (measureIdx, beatIdx, eventIdx, newKey) => {
    get()._snapshot()
    set(s => {
      const pos = { measureIdx, beatIdx, eventIdx: eventIdx || 0 }
      // Bar 1, beat 1, first note = there's nothing to modulate FROM — that
      // just redefines the score's starting key.
      if (measureIdx === 0 && beatIdx === 0 && (eventIdx || 0) === 0) {
        return { score: { ...s.score, key: newKey } }
      }
      const existing = s.score.keyChanges || []
      const withoutThisPos = existing.filter(c => comparePos(c, pos) !== 0)
      const keyChanges = [...withoutThisPos, { ...pos, key: newKey }]
        .sort(comparePos)
      return { score: { ...s.score, keyChanges } }
    })
  },

  // Removes a modulation previously inserted at this exact note position
  // (if any) — the score reverts to whatever key was active before it.
  removeKeyChangeAt: (measureIdx, beatIdx, eventIdx) => {
    get()._snapshot()
    set(s => {
      const pos = { measureIdx, beatIdx, eventIdx: eventIdx || 0 }
      const keyChanges = (s.score.keyChanges || []).filter(c => comparePos(c, pos) !== 0)
      return { score: { ...s.score, keyChanges } }
    })
  },

  addSection: (label,startMeasure,endMeasure) => {
    set(s=>({score:{...s.score,sections:[...s.score.sections,{id:uid(),label,startMeasure,endMeasure}]}}))
  },

  // ── Navigation ────────────────────────────────────────────────────────────
  // Navigates event by event within a beat, then beat by beat, then measure
  navigateEvent: (direction) => {
    const {score,selectedPartId,selectedMeasureIdx,selectedBeatIdx,selectedEventIdx}=get()
    const sel=get().selectEvent

    // instruction (text) bars hold no notes — navigation steps over them
    const firstReal=(score.parts[0]?.measures||[]).findIndex(m=>m.kind!=='text')
    if (selectedPartId===null||selectedMeasureIdx===null||selectedBeatIdx===null) {
      const p=score.parts[0],m=p?.measures[firstReal]
      if (firstReal>=0&&m?.beats[0]) sel(p.id,firstReal,0,0)
      return
    }
    const nextReal=(from)=>{const ms=score.parts[0]?.measures||[];for(let j=from+1;j<ms.length;j++)if(ms[j].kind!=='text')return j;return -1}
    const prevReal=(from)=>{const ms=score.parts[0]?.measures||[];for(let j=from-1;j>=0;j--)if(ms[j].kind!=='text')return j;return -1}
    const pi=score.parts.findIndex(p=>p.id===selectedPartId)
    const part=score.parts[pi]; if (!part) return
    const meas=migrateMeasure(part.measures[selectedMeasureIdx]); if (!meas) return
    const bi=selectedBeatIdx??0
    const ei=selectedEventIdx??0
    const beat=meas.beats[bi]; if (!beat) return
    const evts=beat.events||[]

    if (direction==='right') {
      if (ei<evts.length-1){sel(selectedPartId,selectedMeasureIdx,bi,ei+1);return}
      if (bi<meas.beats.length-1){sel(selectedPartId,selectedMeasureIdx,bi+1,0);return}
      const nj=nextReal(selectedMeasureIdx)
      if (nj>=0){sel(selectedPartId,nj,0,0);return}
    } else if (direction==='left') {
      if (ei>0){sel(selectedPartId,selectedMeasureIdx,bi,ei-1);return}
      if (bi>0){
        const pb=migrateMeasure(part.measures[selectedMeasureIdx])?.beats[bi-1]
        sel(selectedPartId,selectedMeasureIdx,bi-1,(pb?.events?.length||1)-1);return
      }
      const pj=prevReal(selectedMeasureIdx)
      if (pj>=0){
        const pm=migrateMeasure(part.measures[pj])
        const lb=pm.beats[pm.beats.length-1]
        sel(selectedPartId,pj,pm.beats.length-1,(lb?.events?.length||1)-1);return
      }
    } else if (direction==='down') {
      if (pi<score.parts.length-1){
        const np=score.parts[pi+1]
        const nb=migrateMeasure(np.measures[selectedMeasureIdx])?.beats[bi]
        sel(np.id,selectedMeasureIdx,bi,Math.min(ei,(nb?.events?.length||1)-1))
      }
    } else if (direction==='up') {
      if (pi>0){
        const pp=score.parts[pi-1]
        const pb=migrateMeasure(pp.measures[selectedMeasureIdx])?.beats[bi]
        sel(pp.id,selectedMeasureIdx,bi,Math.min(ei,(pb?.events?.length||1)-1))
      }
    }
  },
}))