// src/components/Sidebar/index.jsx
// FaithScore — Sidebar (Palettes / Parts / Layout / Properties)
//
// Layout contract:
//   • The sidebar lives in a normal flex row BELOW the sticky top chrome.
//   • It is NOT position:fixed — that caused it to overlap the toolbar.
//   • It uses `position: sticky; top: 0; height: 100vh - chrome` via
//     `align-self: flex-start` + overflow-y:auto on itself.
//   • The parent (App.jsx) gives it a fixed width; it fills the full
//     remaining height via the flex container being `overflow:hidden`.

import { useState } from 'react'
import { Search } from 'lucide-react'
import { useScoreStore, measureCapacity } from '../../store/scoreStore'
import VersePanel from '../VersePanel'
import InstrumentSelect from '../InstrumentSelect'
import RepeatsPanel from '../RepeatsPanel'
import { verseNumbersInNotes } from '../../utils/lyricVerses'
import { dynamicGlyphs, isJumpText } from '../../layout/placement'
import { CATALOG_GROUPS, entriesOf, searchCatalog } from '../../notation/catalog'
import { ARTICULATION_GLYPH } from '../../notation/glyphs'

const TABS = [
  { id:'palettes',   label:'Palettes'   },
  { id:'parts',      label:'Parts'      },
  { id:'lyrics',     label:'Lyrics'     },
  { id:'layout',     label:'Layout'     },
  { id:'properties', label:'Properties' },
]

// ── Palette item ─────────────────────────────────────────────────────────────
function PaletteItem({ label, onClick, symbol, disabled, active, hint }) {
  return (
    <button onClick={disabled ? undefined : onClick}
      disabled={disabled}
      title={disabled ? 'Select a bar (or bars) first' : (hint || label)}
      style={{
        display:'flex', flexDirection:'column', alignItems:'center',
        justifyContent:'center', gap:2,
        width:56, height:52, border: active ? '1px solid #2563eb' : '1px solid #e5e7eb',
        borderRadius:6, background: active ? '#eff6ff' : (disabled ? '#f9fafb' : 'white'),
        cursor: disabled ? 'not-allowed' : 'pointer',
        fontSize:11, color: disabled ? '#c3c9d4' : '#374151', transition:'all 0.12s',
        padding:'4px 2px', textAlign:'center', lineHeight:1.2,
        opacity: disabled ? 0.55 : 1,
      }}
      onMouseEnter={e => { if (disabled) return; e.currentTarget.style.background='#eff6ff'; e.currentTarget.style.borderColor='#93c5fd' }}
      onMouseLeave={e => { if (disabled) return; e.currentTarget.style.background = active ? '#eff6ff' : 'white'; e.currentTarget.style.borderColor = active ? '#2563eb' : '#e5e7eb' }}
    >
      <span style={{ fontSize:18, lineHeight:1 }}>{symbol}</span>
      <span style={{ fontSize:9.5, color: disabled ? '#c3c9d4' : '#6b7280', marginTop:1 }}>{label}</span>
    </button>
  )
}

// ── Palette section (collapsible) ────────────────────────────────────────────
function PaletteSection({ title, children, defaultOpen = false, forceOpen = false }) {
  const [open0, setOpen] = useState(defaultOpen)
  const open = open0 || forceOpen
  return (
    <div style={{ borderBottom:'1px solid #f0f0f0' }}>
      <button
        onClick={() => setOpen(v => !v)}
        style={{
          width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'7px 12px', border:'none', background:'none',
          cursor:'pointer', fontSize:11.5, fontWeight:700, color:'#1e2433',
          textAlign:'left', letterSpacing:'0.01em',
        }}
        onMouseEnter={e => e.currentTarget.style.background='#f8fafc'}
        onMouseLeave={e => e.currentTarget.style.background='none'}
      >
        <span>{title}</span>
        <span style={{ fontSize:10, color:'#9ca3af', transition:'transform 0.15s',
          transform: open ? 'rotate(180deg)' : 'none' }}>▼</span>
      </button>
      {open && (
        <div style={{
          display:'flex', flexWrap:'wrap', gap:4,
          padding:'4px 10px 10px',
        }}>
          {children}
        </div>
      )}
    </div>
  )
}

// A music-font (Leland) glyph as a palette tile symbol.
const glyph = (ch, size = 28) => (
  <span style={{ fontFamily:'Leland', fontSize:size, lineHeight:'20px', height:20, display:'block', whiteSpace:'nowrap' }}>{ch}</span>
)

// A dynamic drawn exactly as it will be in the score (sffz, rfz, pppp …), shrunk to fit the tile.
const dynamicSymbol = (value) => {
  const g = dynamicGlyphs(value)
  if (!g) return value
  const size = Math.min(20, Math.round(46 / (g.advance / 4)))
  return <span style={{ fontFamily:'Leland', fontSize:size, lineHeight:'20px', height:20, display:'block', whiteSpace:'nowrap' }}>{g.text}</span>
}

// Terms are words, far too long for a 56px tile, so they are compact chips; the meaning shows on hover.
function TermChip({ entry, onPick, disabled }) {
  return (
    <button
      onClick={disabled ? undefined : () => onPick(entry)}
      disabled={disabled}
      title={disabled ? 'Select a bar (or a note) first' : `${entry.text} — ${entry.meaning}`}
      style={{
        padding:'3px 9px', border:'1px solid #e5e7eb', borderRadius:12, background: disabled ? '#f9fafb' : 'white',
        fontSize:11.5, lineHeight:1.35, color: disabled ? '#c3c9d4' : '#374151',
        cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1, transition:'all 0.12s',
      }}
      onMouseEnter={e => { if (disabled) return; e.currentTarget.style.background='#eff6ff'; e.currentTarget.style.borderColor='#93c5fd' }}
      onMouseLeave={e => { if (disabled) return; e.currentTarget.style.background='white'; e.currentTarget.style.borderColor='#e5e7eb' }}
    >{entry.text}</button>
  )
}

// One catalog group as a collapsible section; its sub-headings (Getting faster, Getting slower …) are full-width labels.
function TermGroup({ id, title, onPick, disabled }) {
  const entries = entriesOf(id)
  const subs = []
  entries.forEach(e => { if (subs[subs.length - 1]?.[0] !== e.sub) subs.push([e.sub, []]); subs[subs.length - 1][1].push(e) })
  const showSubs = subs.length > 1
  return (
    <PaletteSection title={`${title} (${entries.length})`}>
      {subs.map(([sub, list]) => (
        <div key={sub} style={{ display:'flex', flexWrap:'wrap', gap:4, flexBasis:'100%' }}>
          {showSubs && <div style={{ flexBasis:'100%', fontSize:10, fontWeight:700, letterSpacing:'0.05em', color:'#9ca3af', textTransform:'uppercase', margin:'4px 0 0' }}>{sub}</div>}
          {list.map(e => <TermChip key={e.id} entry={e} onPick={onPick} disabled={disabled} />)}
        </div>
      ))}
    </PaletteSection>
  )
}

// ── Palettes tab ─────────────────────────────────────────────────────────────
// Dynamics / Articulations / Text / Barlines / Lines all act on whatever is
// currently selected on the scoresheet:
//   • If a single note is selected  → the mark attaches to that note/beat.
//   • Else if a bar (or bar range)  → the mark applies across the whole range.
//   • Else                          → the buttons are disabled (nothing to target).
function PalettesTab({ search }) {
  const score               = useScoreStore(s => s.score)
  const selectedPartId      = useScoreStore(s => s.selectedPartId)
  const selectedMeasureIndex= useScoreStore(s => s.selectedMeasureIndex)
  const selectedMeasureRange= useScoreStore(s => s.selectedMeasureRange)
  const selectedNoteId      = useScoreStore(s => s.selectedNoteId)
  const getSelectedNote     = useScoreStore(s => s.getSelectedNote)
  const getNoteBeatPosition = useScoreStore(s => s.getNoteBeatPosition)

  const addDynamic          = useScoreStore(s => s.addDynamic)
  const removeDynamic       = useScoreStore(s => s.removeDynamic)
  const addHairpin          = useScoreStore(s => s.addHairpin)
  const addStaffText        = useScoreStore(s => s.addStaffText)
  const setBarline          = useScoreStore(s => s.setBarline)
  const addRepeat           = useScoreStore(s => s.addRepeat)
  const updateRepeat        = useScoreStore(s => s.updateRepeat)
  const removeRepeat        = useScoreStore(s => s.removeRepeat)
  const addVolta            = useScoreStore(s => s.addVolta)
  const updateVolta         = useScoreStore(s => s.updateVolta)
  const removeVolta         = useScoreStore(s => s.removeVolta)
  const addOctaveLine       = useScoreStore(s => s.addOctaveLine)
  const setArticulation     = useScoreStore(s => s.setArticulation)
  const applyArticulationToRange = useScoreStore(s => s.applyArticulationToRange)
  const toggleTie           = useScoreStore(s => s.toggleTie)
  const toggleSlurStart     = useScoreStore(s => s.toggleSlurStart)
  const setPartClef         = useScoreStore(s => s.setPartClef)

  // ── Range of measures currently targeted (inclusive), or null ───────────
  const range = selectedMeasureRange
    ? [Math.min(selectedMeasureRange.start, selectedMeasureRange.end), Math.max(selectedMeasureRange.start, selectedMeasureRange.end)]
    : (selectedMeasureIndex !== null ? [selectedMeasureIndex, selectedMeasureIndex] : null)

  const hasSelection = !!(range && selectedPartId)
  const liveNote = hasSelection ? getSelectedNote?.() : null
  const noteIsUsable = liveNote && !liveNote.isRest && selectedNoteId

  // Point-in-time target (measure + beat) for dynamics/text: the selected
  // note's exact beat if one is selected, otherwise the start of the bar range.
  const pointTarget = () => {
    if (!hasSelection) return null
    if (selectedNoteId) {
      const beat = getNoteBeatPosition(selectedPartId, selectedMeasureIndex, selectedNoteId)
      return { measureIndex: selectedMeasureIndex, beat }
    }
    return { measureIndex: range[0], beat: 0 }
  }

  const handleDynamic = (label) => {
    const t = pointTarget()
    if (!t) return
    const existing = (score.dynamics||[]).find(d =>
      d.partId === selectedPartId && d.measureIndex === t.measureIndex && Math.abs(d.beat - t.beat) < 0.1)
    if (existing && existing.value === label) removeDynamic(existing.id)
    else addDynamic(selectedPartId, t.measureIndex, t.beat, label)
  }

  const handleArticulation = (type) => {
    if (!hasSelection) return
    if (noteIsUsable) setArticulation(selectedPartId, selectedMeasureIndex, selectedNoteId, type)
    else applyArticulationToRange(selectedPartId, range[0], range[1], type)
  }

  const handleText = (label) => {
    const t = pointTarget()
    if (!t) return
    // onNote: a text placed on a selected note belongs to THAT note (Segno, D.S., D.C., Fine ... jump there)
    addStaffText(selectedPartId, t.measureIndex, t.beat, label, !!selectedNoteId)
  }

  const handleBarline = (type) => {
    if (!hasSelection) return
    if (type === 'repeat-start') setBarline(range[0], type)
    else setBarline(range[1], type)
  }

  const handleLine = (kind) => {
    if (!hasSelection) return
    const [start, end] = range
    if (kind === 'cresc' || kind === 'decresc') {
      const endMeasure = score.parts.find(p => p.id === selectedPartId)?.measures[end]
      const endBeat = measureCapacity(endMeasure?.timeSignature)
      addHairpin(selectedPartId, start, 0, end, endBeat, kind)
    } else if (kind === '8va' || kind === '8vb') {
      addOctaveLine(selectedPartId, start, end, kind)
    } else if (kind === 'rit.' || kind === 'accel.') {
      addStaffText(selectedPartId, start, 0, kind)
    }
  }

  // A word from the vocabulary catalog: dynamics go where dynamics go, tempo words at the start of the
  // bar, everything else (expression, technique, navigation text) at the selected note or bar.
  const handleTerm = (e) => {
    if (e.kind === 'dynamic') return handleDynamic(e.text)
    if (e.kind === 'tempo') return handleTempo(e.text)
    const t = pointTarget()
    if (!t) return
    addStaffText(selectedPartId, t.measureIndex, t.beat, e.text, !!selectedNoteId && isJumpText(e.text))
  }

  // Tempo markings always sit above the very first beat of the target bar,
  // regardless of whether a specific note is selected within it.
  const handleTempo = (label) => {
    if (!hasSelection) return
    addStaffText(selectedPartId, range[0], 0, label)
  }

  // Is a given articulation currently active on the selected note?
  const isArtActive = (type) => {
    if (!noteIsUsable) return false
    const marks = liveNote.articulations || (liveNote.articulation ? [liveNote.articulation] : [])
    return marks.includes(type)
  }

  const allPalettes = [
    {
      title:'Clefs', items:[
        { clef:'treble',  symbol:glyph('\uE050', 17), label:'Treble',     hint:'Treble clef (G clef)' },
        { clef:'bass',    symbol:glyph('\uE062', 17), label:'Bass',       hint:'Bass clef (F clef)' },
        { clef:'alto',    symbol:glyph('\uE05C', 17), label:'Alto',       hint:'Alto clef (C clef) — middle C on the 3rd line (viola, alto trombone)' },
        { clef:'tenor',   symbol:glyph('\uE05C', 17), label:'Tenor',      hint:'Tenor clef (C clef) — middle C on the 4th line (cello and bassoon high passages, tenor trombone)' },
        { clef:'treble8', symbol:glyph('\uE052', 17), label:'Treble 8vb', hint:'Treble clef sounding an octave lower (tenor voice, guitar)' },
      ].map(c => ({
        ...c,
        disabled: !selectedPartId,
        active: score.parts.find(p => p.id === selectedPartId)?.clef === c.clef,
        onClick: () => selectedPartId && setPartClef(selectedPartId, c.clef),
      }))
    },
    {
      title:'Key Signatures', items:[
        // [sharps (+) or flats (−), major key, relative minor]
        [0,'C','A'],[1,'G','E'],[2,'D','B'],[3,'A','F♯'],[4,'E','C♯'],[5,'B','G♯'],[6,'F♯','D♯'],[7,'C♯','A♯'],
        [-1,'F','D'],[-2,'B♭','G'],[-3,'E♭','C'],[-4,'A♭','F'],[-5,'D♭','B♭'],[-6,'G♭','E♭'],[-7,'C♭','A♭'],
      ].map(([n, major, minor]) => ({
        symbol: n === 0 ? '♮' : (Math.abs(n) <= 4 ? (n > 0 ? '♯' : '♭').repeat(Math.abs(n)) : `${Math.abs(n)}${n > 0 ? '♯' : '♭'}`),
        label: `${major} maj`, keySignature: n,
        hint: `${major} major / ${minor} minor — ${n === 0 ? 'no sharps or flats' : `${Math.abs(n)} ${n > 0 ? 'sharp' : 'flat'}${Math.abs(n) > 1 ? 's' : ''}`}`,
        disabled: !hasSelection,
        onClick: () => hasSelection && useScoreStore.getState().setKeySignatureFrom(range[0], n),
      }))
    },
    {
      title:'Time Signatures', items: [
        [4,4,'4/4'],[3,4,'3/4'],[2,4,'2/4'],[2,2,'2/2'],[3,2,'3/2'],[5,4,'5/4'],[6,4,'6/4'],[7,4,'7/4'],
        [3,8,'3/8'],[5,8,'5/8'],[6,8,'6/8'],[7,8,'7/8'],[9,8,'9/8'],[12,8,'12/8'],
      ].map(([beats, beatType, label]) => ({ symbol:label, label, beats, beatType })).concat([
        { symbol:'C',  label:'Common', beats:4, beatType:4, hint:'Common time (4/4)' },
        { symbol:'¢',  label:'Cut',    beats:2, beatType:2, hint:'Cut time (2/2)' },
      ]).map(t => ({
        ...t,
        disabled: !hasSelection,
        onClick: () => hasSelection && useScoreStore.getState().setTimeSignatureFrom(range[0], { beats: t.beats, beatType: t.beatType }),
      }))
    },
    {
      title:'Tempo', items:[
        { symbol:'♩=80',  label:'♩=80',        onClick:()=>handleTempo('♩ = 80'),        disabled:!hasSelection },
        { symbol:'♩.=80', label:'♩.=80',       onClick:()=>handleTempo('♩. = 80'),       disabled:!hasSelection },
        { symbol:'♪=80',  label:'♪=80',        onClick:()=>handleTempo('♪ = 80'),        disabled:!hasSelection },
        { symbol:'Grave',       label:'Grave',       onClick:()=>handleTempo('Grave'),       disabled:!hasSelection },
        { symbol:'Largo',       label:'Largo',       onClick:()=>handleTempo('Largo'),       disabled:!hasSelection },
        { symbol:'Lento',       label:'Lento',       onClick:()=>handleTempo('Lento'),       disabled:!hasSelection },
        { symbol:'Larghetto',   label:'Larghetto',   onClick:()=>handleTempo('Larghetto'),   disabled:!hasSelection },
        { symbol:'Adagio',      label:'Adagio',      onClick:()=>handleTempo('Adagio'),      disabled:!hasSelection },
        { symbol:'Andante',     label:'Andante',     onClick:()=>handleTempo('Andante'),     disabled:!hasSelection },
        { symbol:'Andantino',   label:'Andantino',   onClick:()=>handleTempo('Andantino'),   disabled:!hasSelection },
        { symbol:'Moderato',    label:'Moderato',    onClick:()=>handleTempo('Moderato'),    disabled:!hasSelection },
        { symbol:'Allegretto',  label:'Allegretto',  onClick:()=>handleTempo('Allegretto'),  disabled:!hasSelection },
        { symbol:'Allegro',     label:'Allegro',     onClick:()=>handleTempo('Allegro'),     disabled:!hasSelection },
        { symbol:'Vivace',      label:'Vivace',      onClick:()=>handleTempo('Vivace'),      disabled:!hasSelection },
        { symbol:'Presto',      label:'Presto',      onClick:()=>handleTempo('Presto'),      disabled:!hasSelection },
        { symbol:'Prestissimo', label:'Prestissimo', onClick:()=>handleTempo('Prestissimo'), disabled:!hasSelection },
        { symbol:'♩=♩.', label:'♩=♩.', onClick:()=>handleTempo('♩ = ♩.'), disabled:!hasSelection },
        { symbol:'♩.=♩', label:'♩.=♩', onClick:()=>handleTempo('♩. = ♩'), disabled:!hasSelection },
        { symbol:'♩=♩',  label:'♩=♩',  onClick:()=>handleTempo('♩ = ♩'),  disabled:!hasSelection },
        { symbol:'♪=♪',  label:'♪=♪',  onClick:()=>handleTempo('♪ = ♪'),  disabled:!hasSelection },
        { symbol:'♪.=♩', label:'♪.=♩', onClick:()=>handleTempo('♪. = ♩'), disabled:!hasSelection },
        { symbol:'allarg.', label:'allarg.',    onClick:()=>handleTempo('allarg.'),     disabled:!hasSelection },
        { symbol:'rall.',   label:'rall.',      onClick:()=>handleTempo('rall.'),       disabled:!hasSelection },
        { symbol:'rit.',    label:'rit.',       onClick:()=>handleTempo('rit.'),        disabled:!hasSelection },
        { symbol:'a tempo', label:'a tempo',    onClick:()=>handleTempo('a tempo'),     disabled:!hasSelection },
        { symbol:'temp.pr', label:'Tempo I',    onClick:()=>handleTempo('Tempo primo'), disabled:!hasSelection },
        { symbol:'Swing',   label:'Swing',      onClick:()=>handleTempo('Swing'),       disabled:!hasSelection },
        { symbol:'Straight',label:'Straight',   onClick:()=>handleTempo('Straight'),    disabled:!hasSelection },
      ]
    },
    ...[['Dynamics', 'Levels'], ['Sudden & combined dynamics', 'Sudden & combined']].map(([title, sub]) => ({
      title,
      items: entriesOf('dynamics').filter(e => e.sub === sub).map(e => ({
        symbol: dynamicSymbol(e.text), label: e.text, hint: `${e.text} — ${e.meaning}`,
        onClick: () => handleDynamic(e.text), disabled: !hasSelection,
      })),
    })),
    {
      title:'Articulations', items:[
        { id:'staccato',      label:'Staccato',      hint:'Staccato — short and detached' },
        { id:'staccatissimo', label:'Staccatissimo', hint:'Staccatissimo — very short' },
        { id:'tenuto',        label:'Tenuto',        hint:'Tenuto — held for full value' },
        { id:'portato',       label:'Portato',       hint:'Portato (louré) — carried, between legato and staccato' },
        { id:'accent',        label:'Accent',        hint:'Accent — stress the note' },
        { id:'marcato',       label:'Marcato',       hint:'Marcato — strongly marked' },
      ].map(a => ({
        symbol: glyph(ARTICULATION_GLYPH[a.id]), label:a.label, hint:a.hint,
        onClick:()=>handleArticulation(a.id), disabled:!hasSelection, active:isArtActive(a.id),
      })).concat([
        { symbol:'⁀', label:'Slur', onClick:()=>toggleSlurStart(), disabled:!noteIsUsable, active:!!(noteIsUsable && liveNote.slurStart) },
        { symbol:'‿', label:'Tie',  onClick:()=>toggleTie(),        disabled:!noteIsUsable, active:!!(noteIsUsable && liveNote.tieStart) },
      ])
    },
    {
      title:'Ornaments & techniques', items:[
        { id:'trill',     label:'Trill',      hint:'Trill — rapid alternation with the note above' },
        { id:'mordent',   label:'Mordent',    hint:'Mordent — quick alternation with a neighbour note' },
        { id:'turn',      label:'Turn',       hint:'Turn — circles the main note' },
        { id:'harmonic',  label:'Harmonic',   hint:'Harmonic — light touch, flute-like tone (strings, harp)' },
        { id:'snap-pizz', label:'Snap pizz.', hint:'Bartók (snap) pizzicato — the string snaps against the fingerboard' },
      ].map(a => ({
        symbol: glyph(ARTICULATION_GLYPH[a.id]), label:a.label, hint:a.hint,
        onClick:()=>handleArticulation(a.id), disabled:!hasSelection, active:isArtActive(a.id),
      })).concat([
        { symbol:'~', label:'Vibrato', hint:'Vibrato', onClick:()=>handleArticulation('vibrato'), disabled:!hasSelection, active:isArtActive('vibrato') },
      ])
    },
    {
      title:'Text', items:[
        { symbol:'𝄐', label:'Fermata',    onClick:()=>handleArticulation('fermata'), disabled:!hasSelection, active:isArtActive('fermata') },
        { symbol:'D.C', label:'D.C.',     onClick:()=>handleText('D.C.'), disabled:!hasSelection },
        { symbol:'D.C.al Fine', label:'D.C. al Fine', onClick:()=>handleText('D.C. al Fine'), disabled:!hasSelection },
        { symbol:'D.C.al Coda', label:'D.C. al Coda', onClick:()=>handleText('D.C. al Coda'), disabled:!hasSelection },
        { symbol:'D.S', label:'D.S.',     onClick:()=>handleText('D.S.'), disabled:!hasSelection },
        { symbol:'𝄋', label:'Segno',     onClick:()=>handleText('𝄋'),   disabled:!hasSelection },
        { symbol:'𝄌', label:'Coda',      onClick:()=>handleText('𝄌'),   disabled:!hasSelection },
        { symbol:'⁋', label:'Fine',      onClick:()=>handleText('Fine'), disabled:!hasSelection },
        { symbol:'D.S.al Fine', label:'D.S. al Fine', onClick:()=>handleText('D.S. al Fine'), disabled:!hasSelection },
        { symbol:'D.S.al Coda', label:'D.S. al Coda', onClick:()=>handleText('D.S. al Coda'), disabled:!hasSelection },
        { symbol:'To 𝄌', label:'To Coda', onClick:()=>handleText('To Coda'), disabled:!hasSelection },
      ]
    },
    {
      title:'Barlines', items:[
        { symbol:'|',  label:'Normal',    onClick:()=>handleBarline('normal'),       disabled:!hasSelection },
        { symbol:'||', label:'Double',    onClick:()=>handleBarline('double'),       disabled:!hasSelection },
        { symbol:'|‖', label:'Final',    onClick:()=>handleBarline('final'),        disabled:!hasSelection },
        { symbol:'|:',  label:'Repeat S.',onClick:()=>handleBarline('repeat-start'), disabled:!hasSelection },
        { symbol:':|',  label:'Repeat E.',onClick:()=>handleBarline('repeat-end'),   disabled:!hasSelection },
        { symbol:':|:', label:'Repeat B.',onClick:()=>handleBarline('repeat-both'),  disabled:!hasSelection },
      ]
    },
    {
      title:'Lines', items:[
        { symbol:'cresc.', label:'Cresc.',  onClick:()=>handleLine('cresc'),   disabled:!hasSelection },
        { symbol:'dim.',   label:'Dim.',    onClick:()=>handleLine('decresc'), disabled:!hasSelection },
        { symbol:'8va',    label:'8va',     onClick:()=>handleLine('8va'),     disabled:!hasSelection },
        { symbol:'8vb',    label:'8vb',     onClick:()=>handleLine('8vb'),     disabled:!hasSelection },
        { symbol:'rit.',   label:'Rit.',    onClick:()=>handleLine('rit.'),    disabled:!hasSelection },
        { symbol:'accel.', label:'Accel.',  onClick:()=>handleLine('accel.'),  disabled:!hasSelection },
      ]
    },
  ]

  const termHits = search.trim() ? searchCatalog(search, 150) : []

  const filtered = search.trim()
    ? allPalettes.map(p => ({
        ...p,
        items: p.items.filter(i => (i.label + ' ' + (i.hint || '')).toLowerCase().includes(search.toLowerCase()))
      })).filter(p => p.items.length > 0)
    : allPalettes

  return (
    <div>
      {/* Status hint — tells the user what their click will target */}
      <div style={{
        padding:'8px 12px', fontSize:11, lineHeight:1.4,
        background: hasSelection ? '#eff6ff' : '#fff7ed',
        color: hasSelection ? '#1d4ed8' : '#9a5b13',
        borderBottom:'1px solid #f0f0f0',
      }}>
        {!hasSelection && 'Select a bar (or drag across several) to apply symbols.'}
        {hasSelection && noteIsUsable && `Applying to selected note in bar ${selectedMeasureIndex+1}.`}
        {hasSelection && !noteIsUsable && range[0] === range[1] && `Applying to bar ${range[0]+1}.`}
        {hasSelection && !noteIsUsable && range[0] !== range[1] && `Applying to bars ${range[0]+1}–${range[1]+1}.`}
      </div>
      <RepeatsPanel
        measures={score.parts[0]?.measures || []}
        repeats={score.repeats || []}
        voltas={score.voltas || []}
        range={range}
        actions={{ addRepeat, updateRepeat, removeRepeat, addVolta, updateVolta, removeVolta }}
      />
      {filtered.map((p, i) => (
        <PaletteSection key={p.title} title={p.title} forceOpen={!!search.trim()}>
          {p.items.map(item => (
            <PaletteItem key={item.label} {...item} />
          ))}
        </PaletteSection>
      ))}
      {search.trim() ? (
        termHits.length > 0 && (
          <PaletteSection title={`Words & techniques — ${termHits.length}${termHits.length >= 150 ? '+' : ''} found`} forceOpen>
            {termHits.map(e => <TermChip key={e.id} entry={e} onPick={handleTerm} disabled={!hasSelection} />)}
          </PaletteSection>
        )
      ) : (
        <>
          <div style={{ padding:'12px 12px 4px', fontSize:10.5, fontWeight:700, letterSpacing:'0.06em', color:'#9ca3af' }}>
            WORDS &amp; TECHNIQUES
          </div>
          {CATALOG_GROUPS.filter(([, , kind]) => kind !== 'dynamic').map(([id, title]) => (
            <TermGroup key={id} id={id} title={title} onPick={handleTerm} disabled={!hasSelection} />
          ))}
        </>
      )}
    </div>
  )
}

// ── Parts tab ────────────────────────────────────────────────────────────────
function PartsTab() {
  const score     = useScoreStore(s => s.score)
  const addPart   = useScoreStore(s => s.addPart)
  const removePart= useScoreStore(s => s.removePart)
  const movePartUp= useScoreStore(s => s.movePartUp)
  const movePartDown = useScoreStore(s => s.movePartDown)
  const selectedPartId = useScoreStore(s => s.selectedPartId)
  const setSelectedPart = useScoreStore(s => s.setSelectedPart)
  const setPartInstrument = useScoreStore(s => s.setPartInstrument)

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:8, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Voice Parts
      </div>
      {score.parts.map((p, i) => (
        <div key={p.id}
          onClick={() => setSelectedPart?.(p.id)}
          style={{
            display:'flex', alignItems:'center', gap:6, padding:'6px 8px', flexWrap:'wrap',
            marginBottom:3, borderRadius:6, cursor:'pointer',
            background: selectedPartId === p.id ? '#eff6ff' : 'white',
            border: `1px solid ${selectedPartId === p.id ? '#93c5fd' : '#e5e7eb'}`,
            transition:'all 0.1s',
          }}
        >
          <span style={{ fontSize:15 }}>
            {p.clef === 'bass' ? '𝄢' : p.clef === 'alto' || p.clef === 'tenor' ? '𝄡' : '𝄞'}
          </span>
          <span style={{ flex:1, fontSize:12.5, fontWeight:500, color:'#1e2433' }}>
            {p.label || p.name || `Part ${i+1}`}
          </span>
          <div style={{ display:'flex', gap:2 }}>
            <button onClick={e => { e.stopPropagation(); movePartUp(p.id) }}
              style={{ width:18, height:18, border:'none', background:'none', cursor:'pointer',
                fontSize:10, color:'#9ca3af', borderRadius:3 }}
              title="Move up">▲</button>
            <button onClick={e => { e.stopPropagation(); movePartDown(p.id) }}
              style={{ width:18, height:18, border:'none', background:'none', cursor:'pointer',
                fontSize:10, color:'#9ca3af', borderRadius:3 }}
              title="Move down">▼</button>
            <button onClick={e => { e.stopPropagation(); removePart(p.id) }}
              style={{ width:18, height:18, border:'none', background:'none', cursor:'pointer',
                fontSize:11, color:'#f87171', borderRadius:3 }}
              title="Remove part">×</button>
          </div>
          <div style={{ flexBasis:'100%' }}>
            <InstrumentSelect value={p.instrument} onChange={id => setPartInstrument(p.id, id)} style={{ width:'100%' }} />
          </div>
        </div>
      ))}
      <button onClick={() => addPart({ label:'New Part', clef:'treble' })}
        style={{
          width:'100%', marginTop:8, padding:'7px 0', fontSize:12, fontWeight:600,
          background:'#eff6ff', color:'#2563eb', border:'1px dashed #93c5fd',
          borderRadius:6, cursor:'pointer',
        }}
        onMouseEnter={e => e.currentTarget.style.background='#dbeafe'}
        onMouseLeave={e => e.currentTarget.style.background='#eff6ff'}
      >
        + Add Part
      </button>
    </div>
  )
}

// ── Layout tab ───────────────────────────────────────────────────────────────
function LayoutTab() {
  const zoom    = useScoreStore(s => s.zoom)
  const setZoom = useScoreStore(s => s.setZoom)

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:10, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Layout Options
      </div>
      <div style={{ marginBottom:12 }}>
        <div style={{ fontSize:11.5, color:'#374151', marginBottom:4, fontWeight:600 }}>Zoom</div>
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <button onClick={() => setZoom(Math.max(0.4, zoom - 0.1))}
            style={{ width:24, height:24, border:'1px solid #e5e7eb', borderRadius:4,
              background:'white', cursor:'pointer', fontSize:14, lineHeight:1 }}>−</button>
          <span style={{ flex:1, textAlign:'center', fontSize:12, fontWeight:600, color:'#1e2433' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button onClick={() => setZoom(Math.min(2, zoom + 0.1))}
            style={{ width:24, height:24, border:'1px solid #e5e7eb', borderRadius:4,
              background:'white', cursor:'pointer', fontSize:14, lineHeight:1 }}>+</button>
        </div>
        <input type="range" min={40} max={200} value={Math.round(zoom*100)}
          onChange={e => setZoom(Number(e.target.value)/100)}
          style={{ width:'100%', marginTop:6, accentColor:'#2563eb' }}
        />
      </div>
      <div style={{ fontSize:11, color:'#9ca3af', lineHeight:1.5 }}>
        More layout options (margins, system spacing, page size) coming soon.
      </div>
    </div>
  )
}

// ── Properties tab ───────────────────────────────────────────────────────────
function PropertiesTab() {
  const liveNote = useScoreStore(s => s.getSelectedNote?.())

  if (!liveNote) {
    return (
      <div style={{ padding:'20px 16px', textAlign:'center' }}>
        <div style={{ fontSize:24, marginBottom:8, color:'#d1d5db' }}>♩</div>
        <div style={{ fontSize:12, color:'#9ca3af', lineHeight:1.5 }}>
          Select a note to see<br/>its properties here
        </div>
      </div>
    )
  }

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:10,
        textTransform:'uppercase', letterSpacing:'0.05em' }}>Note Properties</div>
      <div style={{ display:'flex', flexDirection:'column', gap:6, fontSize:12 }}>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'#6b7280' }}>Pitch</span>
          <span style={{ fontWeight:600 }}>
            {liveNote.isRest ? 'Rest' : `${liveNote.pitch?.step}${liveNote.pitch?.accidental||''}${liveNote.pitch?.octave}`}
          </span>
        </div>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'#6b7280' }}>Duration</span>
          <span style={{ fontWeight:600 }}>
            {liveNote.duration}{liveNote.dots ? '.'.repeat(liveNote.dots) : ''}
          </span>
        </div>
        {liveNote.tie && (
          <div style={{ display:'flex', justifyContent:'space-between' }}>
            <span style={{ color:'#6b7280' }}>Tied</span>
            <span style={{ fontWeight:600, color:'#2563eb' }}>Yes</span>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Main Sidebar component ───────────────────────────────────────────────────
// ── Lyrics & verses ──────────────────────────────────────────────────────────
// Which voices an "Automatic" verse goes under: every voice that already has
// words typed (any verse); the first voice if nothing is typed yet.
function staffAutoVoiceIds(score) {
  const withWords = score.parts
    .filter(p => verseNumbersInNotes(p.measures.flatMap(m => m.notes)).size > 0)
    .map(p => p.id)
  return withWords.length ? withWords : (score.parts[0] ? [score.parts[0].id] : [])
}

function LyricsTab() {
  return (
    <div style={{ padding:'12px 12px 18px' }}>
      <VersePanel
        useStore={useScoreStore}
        partLabel={p => p.name || p.label || 'Part'}
        autoVoiceIds={staffAutoVoiceIds}
        autoHint="Shown under every voice that has words for this verse — type under a voice and it appears there."
      />
    </div>
  )
}

export default function Sidebar({ collapsed, setCollapsed }) {
  const [activeTab, setActiveTab] = useState('palettes')
  const [search,    setSearch   ] = useState('')

  if (collapsed) {
    return (
      <div style={{
        width:28, height:'100%', background:'#f9fafb',
        borderRight:'1px solid #e5e7eb',
        display:'flex', flexDirection:'column', alignItems:'center',
        paddingTop:8,
      }}>
        <button onClick={() => setCollapsed(false)}
          title="Expand sidebar"
          style={{ border:'none', background:'none', cursor:'pointer',
            color:'#9ca3af', fontSize:14 }}>›</button>
      </div>
    )
  }

  return (
    <div style={{
      width: 240,
      height: '100%',
      background: '#f9fafb',
      borderRight: '1px solid #e5e7eb',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',   // the child scroll area handles scrolling
      flexShrink: 0,
    }}>

      {/* Tab bar — fixed at top of sidebar */}
      <div style={{
        display:'flex', borderBottom:'1px solid #e5e7eb',
        background:'white', flexShrink:0,
      }}>
        {TABS.map(tab => (
          <button key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              flex:1, padding:'7px 0', fontSize:10, fontWeight:700,
              border:'none', background:'none', cursor:'pointer',
              borderBottom: activeTab===tab.id ? '2px solid #2563eb' : '2px solid transparent',
              color: activeTab===tab.id ? '#2563eb' : '#6b7280',
              letterSpacing:'0.02em',
              transition:'color 0.12s',
            }}
          >{tab.label}</button>
        ))}
        <button onClick={() => setCollapsed(true)} title="Collapse sidebar"
          style={{ width:24, border:'none', background:'none', cursor:'pointer',
            color:'#9ca3af', fontSize:13, flexShrink:0, paddingBottom:2 }}>‹</button>
      </div>

      {/* Search bar — Palettes tab only */}
      {activeTab === 'palettes' && (
        <div style={{ padding:'6px 8px', background:'white',
          borderBottom:'1px solid #e5e7eb', flexShrink:0 }}>
          <div style={{ display:'flex', alignItems:'center', gap:4,
            background:'#f3f4f6', borderRadius:6, padding:'3px 8px',
            border:'1px solid #e5e7eb' }}>
            <Search size={12} strokeWidth={2} color="#9ca3af" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search palettes…"
              style={{ background:'none', border:'none', outline:'none',
                fontSize:11, color:'#374151', width:'100%' }}
            />
          </div>
        </div>
      )}

      {/* Scrollable content area */}
      <div style={{ flex:1, overflowY:'auto', overflowX:'hidden' }}>
        {activeTab==='palettes'   && <PalettesTab   search={search} />}
        {activeTab==='parts'      && <PartsTab />}
        {activeTab==='lyrics'     && <LyricsTab />}
        {activeTab==='layout'     && <LayoutTab />}
        {activeTab==='properties' && <PropertiesTab />}
      </div>
    </div>
  )
}