// src/components/SolfaSidebar/index.jsx
// FaithScore — Solfa Sidebar (Palettes / Parts / Layout / Properties)
//
// Mirrors the staff Sidebar's layout contract:
//   • Lives in a normal flex row, NOT position:fixed.
//   • Fills the full height of its flex-row parent (parent must be overflow:hidden).
//   • Its own content area scrolls internally.

import { useState } from 'react'
import { Search } from 'lucide-react'
import { useSolfaStore, VOICE_FAMILIES, voiceIdOf, partHasContent, arrangementLabel, migrateMeasure, resolveKeyAt, barNumberOf } from '../../store/solfaStore'
import { dialog } from '../../utils/dialog.js'
import VersePanel from '../VersePanel'
import RepeatsPanel from '../RepeatsPanel'
import { CATALOG_GROUPS, entriesOf, searchCatalog } from '../../notation/catalog'

const TABS = [
  { id:'palettes',   label:'Palettes'   },
  { id:'parts',      label:'Parts'      },
  { id:'lyrics',     label:'Lyrics'     },
  { id:'markers',    label:'Markers'    },
  { id:'layout',     label:'Layout'     },
  { id:'properties', label:'Properties' },
]

const KEYS = ['C','G','D','A','E','B','F#','Db','Ab','Eb','Bb','F']
const TIME_SIGS = [
  { label:'2/4', beats:2, beatType:4 }, { label:'3/4', beats:3, beatType:4 },
  { label:'4/4', beats:4, beatType:4 }, { label:'5/4', beats:5, beatType:4 },
  { label:'6/4', beats:6, beatType:4 }, { label:'7/4', beats:7, beatType:4 },
  { label:'3/8', beats:3, beatType:8 }, { label:'5/8', beats:5, beatType:8 },
  { label:'6/8', beats:6, beatType:8 }, { label:'7/8', beats:7, beatType:8 },
  { label:'9/8', beats:9, beatType:8 }, { label:'12/8',beats:12,beatType:8 },
]

// Segno / Coda drawn as vector icons — the U+1D10B / U+1D10C glyphs depend on
// the user's installed fonts, so they can show up blank.
function SegnoIcon({ size = 18, color = 'currentColor' }) {
  return (
    <svg width={size} height={size} viewBox="-2 -2 20 22" fill="none" stroke={color} strokeLinecap="round">
      <path d="M 11,2.5 C 11,-0.5 4,-0.5 4,4 C 4,8.5 11,9.5 11,14 C 11,18.5 3.5,18.5 3.5,15.5" strokeWidth={1.7}/>
      <line x1={13} y1={1} x2={2} y2={17} strokeWidth={1.3}/>
      <circle cx={1.8} cy={5.5} r={1.1} fill={color} stroke="none"/>
      <circle cx={13.2} cy={12.5} r={1.1} fill={color} stroke="none"/>
    </svg>
  )
}
function CodaIcon({ size = 18, color = 'currentColor' }) {
  return (
    <svg width={size} height={size} viewBox="-2 -2 20 22" fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round">
      <circle cx={8} cy={9} r={5.2}/>
      <line x1={8} y1={0} x2={8} y2={18}/>
      <line x1={-1} y1={9} x2={17} y2={9}/>
    </svg>
  )
}

// ── Palette item ─────────────────────────────────────────────────────────────
function PaletteItem({ label, onClick, symbol, disabled, active, disabledHint }) {
  return (
    <button onClick={disabled ? undefined : onClick}
      disabled={disabled}
      title={disabled ? (disabledHint || 'Select a beat first') : label}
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
      <span style={{ fontSize:14, lineHeight:1 }}>{symbol}</span>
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
        <div style={{ display:'flex', flexWrap:'wrap', gap:4, padding:'4px 10px 10px' }}>
          {children}
        </div>
      )}
    </div>
  )
}

// Terms are words, far too long for a 56px tile, so they are compact chips; the meaning shows on hover.
function TermChip({ entry, onPick, disabled }) {
  return (
    <button
      onClick={disabled ? undefined : () => onPick(entry)}
      disabled={disabled}
      title={disabled ? 'Select a note first' : `${entry.text} — ${entry.meaning}`}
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

// One catalog group as a collapsible section; its sub-headings are full-width labels.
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
// Time signature inserts a change AT the selected bar (bars can't split
// mid-way, so bar-level selection is enough). Key signature MODULATES at
// the selected NOTE — real sol-fa scores pivot key mid-bar, wherever the
// composer picked the bridge note — so it needs a full note selection,
// same as tempo/dynamics/text marks (click a beat/note first).
function PalettesTab({ search }) {
  const score              = useSolfaStore(s => s.score)
  const selectedPartId     = useSolfaStore(s => s.selectedPartId)
  const selectedMeasureIdx = useSolfaStore(s => s.selectedMeasureIdx)
  const selectedBeatIdx    = useSolfaStore(s => s.selectedBeatIdx)
  const selectedEventIdx   = useSolfaStore(s => s.selectedEventIdx)
  const setTempo             = useSolfaStore(s => s.setTempo)
  const changeTimeSigAt      = useSolfaStore(s => s.changeTimeSigAt)
  const changeKeyAt          = useSolfaStore(s => s.changeKeyAt)
  const removeKeyChangeAt    = useSolfaStore(s => s.removeKeyChangeAt)
  const addMark               = useSolfaStore(s => s.addMark)
  const addNavigationMarker   = useSolfaStore(s => s.addNavigationMarker)
  const insertTextBar         = useSolfaStore(s => s.insertTextBar)
  const setTextBar            = useSolfaStore(s => s.setTextBar)
  const deleteMeasure         = useSolfaStore(s => s.deleteMeasure)
  const addRepeat         = useSolfaStore(s => s.addRepeat)
  const updateRepeat      = useSolfaStore(s => s.updateRepeat)
  const removeRepeat      = useSolfaStore(s => s.removeRepeat)
  const addVolta          = useSolfaStore(s => s.addVolta)
  const updateVolta       = useSolfaStore(s => s.updateVolta)
  const removeVolta       = useSolfaStore(s => s.removeVolta)
  const selMeasure   = selectedMeasureIdx !== null ? score.parts[0]?.measures?.[selectedMeasureIdx] : null
  const selIsTextBar = selMeasure?.kind === 'text'
  // bar number as printed: instruction bars aren't counted
  const barNo = selectedMeasureIdx === null ? 0
    : (score.parts[0]?.measures || []).slice(0, selectedMeasureIdx + 1).filter(m => m.kind !== 'text').length

  const hasSelection = selectedPartId !== null && selectedMeasureIdx !== null && selectedBeatIdx !== null
  // Time signature only needs a BAR selected (not a specific beat) — it's
  // a per-measure change, inserted at whichever bar is selected.
  const hasBarSelection = selectedMeasureIdx !== null
  // Reflect the EFFECTIVE time signature of the selected bar (or bar 1 if
  // nothing's selected yet) — not a single score-wide value — since a
  // score can now contain several time-signature sections.
  const selectedBarTs = selectedMeasureIdx !== null
    ? score.parts[0]?.measures?.[selectedMeasureIdx]?.timeSignature
    : score.parts[0]?.measures?.[0]?.timeSignature
  const currentTS = `${selectedBarTs?.beats || score.timeSignature?.beats || 4}/${selectedBarTs?.beatType || score.timeSignature?.beatType || 4}`
  // Key needs the exact NOTE selected (measure+beat+event) since a
  // modulation can land anywhere, not just on a bar line.
  const currentKey = hasSelection
    ? resolveKeyAt(score, selectedMeasureIdx, selectedBeatIdx, selectedEventIdx || 0)
    : (score.key || 'C')
  // Is there an actual modulation planted AT this exact note (not just
  // inherited from an earlier one)? Only then is there something to delete.
  const hasExactKeyChange = hasSelection && (score.keyChanges || []).some(c =>
    c.measureIdx === selectedMeasureIdx &&
    c.beatIdx === selectedBeatIdx &&
    (c.eventIdx || 0) === (selectedEventIdx || 0),
  )

  const handleDynamic   = (label) => hasSelection && addMark(selectedPartId, selectedMeasureIdx, selectedBeatIdx, label, 'dynamic')
  // A word from the vocabulary catalog: its kind decides the mark type (dynamic / tempo / text).
  const handleTerm = (e) => hasSelection && addMark(selectedPartId, selectedMeasureIdx, selectedBeatIdx, e.text, e.kind)

  // Navigation markers drive playback order (see utils/segnoNavigation.js). With a
  // NOTE selected the marker belongs to that note: Segno/Coda resume at it, and
  // D.S./D.C./Fine/To Coda stop right after it. With only a bar selected it is
  // bar-level: Segno/Coda at the start of the bar, the others at its end.
  const addNav = (type, label) => {
    if (!hasBarSelection) return
    const onNote = hasSelection && selectedBeatIdx != null
    const bi = onNote ? selectedBeatIdx : null
    const ei = onNote ? (selectedEventIdx || 0) : null
    const exists = (score.navigationMarkers || []).some(m => m.type === type && m.atMeasure === selectedMeasureIdx
      && (m.beatIdx ?? null) === bi && (m.eventIdx ?? null) === (bi == null ? null : ei))
    if (!exists) addNavigationMarker(type, selectedMeasureIdx, label, null, bi, ei, onNote ? selectedPartId : null)
  }
  const navItem = (type, label, symbol, markerLabel) => ({
    symbol, label, disabled: !hasBarSelection, disabledHint: 'Select a bar first',
    onClick: () => addNav(type, markerLabel ?? label),
  })

  const allPalettes = [
    {
      title:'Navigation', defaultOpen:true, items: [
        navItem('segno',      'Segno',        <SegnoIcon />, '𝄋'),
        navItem('coda',       'Coda',         <CodaIcon />,  '𝄌'),
        navItem('to-coda',    'To Coda',      'To ⊕'),
        navItem('ds',         'D.S.',         'D.S.'),
        navItem('ds-al-fine', 'D.S. al Fine', 'D.S.'),
        navItem('ds-al-coda', 'D.S. al Coda', 'D.S.'),
        navItem('dc',         'D.C.',         'D.C.'),
        navItem('dc-al-fine', 'D.C. al Fine', 'D.C. al Fine'),
        navItem('dc-al-coda', 'D.C. al Coda', 'D.C. al Coda'),
        navItem('fine',       'Fine',         'Fine'),
      ],
    },
    {
      title:'Key Signature', items: [
        ...KEYS.map(k => ({
          symbol:'♩', label:k, active: currentKey===k,
          disabled: !hasSelection, disabledHint: 'Select a note first',
          onClick:()=>hasSelection && changeKeyAt(selectedMeasureIdx, selectedBeatIdx, selectedEventIdx || 0, k),
        })),
        {
          symbol:'✕', label:'Remove modulation',
          disabled: !hasExactKeyChange,
          disabledHint: hasSelection ? 'This note has no modulation to remove' : 'Select a note first',
          onClick:()=>hasExactKeyChange && removeKeyChangeAt(selectedMeasureIdx, selectedBeatIdx, selectedEventIdx || 0),
        },
      ],
    },
    {
      title:'Time Signature', items: TIME_SIGS.map(t => ({
        symbol:t.label, label:t.label, active: currentTS===t.label,
        disabled: !hasBarSelection, disabledHint: 'Select a note (or a bar) first',
        onClick:()=>hasBarSelection && changeTimeSigAt(selectedMeasureIdx, t.beats, t.beatType),
      })),
    },
    {
      title:'Dynamics', items: entriesOf('dynamics').map(e => ({
        symbol:'𝆑', label:e.text, hint:e.meaning, disabled:!hasSelection, onClick:()=>handleDynamic(e.text),
      })),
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
      {/* Playback tempo — always available, applies to the whole score */}
      <div style={{ padding:'10px 12px', borderBottom:'1px solid #f0f0f0' }}>
        <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:6,
          textTransform:'uppercase', letterSpacing:'0.05em' }}>Playback Tempo</div>
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <span style={{ fontSize:12, color:'#6b7280' }}>♩ =</span>
          <input type="number" min={20} max={300} value={score.tempo || 80}
            onChange={e => { const v = Number(e.target.value); if (v>=20 && v<=300) setTempo(v) }}
            style={{ width:56, fontSize:12, border:'1px solid #d1d5db', borderRadius:5,
              padding:'3px 6px', textAlign:'center', color:'#374151' }}
          />
        </div>
      </div>

      {/* Status hint — tells the user what their click will target */}
      <div style={{
        padding:'8px 12px', fontSize:11, lineHeight:1.4,
        background: hasSelection ? '#eff6ff' : '#fff7ed',
        color: hasSelection ? '#1d4ed8' : '#9a5b13',
        borderBottom:'1px solid #f0f0f0',
      }}>
        {selIsTextBar && 'Instruction bar selected — click it on the score to edit its text.'}
        {!selIsTextBar && !hasBarSelection && 'Select a bar for a time signature change, or a note for a key modulation / tempo / dynamics / text mark.'}
        {!selIsTextBar && hasBarSelection && !hasSelection && `Bar ${barNo} selected — Time Signature will insert a change here, in effect until the next change. Select a note (not just a bar) to modulate the key there.`}
        {hasSelection && `Applying to bar ${barNo}, beat ${selectedBeatIdx+1}. Key Signature will modulate starting at this exact note; Time Signature will insert a change at bar ${barNo}.`}
      </div>

      {/* Instruction (text) bar — a box for written instructions, no beats */}
      <div style={{ padding:'8px 12px', borderBottom:'1px solid #f0f0f0' }}>
        <div style={{ fontSize:11.5, fontWeight:600, color:'#374151', marginBottom:6 }}>Instruction bar</div>
        <div style={{ display:'flex', gap:6, marginBottom:6 }}>
          <button
            disabled={selectedMeasureIdx === null}
            onClick={() => insertTextBar(selectedMeasureIdx)}
            style={{ flex:1, fontSize:11, fontWeight:600, padding:'6px 4px', borderRadius:6, border:'1px solid #e5e7eb', background:'white', color:'#374151',
              cursor: selectedMeasureIdx === null ? 'not-allowed' : 'pointer', opacity: selectedMeasureIdx === null ? 0.55 : 1 }}>
            Insert after bar
          </button>
          <button
            onClick={() => insertTextBar(null)}
            style={{ flex:1, fontSize:11, fontWeight:600, padding:'6px 4px', borderRadius:6, border:'1px solid #e5e7eb', background:'white', color:'#374151', cursor:'pointer' }}>
            Add at end
          </button>
        </div>
        {selIsTextBar && (
          <>
            <label style={{ display:'flex', alignItems:'center', gap:6, fontSize:11, color:'#374151', marginBottom:6, cursor:'pointer' }}>
              <input type="checkbox" checked={!!selMeasure.wide}
                onChange={(e) => setTextBar(selectedMeasureIdx, { wide: e.target.checked })} />
              Full line width
            </label>
            <button
              onClick={() => deleteMeasure(selectedMeasureIdx)}
              style={{ width:'100%', fontSize:11, fontWeight:600, padding:'6px 0', borderRadius:6, border:'1px solid #dc2626', background:'#fef2f2', color:'#dc2626', cursor:'pointer' }}>
              Delete instruction bar
            </button>
          </>
        )}
      </div>
      <RepeatsPanel
        measures={score.parts[0]?.measures || []}
        repeats={score.repeats || []}
        voltas={score.voltas || []}
        range={selectedMeasureIdx === null ? null : [selectedMeasureIdx, selectedMeasureIdx]}
        actions={{ addRepeat, updateRepeat, removeRepeat, addVolta, updateVolta, removeVolta }}
      />
      {filtered.map((p, i) => (
        <PaletteSection key={p.title} title={p.title} defaultOpen={!!p.defaultOpen} forceOpen={!!search.trim()}>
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
  const score          = useSolfaStore(s => s.score)
  const selectedPartId = useSolfaStore(s => s.selectedPartId)
  const setActivePart  = useSolfaStore(s => s.setActivePart)
  const transposePartOctave = useSolfaStore(s => s.transposePartOctave)
  const addPart        = useSolfaStore(s => s.addPart)
  const removePart     = useSolfaStore(s => s.removePart)
  const movePart       = useSolfaStore(s => s.movePart)
  const parts = score.parts || []

  const askRemove = async (p) => {
    if (partHasContent(p)) {
      const ok = await dialog.confirm(`Remove ${p.name}? Everything written in it will be deleted. You can undo this with Ctrl+Z.`, { tone: 'danger', confirmLabel: 'Remove' })
      if (!ok) return
    }
    removePart(p.id)
  }

  const small = (disabled) => ({
    width:18, height:20, borderRadius:4, border:'1px solid #e5e7eb', background:'white',
    color: disabled ? '#d1d5db' : '#6b7280', fontSize:11, lineHeight:1, padding:0,
    cursor: disabled ? 'not-allowed' : 'pointer', flexShrink:0,
    display:'flex', alignItems:'center', justifyContent:'center',
  })

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:2, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Voice Parts
      </div>
      <div style={{ fontSize:10.5, color:'#9ca3af', marginBottom:8 }}>{arrangementLabel(score)}</div>
      {parts.map((p, i) => (
        <div key={p.id}
          style={{
            display:'flex', alignItems:'center', gap:3, padding:'6px 6px',
            marginBottom:3, borderRadius:6,
            background: selectedPartId === p.id ? '#eff6ff' : 'white',
            border: `1px solid ${selectedPartId === p.id ? '#93c5fd' : '#e5e7eb'}`,
            transition:'all 0.1s',
          }}
        >
          <span onClick={() => setActivePart(p.id)} style={{
            minWidth:24, height:22, padding:'0 3px', borderRadius:5, background:'#f3f4f6',
            display:'flex', alignItems:'center', justifyContent:'center',
            fontSize:10.5, fontWeight:700, color:'#1e3a8a', flexShrink:0, cursor:'pointer',
          }}>
            {p.label}
          </span>
          <span onClick={() => setActivePart(p.id)} title={p.name} style={{
            flex:1, minWidth:0, fontSize:12.5, fontWeight:500, color:'#1e2433', cursor:'pointer', marginLeft:3,
            overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
          }}>
            {p.name}
          </span>
          <button
            onClick={(e) => { e.stopPropagation(); movePart(p.id, -1) }}
            disabled={i === 0}
            title={i === 0 ? `${p.name} is already the top part` : `Move ${p.name} up`}
            style={small(i === 0)}
          >▲</button>
          <button
            onClick={(e) => { e.stopPropagation(); movePart(p.id, 1) }}
            disabled={i === parts.length - 1}
            title={i === parts.length - 1 ? `${p.name} is already the bottom part` : `Move ${p.name} down`}
            style={small(i === parts.length - 1)}
          >▼</button>
          <button
            onClick={(e) => { e.stopPropagation(); transposePartOctave(p.id, -1) }}
            title={`Shift every note in ${p.name} down one octave`}
            style={{ ...small(false), width:20, fontSize:10 }}
          >−8</button>
          <button
            onClick={(e) => { e.stopPropagation(); transposePartOctave(p.id, 1) }}
            title={`Shift every note in ${p.name} up one octave`}
            style={{ ...small(false), width:20, fontSize:10 }}
          >+8</button>
          <button
            onClick={(e) => { e.stopPropagation(); askRemove(p) }}
            disabled={parts.length <= 1}
            title={parts.length <= 1 ? 'A score needs at least one part' : `Remove ${p.name}`}
            style={{ ...small(parts.length <= 1), color: parts.length <= 1 ? '#d1d5db' : '#b91c1c' }}
          >✕</button>
        </div>
      ))}

      <div style={{ marginTop:12, fontSize:11, fontWeight:700, color:'#374151', marginBottom:6, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Add a part
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3, 1fr)', gap:5 }}>
        {Object.entries(VOICE_FAMILIES).map(([voice, fam]) => {
          const count = parts.filter(p => voiceIdOf(p) === voice).length
          return (
            <button key={voice} onClick={() => addPart(voice)}
              title={count ? `Add another ${fam.name} line — they are numbered ${fam.label}1, ${fam.label}2…` : `Add a ${fam.name} part`}
              style={{ padding:'6px 4px', border:'1px solid #d1d5db', borderRadius:6, background:'white', color:'#374151', fontSize:12, cursor:'pointer' }}>
              + {fam.name}
            </button>
          )
        })}
      </div>

      <div style={{ marginTop:10, fontSize:11, color:'#9ca3af', lineHeight:1.5 }}>
        Click a part to make it active for note entry. Adding a second Soprano, Tenor… numbers them S1, S2 / T1, T2.
        ▲ ▼ change the order parts are shown, played and exported in. −8 / +8 shift every note already entered in a
        part by a full octave — useful if a part (bass in particular) got entered at the wrong default octave.
      </div>
    </div>
  )
}

// ── Layout tab ───────────────────────────────────────────────────────────────
function LayoutTab({ zoom, setZoom }) {
  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:10, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Layout Options
      </div>
      <div style={{ marginBottom:12 }}>
        <div style={{ fontSize:11.5, color:'#374151', marginBottom:4, fontWeight:600 }}>Zoom</div>
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <button onClick={() => setZoom(Math.max(0.5, +(zoom - 0.1).toFixed(2)))}
            style={{ width:24, height:24, border:'1px solid #e5e7eb', borderRadius:4,
              background:'white', cursor:'pointer', fontSize:14, lineHeight:1 }}>−</button>
          <span style={{ flex:1, textAlign:'center', fontSize:12, fontWeight:600, color:'#1e2433' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button onClick={() => setZoom(Math.min(2, +(zoom + 0.1).toFixed(2)))}
            style={{ width:24, height:24, border:'1px solid #e5e7eb', borderRadius:4,
              background:'white', cursor:'pointer', fontSize:14, lineHeight:1 }}>+</button>
        </div>
        <input type="range" min={50} max={200} value={Math.round(zoom*100)}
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
  const score              = useSolfaStore(s => s.score)
  const selectedPartId     = useSolfaStore(s => s.selectedPartId)
  const selectedMeasureIdx = useSolfaStore(s => s.selectedMeasureIdx)
  const selectedBeatIdx    = useSolfaStore(s => s.selectedBeatIdx)
  const selectedEventIdx   = useSolfaStore(s => s.selectedEventIdx)

  const liveEvent = (() => {
    if (selectedPartId===null || selectedMeasureIdx===null || selectedBeatIdx===null || selectedEventIdx===null) return null
    const part = score.parts.find(p => p.id === selectedPartId)
    const beat = migrateMeasure(part?.measures[selectedMeasureIdx])?.beats[selectedBeatIdx]
    return beat?.events?.[selectedEventIdx] || null
  })()

  if (!liveEvent) {
    return (
      <div style={{ padding:'20px 16px', textAlign:'center' }}>
        <div style={{ fontSize:24, marginBottom:8, color:'#d1d5db' }}>d r m</div>
        <div style={{ fontSize:12, color:'#9ca3af', lineHeight:1.5 }}>
          Select a note to see<br/>its properties here
        </div>
      </div>
    )
  }

  const durLabel = { 4:'Whole beat', 3:'¾ beat', 2:'Half beat', 1:'Quarter beat' }[liveEvent.duration] || liveEvent.duration

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:10,
        textTransform:'uppercase', letterSpacing:'0.05em' }}>Note Properties</div>
      <div style={{ display:'flex', flexDirection:'column', gap:6, fontSize:12 }}>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'#6b7280' }}>Type</span>
          <span style={{ fontWeight:600 }}>
            {liveEvent.type==='note' ? 'Note' : liveEvent.type==='sustain' ? 'Sustain' : 'Rest'}
          </span>
        </div>
        {liveEvent.type==='note' && (
          <div style={{ display:'flex', justifyContent:'space-between' }}>
            <span style={{ color:'#6b7280' }}>Syllable</span>
            <span style={{ fontWeight:600 }}>{liveEvent.syllable}</span>
          </div>
        )}
        {liveEvent.type==='note' && liveEvent.octave !== 0 && (
          <div style={{ display:'flex', justifyContent:'space-between' }}>
            <span style={{ color:'#6b7280' }}>Octave</span>
            <span style={{ fontWeight:600 }}>{liveEvent.octave > 0 ? `+${liveEvent.octave}` : liveEvent.octave}</span>
          </div>
        )}
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span style={{ color:'#6b7280' }}>Duration</span>
          <span style={{ fontWeight:600 }}>{durLabel}</span>
        </div>
        {liveEvent.lyric && (
          <div style={{ display:'flex', justifyContent:'space-between' }}>
            <span style={{ color:'#6b7280' }}>Lyric</span>
            <span style={{ fontWeight:600 }}>{liveEvent.lyric}</span>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Lyrics tab ───────────────────────────────────────────────────────────────
const LYRIC_LAYOUTS = [
  { id:'inline',                    label:'Inline',                 hint:'Every syllable sits under its own note.' },
  { id:'verse1-inline-rest-below',  label:'Verse 1 inline, rest below', hint:'Verse 1 synced to notes; verses 2+ printed as text after the score.' },
  { id:'below-score-only',         label:'Below score only',       hint:'No inline sync — all verses printed as text under the score.' },
  { id:'between-alto-tenor',       label:'Between Alto & Tenor',   hint:'One shared lyric line, positioned under the Alto part.' },
  { id:'per-voice',                label:'Per voice',              hint:'Each voice keeps its own independent lyric line (rounds/canons).' },
  { id:'instrumental',             label:'Instrumental',           hint:'No lyrics anywhere in the score.' },
]

// Which voices an "Automatic" verse appears under — mirrors the renderer's rule.
function solfaAutoVoiceIds(score) {
  const parts = score.parts || []
  const layout = score.lyricLayout || 'inline'
  const dup = score.lyricDuplication || 'per-voice-copy'
  if (layout === 'instrumental' || layout === 'below-score-only') return []
  if (layout === 'per-voice') return parts.map(p => p.id)
  if (layout === 'between-alto-tenor') {
    const alto = parts.findIndex(p => (p.label || '').toUpperCase().startsWith('A'))
    const lead = alto >= 0 ? alto : Math.floor((parts.length - 1) / 2)
    return parts[lead] ? [parts[lead].id] : []
  }
  return dup === 'per-voice-copy' ? parts.map(p => p.id) : (parts[0] ? [parts[0].id] : [])
}

function LyricsTab() {
  const score              = useSolfaStore(s => s.score)
  const setLyricLayout      = useSolfaStore(s => s.setLyricLayout)
  const setLyricDuplication = useSolfaStore(s => s.setLyricDuplication)
  const addVerse             = useSolfaStore(s => s.addVerse)
  const updateVerse           = useSolfaStore(s => s.updateVerse)
  const removeVerse            = useSolfaStore(s => s.removeVerse)
  const toggleInstrumentalMeasure = useSolfaStore(s => s.toggleInstrumentalMeasure)
  const selectedMeasureIdx = useSolfaStore(s => s.selectedMeasureIdx)

  const layout = score.lyricLayout || 'inline'
  const duplication = score.lyricDuplication || 'per-voice-copy'
  const verses = score.verses || []
  const showDuplicationToggle = layout === 'inline' || layout === 'verse1-inline-rest-below'
  const isInstrumental = selectedMeasureIdx !== null && (score.instrumentalMeasures||[]).includes(selectedMeasureIdx)
  // for the "Instrumental measure" note below (these used to be referenced here without being defined)
  const selIsTextBar = selectedMeasureIdx !== null && score.parts[0]?.measures?.[selectedMeasureIdx]?.kind === 'text'
  const barNo = selectedMeasureIdx === null ? 0
    : (score.parts[0]?.measures || []).slice(0, selectedMeasureIdx + 1).filter(m => m.kind !== 'text').length

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:6, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Layout
      </div>
      <select value={layout} onChange={e => setLyricLayout(e.target.value)}
        style={{ width:'100%', fontSize:12, border:'1px solid #d1d5db', borderRadius:6,
          padding:'6px 8px', color:'#1e2433', marginBottom:6 }}>
        {LYRIC_LAYOUTS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
      <div style={{ fontSize:10.5, color:'#9ca3af', lineHeight:1.4, marginBottom:12 }}>
        {LYRIC_LAYOUTS.find(l => l.id===layout)?.hint}
      </div>

      {showDuplicationToggle && (
        <div style={{ marginBottom:14 }}>
          <div style={{ fontSize:11.5, fontWeight:600, color:'#374151', marginBottom:5 }}>Duplication</div>
          <div style={{ display:'flex', gap:6 }}>
            {[
              { id:'shared', label:'Shared line' },
              { id:'per-voice-copy', label:'Per-voice copy' },
            ].map(opt => (
              <button key={opt.id} onClick={() => setLyricDuplication(opt.id)}
                style={{
                  flex:1, fontSize:10.5, padding:'6px 4px', borderRadius:6,
                  border: duplication===opt.id ? '1px solid #2563eb' : '1px solid #e5e7eb',
                  background: duplication===opt.id ? '#eff6ff' : 'white',
                  color: duplication===opt.id ? '#1d4ed8' : '#6b7280',
                  cursor:'pointer', fontWeight:600,
                }}>{opt.label}</button>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginBottom:12, padding:'8px 10px', background:'#f9fafb',
        border:'1px solid #e5e7eb', borderRadius:6 }}>
        <div style={{ fontSize:11.5, fontWeight:600, color:'#374151', marginBottom:4 }}>
          Instrumental measure
        </div>
        <div style={{ fontSize:10.5, color:'#9ca3af', marginBottom:6, lineHeight:1.4 }}>
          {selectedMeasureIdx !== null
            ? (selIsTextBar ? 'Instruction bar selected.' : `Bar ${barNo} selected.`)
            : 'Select a bar on the score first.'}
        </div>
        <button
          disabled={selectedMeasureIdx === null}
          onClick={() => toggleInstrumentalMeasure(selectedMeasureIdx)}
          style={{
            width:'100%', fontSize:11, fontWeight:600, padding:'6px 0', borderRadius:6,
            border: '1px solid ' + (isInstrumental ? '#dc2626' : '#e5e7eb'),
            background: isInstrumental ? '#fef2f2' : 'white',
            color: isInstrumental ? '#dc2626' : '#374151',
            cursor: selectedMeasureIdx === null ? 'not-allowed' : 'pointer',
            opacity: selectedMeasureIdx === null ? 0.55 : 1,
          }}>
          {isInstrumental ? 'Un-flag as instrumental' : 'Flag bar as instrumental'}
        </button>
      </div>

      <VersePanel
        useStore={useSolfaStore}
        partLabel={p => p.label}
        autoVoiceIds={solfaAutoVoiceIds}
        autoHint={`Follows the Layout above — ${LYRIC_LAYOUTS.find(l => l.id===layout)?.hint || ''}`}
      />
    </div>
  )
}

// ── Markers (navigation) tab ─────────────────────────────────────────────────
const MARKER_TYPES = [
  { id:'verse-label',        label:'Verse tag (1. / 2. / REF)', needsLabel:true, placeholder:'1.' },
  { id:'repeat-to-refrain',  label:'D.S. → Refrain',            needsLabel:false },
  { id:'fine',               label:'Fine',                      needsLabel:false },
  { id:'dc',                 label:'D.C.',                      needsLabel:false },
  { id:'dc-al-fine',         label:'D.C. al Fine',              needsLabel:false },
  { id:'dc-al-coda',         label:'D.C. al Coda',              needsLabel:false },
  { id:'segno',              label:'Segno',                     needsLabel:false },
  { id:'ds',                 label:'D.S.',                      needsLabel:false },
  { id:'ds-al-fine',         label:'D.S. al Fine',              needsLabel:false },
  { id:'ds-al-coda',         label:'D.S. al Coda',              needsLabel:false },
  { id:'to-coda',            label:'To Coda',                   needsLabel:false },
  { id:'coda',               label:'Coda',                      needsLabel:false },
]

function MarkersTab() {
  const score              = useSolfaStore(s => s.score)
  const selectedMeasureIdx = useSolfaStore(s => s.selectedMeasureIdx)
  const addNavigationMarker  = useSolfaStore(s => s.addNavigationMarker)
  const removeNavigationMarker = useSolfaStore(s => s.removeNavigationMarker)
  const [markerType, setMarkerType] = useState('verse-label')
  const [labelText,  setLabelText ] = useState('1.')

  const selectedBeatIdx  = useSolfaStore(s => s.selectedBeatIdx)
  const selectedEventIdx = useSolfaStore(s => s.selectedEventIdx)
  const selectedPartId   = useSolfaStore(s => s.selectedPartId)
  // a selected note makes the marker note-level; otherwise it stays bar-level
  const notePos = selectedBeatIdx != null ? [selectedBeatIdx, selectedEventIdx || 0, selectedPartId] : []
  const markers = score.navigationMarkers || []
  const typeInfo = MARKER_TYPES.find(t => t.id===markerType)

  const handleAdd = () => {
    if (selectedMeasureIdx === null) return
    const defaultLabels = {
      'repeat-to-refrain':'D.S. → Refrain', fine:'Fine', dc:'D.C.', 'dc-al-fine':'D.C. al Fine', 'dc-al-coda':'D.C. al Coda',
      segno:'𝄋', ds:'D.S.', 'ds-al-fine':'D.S. al Fine', 'ds-al-coda':'D.S. al Coda',
      'to-coda':'To Coda', coda:'𝄌',
    }
    const label = typeInfo.needsLabel ? (labelText || '1.') : defaultLabels[markerType]
    addNavigationMarker(markerType, selectedMeasureIdx, label, null, ...notePos)
  }

  return (
    <div style={{ padding:'10px 12px' }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#374151', marginBottom:6, textTransform:'uppercase', letterSpacing:'0.05em' }}>
        Add Marker
      </div>
      <div style={{ fontSize:10.5, color: selectedMeasureIdx===null ? '#9a5b13' : '#1d4ed8',
        marginBottom:8, lineHeight:1.4 }}>
        {selectedMeasureIdx === null ? 'Select a bar on the score first.' : (selectedBeatIdx != null ? `Will attach to the selected note (bar ${selectedMeasureIdx+1}).` : `Will attach to bar ${selectedMeasureIdx+1}. Select a note to attach it to that note instead.`)}
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:6, marginBottom:8 }}>
        {[['segno','Segno'], ['coda','Coda'], ['ds-al-coda','D.S. al Coda'], ['to-coda','To Coda']].map(([id, name]) => (
          <button key={id}
            disabled={selectedMeasureIdx === null}
            onClick={() => {
              const labels = { segno:'𝄋', coda:'𝄌', 'ds-al-coda':'D.S. al Coda', 'to-coda':'To Coda' }
              addNavigationMarker(id, selectedMeasureIdx, labels[id], null, ...notePos)
            }}
            style={{
              fontSize:11.5, fontWeight:600, padding:'6px 0', borderRadius:6,
              border:'1px solid #d1d5db', background: selectedMeasureIdx===null ? '#f3f4f6' : 'white',
              color: selectedMeasureIdx===null ? '#9ca3af' : '#1d4ed8',
              cursor: selectedMeasureIdx===null ? 'not-allowed' : 'pointer',
            }}>{name}</button>
        ))}
      </div>
      <select value={markerType} onChange={e => setMarkerType(e.target.value)}
        style={{ width:'100%', fontSize:12, border:'1px solid #d1d5db', borderRadius:6,
          padding:'6px 8px', color:'#1e2433', marginBottom:6 }}>
        {MARKER_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      {typeInfo?.needsLabel && (
        <input value={labelText} onChange={e => setLabelText(e.target.value)}
          placeholder={typeInfo.placeholder}
          style={{ width:'100%', fontSize:12, border:'1px solid #d1d5db', borderRadius:6,
            padding:'6px 8px', color:'#1e2433', marginBottom:6, boxSizing:'border-box' }}/>
      )}
      <button
        disabled={selectedMeasureIdx === null}
        onClick={handleAdd}
        style={{
          width:'100%', fontSize:11.5, fontWeight:600, padding:'7px 0', borderRadius:6,
          border:'1px solid #2563eb', background: selectedMeasureIdx===null ? '#f3f4f6' : '#2563eb',
          color: selectedMeasureIdx===null ? '#9ca3af' : 'white',
          cursor: selectedMeasureIdx===null ? 'not-allowed' : 'pointer',
        }}>
        + Add marker
      </button>

      <div style={{ fontSize:11, fontWeight:700, color:'#374151', margin:'16px 0 6px', textTransform:'uppercase', letterSpacing:'0.05em' }}>
        On this score
      </div>
      {markers.length === 0 && (
        <div style={{ fontSize:11, color:'#9ca3af' }}>No markers yet.</div>
      )}
      {markers
        .slice()
        .sort((a,b) => a.atMeasure - b.atMeasure)
        .map(mk => (
        <div key={mk.id} style={{ display:'flex', alignItems:'center', gap:6,
          padding:'5px 8px', marginBottom:4, borderRadius:6, background:'#f9fafb',
          border:'1px solid #e5e7eb' }}>
          <span style={{ fontSize:10, color:'#9ca3af', minWidth:34 }}>bar {mk.atMeasure+1}</span>
          <span style={{ flex:1, fontSize:11.5, fontWeight:600, color:'#1e2433' }}>
            {mk.type === 'segno' ? 'Segno' : mk.type === 'coda' ? 'Coda' : mk.label}
          </span>
          <button onClick={() => removeNavigationMarker(mk.id)}
            style={{ border:'none', background:'none', color:'#9ca3af', cursor:'pointer', fontSize:13 }}>×</button>
        </div>
      ))}
    </div>
  )
}

// ── Main SolfaSidebar component ──────────────────────────────────────────────
export default function SolfaSidebar({ collapsed, setCollapsed, zoom, setZoom }) {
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
      overflow: 'hidden',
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
              flex:1, padding:'7px 0', fontSize:8.6, fontWeight:700,
              border:'none', background:'none', cursor:'pointer',
              borderBottom: activeTab===tab.id ? '2px solid #2563eb' : '2px solid transparent',
              color: activeTab===tab.id ? '#2563eb' : '#6b7280',
              letterSpacing:'0.01em',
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
        {activeTab==='markers'    && <MarkersTab />}
        {activeTab==='layout'     && <LayoutTab zoom={zoom} setZoom={setZoom} />}
        {activeTab==='properties' && <PropertiesTab />}
      </div>
    </div>
  )
}