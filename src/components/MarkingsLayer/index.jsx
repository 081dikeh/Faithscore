// src/components/MarkingsLayer/index.jsx
// Draws dynamics, hairpins, octave lines and staff text at the positions the placement engine
// (src/layout/placement.js) calculates, and lets the user move them like MuseScore does:
//
//   drag            move the marking anywhere (saved as an offset in staff spaces)
//   arrow keys      nudge the selected marking by 0.25 sp (Shift = 1 sp)
//   X               flip the selected marking above ↔ below the staff
//   double-click    put it back at its automatic position
//   Delete          remove it (handled by the store, as before)
//
// A moved marking keeps its musical anchor (the note/beat it belongs to); only its offset from
// the automatic position is stored, so it follows the music when the layout changes.
import { useEffect, useMemo, useRef, useState } from 'react'
import { layoutMarkings } from '../../layout/placement'
import { getInstrument } from '../../audio/instruments'
import { FONT_SCORE } from '../../fonts/fonts'
import { measureCapacity } from '../../store/scoreStore'
import { pointerToLocal } from '../../utils/notePlacement.js'

let _ctx
const _w = new Map()
function measureText(text, px, { style = 'normal', weight = 'normal' } = {}) {
  const key = `${style}|${weight}|${px.toFixed(2)}|${text}`
  const hit = _w.get(key)
  if (hit != null) return hit
  let w = String(text).length * px * 0.5
  try {
    if (!_ctx) _ctx = document.createElement('canvas').getContext('2d')
    _ctx.font = `${style} ${weight} ${px}px ${FONT_SCORE}`
    w = _ctx.measureText(String(text)).width
  } catch (_) {}
  if (_w.size > 3000) _w.clear()
  _w.set(key, w)
  return w
}

const INK = '#1e293b'
const SEL = '#2563eb'
const KIND_OF = { dynamic: 'dynamic', hairpin: 'hairpin', ottava: 'octaveLine', staffText: 'staffText' }

export default function MarkingsLayer({
  zones, score, selectedMarking, onSelect, onOffset, onPlacement, rootRef, debug = false,
}) {
  const [drag, setDrag] = useState(null) // { id, kind, sp, ox, oy, dx, dy }
  const dragRef = useRef(null) // always current: pointer events can arrive before React re-renders
  const svgRef = useRef(null)
  const setDragBoth = (v) => { dragRef.current = v; setDrag(v) }

  const result = useMemo(
    () =>
      layoutMarkings({
        zones: zones.filter((z) => z.type === 'measure' && z.staveLineSpacing && z.beatAnchors),
        score: {
          parts: score.parts,
          dynamics: score.dynamics || [],
          hairpins: score.hairpins || [],
          octaveLines: score.octaveLines || [],
          staffTexts: score.staffTexts || [],
        },
        isVocal: (p) => !!getInstrument(p?.instrument).voice,
        capacity: (p, m) => measureCapacity(p?.measures?.[m]?.timeSignature),
        measureText,
      }),
    [zones, score.parts, score.dynamics, score.hairpins, score.octaveLines, score.staffTexts],
  )

  const selId = selectedMarking?.id
  const selItem = result.byId.get(selId)

  // keyboard: nudge and flip the selected marking
  useEffect(() => {
    if (!selItem) return undefined
    const onKey = (e) => {
      const t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const kind = KIND_OF[selItem.kind]
      const step = e.shiftKey ? 1 : 0.25
      const o = selItem.offsetSp
      if (e.key === 'ArrowUp') onOffset(kind, selItem.id, { x: o.x, y: o.y - step })
      else if (e.key === 'ArrowDown') onOffset(kind, selItem.id, { x: o.x, y: o.y + step })
      else if (e.key === 'ArrowLeft') onOffset(kind, selItem.id, { x: o.x - step, y: o.y })
      else if (e.key === 'ArrowRight') onOffset(kind, selItem.id, { x: o.x + step, y: o.y })
      else if ((e.key === 'x' || e.key === 'X') && !e.ctrlKey && !e.metaKey) {
        onPlacement(kind, selItem.id, selItem.side === 'above' ? 'below' : 'above')
        onOffset(kind, selItem.id, null) // flipping starts from the automatic position on the new side
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [selItem, onOffset, onPlacement])

  const begin = (e, item, piece) => {
    e.stopPropagation()
    onSelect(KIND_OF[item.kind], item.id)
    const root = rootRef?.current
    if (!root) return
    const p = pointerToLocal(e, root)
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setDragBoth({ id: item.id, kind: KIND_OF[item.kind], sp: piece.sp, ox: item.offsetSp.x, oy: item.offsetSp.y, sx: p.x, sy: p.y, dx: 0, dy: 0 })
  }
  const move = (e) => {
    const d = dragRef.current
    if (!d) return
    const p = pointerToLocal(e, rootRef.current)
    setDragBoth({ ...d, dx: p.x - d.sx, dy: p.y - d.sy })
  }
  const end = (e) => {
    const d = dragRef.current
    if (!d) return
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    const p = pointerToLocal(e, rootRef.current) // final position, not the last re-rendered one
    const dx = p.x - d.sx, dy = p.y - d.sy
    if (Math.abs(dx) + Math.abs(dy) > 2) {
      const r = (v) => Math.round(v * 20) / 20 // 0.05 sp resolution
      onOffset(d.kind, d.id, { x: r(d.ox + dx / d.sp), y: r(d.oy + dy / d.sp) })
    }
    setDragBoth(null)
  }

  const nodes = []
  for (const item of result.items) {
    const kind = KIND_OF[item.kind]
    const isSel = selId === item.id
    const live = drag && drag.id === item.id ? { dx: drag.dx, dy: drag.dy } : { dx: 0, dy: 0 }
    item.pieces.forEach((piece, pi) => {
      const { shape: s, sp } = piece
      const y = piece.baseline
      const dx = piece.dx
      const pad = 0.3 * sp
      const hit = (
        <rect
          key={`hit-${item.id}-${pi}`}
          data-export-skip
          x={piece.box.x0 - pad} y={piece.box.y0 - pad}
          width={piece.box.x1 - piece.box.x0 + 2 * pad} height={piece.box.y1 - piece.box.y0 + 2 * pad}
          fill="transparent" style={{ pointerEvents: 'all', cursor: drag ? 'grabbing' : 'grab' }}
          onPointerDown={(e) => begin(e, item, piece)}
          onPointerMove={move}
          onPointerUp={end}
          onDoubleClick={(e) => { e.stopPropagation(); onOffset(kind, item.id, null) }}
        >
          <title>{'Drag to move · arrows nudge · X flips above/below · double-click resets · Delete removes'}</title>
        </rect>
      )
      let art = null
      if (s.type === 'dynamic') {
        art = s.glyphs ? (
          <text x={s.cx + dx} y={y} textAnchor="middle" fontFamily="Leland" fontSize={s.em} fill={INK} style={{ userSelect: 'none' }}>{s.glyphs.text}</text>
        ) : (
          <text x={s.cx + dx} y={y} textAnchor="middle" fontFamily={FONT_SCORE} fontStyle="italic" fontWeight="bold" fontSize={2.02 * sp} fill={INK} style={{ userSelect: 'none' }}>{s.value}</text>
        )
      } else if (s.type === 'text') {
        art = (
          <text x={s.x + dx} y={y} fontFamily={FONT_SCORE} fontSize={s.em} fontStyle={s.jump ? 'italic' : 'normal'} fontWeight={s.jump ? 'bold' : 'normal'} fill={INK} style={{ userSelect: 'none' }}>{s.text}</text>
        )
      } else if (s.type === 'hairpin') {
        const x0 = s.x0 + dx, x1 = s.x1 + dx
        art = (
          <path
            d={`M ${x0} ${y - s.h0 / 2} L ${x1} ${y - s.h1 / 2} M ${x0} ${y + s.h0 / 2} L ${x1} ${y + s.h1 / 2}`}
            stroke={INK} strokeWidth={s.lineWidth} fill="none" strokeLinecap="butt"
          />
        )
      } else if (s.type === 'ottava') {
        const x0 = s.x0 + dx, x1 = s.x1 + dx
        const lineX0 = x0 + (s.first ? s.labelW : 0)
        const dash = `${0.55 * sp} ${0.45 * sp}`
        art = (
          <g>
            {s.label && <text x={x0} y={y + 0.32 * s.em} fontFamily={FONT_SCORE} fontStyle="italic" fontSize={s.em} fill={INK} style={{ userSelect: 'none' }}>{s.label}</text>}
            <line x1={lineX0} y1={y} x2={x1} y2={y} stroke={INK} strokeWidth={s.lineWidth} strokeDasharray={dash} />
            {s.last && <line x1={x1} y1={y} x2={x1} y2={y + s.hookDir * s.hook} stroke={INK} strokeWidth={s.lineWidth} />}
          </g>
        )
      }
      nodes.push(
        <g key={`${item.id}-${pi}`} transform={`translate(${live.dx} ${live.dy})`}>
          {isSel && (
            <rect data-export-skip x={piece.box.x0 - pad} y={piece.box.y0 - pad} width={piece.box.x1 - piece.box.x0 + 2 * pad} height={piece.box.y1 - piece.box.y0 + 2 * pad}
              fill="rgba(37,99,235,0.10)" stroke={SEL} strokeWidth={1.2} rx={3} style={{ pointerEvents: 'none' }} />
          )}
          {art}
          {hit}
        </g>,
      )
    })
  }

  return (
    <svg
      ref={svgRef}
      data-markings-layer
      style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none', zIndex: 30 }}
    >
      {nodes}
      {debug && <PlacementDiagnostics zones={zones} result={result} />}
    </svg>
  )
}

// Diagnostic mode: staff-line centres, staff space, anchors, boxes, offsets in sp, clearances
// and collision warnings — so "why is this too close / too far / overlapping?" can be answered.
function PlacementDiagnostics({ zones, result }) {
  const seen = new Set()
  const staves = []
  for (const z of zones) {
    if (z.type !== 'measure' || !z.staveLineSpacing) continue
    const k = `${z.partId}@${Math.round(z.y)}`
    if (seen.has(k)) continue
    seen.add(k)
    staves.push(z)
  }
  const f = (v) => (Math.round(v * 100) / 100).toString()
  return (
    <g data-export-skip fontFamily="ui-monospace, Menlo, Consolas, monospace" fontSize={8} style={{ pointerEvents: 'none' }}>
      {staves.map((z) => {
        const sp = z.staveLineSpacing, top = z.staveTopLineY, bot = top + 4 * sp
        return (
          <g key={`st-${z.partId}-${z.y}`}>
            <line x1={z.x} x2={z.x + 260} y1={top} y2={top} stroke="#16a34a" strokeWidth={0.6} strokeDasharray="3 2" />
            <line x1={z.x} x2={z.x + 260} y1={bot} y2={bot} stroke="#16a34a" strokeWidth={0.6} strokeDasharray="3 2" />
            <text x={z.x + 2} y={top - 2} fill="#16a34a">top line y={f(top)} · 1 sp = {f(sp)} px</text>
            <text x={z.x + 2} y={bot + 9} fill="#16a34a">bottom line y={f(bot)} · staff = 4 sp = {f(4 * sp)} px</text>
          </g>
        )
      })}
      {result.items.flatMap((it) =>
        it.pieces.map((p, i) => {
          const bad = it.collisions && it.collisions.length
          const d = p.diag
          const col = bad ? '#dc2626' : '#0ea5e9'
          return (
            <g key={`dg-${it.id}-${i}`}>
              <rect x={p.box.x0} y={p.box.y0} width={p.box.x1 - p.box.x0} height={p.box.y1 - p.box.y0} fill="none" stroke={col} strokeWidth={0.7} />
              <circle cx={(p.box.x0 + p.box.x1) / 2} cy={d.anchorY} r={1.6} fill={col} />
              <text x={p.box.x0} y={d.side === 'above' ? p.box.y0 - 2 : p.box.y1 + 8} fill={col}>
                {it.kind} {d.side} · auto {f(d.autoShiftSp)} sp · user {f(d.userOffsetSp.x)},{f(d.userOffsetSp.y)} sp · gap {f(d.clearanceToStaffSp)} sp{bad ? ' · COLLIDES with ' + it.collisions.map((id) => result.byId.get(id)?.kind + '@' + (Math.round(result.byId.get(id)?.pieces[0]?.box.x0 ?? 0))).join(', ') : ''}
              </text>
            </g>
          )
        }),
      )}
    </g>
  )
}