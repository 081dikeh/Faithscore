// src/utils/exportScore.js
// ─────────────────────────────────────────────────────────────────────────────
// Export utilities: MusicXML, MIDI (via binary), Print/PDF
// ─────────────────────────────────────────────────────────────────────────────

import { DURATION_BEATS, noteDuration, measureCapacity, normalizeMeasure, PAGE_SIZES_MM, useScoreStore } from '../store/scoreStore.js'
import { dialog } from './dialog.js'
import { guessInstrumentId, getInstrument, INSTRUMENTS } from '../audio/instruments.js'
import { buildPlaySegments, expandRepeats, effectiveRepeats, markersFromStaffTexts } from './segnoNavigation.js'
import { unzipSync } from 'fflate'

// ── Helpers ───────────────────────────────────────────────────────────────────
function xml(tag, attrs, ...children) {
  const attrStr = Object.entries(attrs||{}).map(([k,v]) => ` ${k}="${v}"`).join('')
  const inner = children.flat().join('\n')
  return `<${tag}${attrStr}>${inner}</${tag}>`
}
function xmlLeaf(tag, val, attrs) {
  const attrStr = Object.entries(attrs||{}).map(([k,v]) => ` ${k}="${v}"`).join('')
  return `<${tag}${attrStr}>${val}</${tag}>`
}

const DUR_TO_XML = { w:'whole', h:'half', q:'quarter', '8':'eighth', '16':'16th', '32':'32nd' }
const DUR_TO_DIVS = { w:16, h:8, q:4, '8':2, '16':1, '32':0 }  // divisions=4 per quarter
const DIVISIONS = 4  // quarter note = 4 divisions

// Maps our internal articulation-mark names to MusicXML notation elements.
// Some live under <articulations>, some are their own <notations> sibling
// (fermata), and some live under <ornaments>.
const ARTICULATION_XML = {
  staccato: { group: 'articulations', tag: 'staccato' },
  staccatissimo: { group: 'articulations', tag: 'staccatissimo' },
  tenuto: { group: 'articulations', tag: 'tenuto' },
  accent: { group: 'articulations', tag: 'accent' },
  marcato: { group: 'articulations', tag: 'strong-accent' },
  portato: { group: 'articulations', tag: 'detached-legato' },
  fermata: { group: 'fermata', tag: 'fermata' },
  trill: { group: 'ornaments', tag: 'trill-mark' },
  mordent: { group: 'ornaments', tag: 'mordent' },
  turn: { group: 'ornaments', tag: 'turn' },
  harmonic: { group: 'technical', tag: 'harmonic' },
  'snap-pizz': { group: 'technical', tag: 'snap-pizzicato' },
}

const DYNAMIC_TAGS = new Set(['ppp','pp','p','mp','mf','f','ff','fff','sfz','fp'])

// ── MusicXML Export ────────────────────────────────────────────────────────────
export function exportMusicXML(score) {
  const parts = score.parts
  const numMeasures = Math.max(...parts.map(p => p.measures.length), 0)

  const partListItems = parts.map((p, i) =>
    xml('score-part', { id: `P${i+1}` },
      xmlLeaf('part-name', p.name),
      xml('score-instrument', { id: `P${i+1}-I1` }, xmlLeaf('instrument-name', getInstrument(p.instrument).name)),
      xml('midi-instrument', { id: `P${i+1}-I1` },
        xmlLeaf('midi-channel', getInstrument(p.instrument).unpitched ? '10' : String(Math.min(16, i + 1 + (i >= 9 ? 1 : 0)))),
        getInstrument(p.instrument).unpitched
          ? xmlLeaf('midi-unpitched', String(getInstrument(p.instrument).drum + 1))
          : xmlLeaf('midi-program', String(getInstrument(p.instrument).program + 1)))
    )
  )

  const partElements = parts.map((part, pi) => {
    const clef = part.clef || 'treble'
    const measures = []

    for (let mi = 0; mi < numMeasures; mi++) {
      const m   = part.measures[mi]
      if (!m) continue
      const ts  = m.timeSignature || { beats: 4, beatType: 4 }
      const ks  = m.keySignature ?? 0
      const capacity = measureCapacity(ts)

      const attrs = mi === 0 ? xml('attributes', {},
        xmlLeaf('divisions', DIVISIONS),
        xml('key', {}, xmlLeaf('fifths', ks)),
        xml('time', {}, xmlLeaf('beats', ts.beats), xmlLeaf('beat-type', ts.beatType)),
        xml('clef', {},
          xmlLeaf('sign', clef === 'bass' ? 'F' : clef === 'alto' || clef === 'tenor' ? 'C' : 'G'),
          xmlLeaf('line', clef === 'bass' ? '4' : clef === 'alto' ? '3' : clef === 'tenor' ? '4' : '2'),
          clef === 'treble8' ? xmlLeaf('clef-octave-change', '-1') : ''
        )
      ) : ''

      // ── Gather every marking that belongs to this part+measure, tagged with
      // the beat it should appear before ────────────────────────────────────
      const pending = []
      ;(score.dynamics||[]).forEach(d => {
        if (d.partId === part.id && d.measureIndex === mi)
          pending.push({ beat: d.beat, xml: xml('direction', { placement: d.placement || 'below' },
            xml('direction-type', {}, xml('dynamics', {},
              DYNAMIC_TAGS.has(d.value) ? xml(d.value, {}) : xmlLeaf('other-dynamics', d.value)
            ))
          )})
      })
      ;(score.staffTexts||[]).forEach(t => {
        if (t.partId === part.id && t.measureIndex === mi)
          pending.push({ beat: t.beat, xml: xml('direction', { placement: t.placement || 'above' },
            xml('direction-type', {}, xmlLeaf('words', t.text))
          )})
      })
      ;(score.rehearsalMarks||[]).forEach(r => {
        if (r.measureIndex === mi && pi === 0) // rehearsal marks are score-wide; attach once, on the top part
          pending.push({ beat: 0, xml: xml('direction', { placement: 'above' },
            xml('direction-type', {}, xmlLeaf('rehearsal', r.text))
          )})
      })
      ;(score.hairpins||[]).forEach(h => {
        if (h.partId !== part.id) return
        if (h.startMeasure === mi)
          pending.push({ beat: h.startBeat, xml: xml('direction', { placement: h.placement || 'below' },
            xml('direction-type', {}, xml('wedge', { type: h.type === 'cresc' ? 'crescendo' : 'diminuendo', number: '1' }))
          )})
        if (h.endMeasure === mi)
          pending.push({ beat: h.endBeat, xml: xml('direction', { placement: h.placement || 'below' },
            xml('direction-type', {}, xml('wedge', { type: 'stop', number: '1' }))
          )})
      })
      // 8va / 8vb / 15ma / 15mb: MusicXML <octave-shift>. type="down" = written lower than it
      // sounds (8va / 15ma); type="up" = written higher (8vb / 15mb). Stop sits at the bar's end.
      ;(score.octaveLines||[]).forEach(o => {
        if (o.partId !== part.id) return
        const below = /8vb|15mb/i.test(o.type)
        const size = /15/.test(o.type) ? '15' : '8'
        const side = o.placement || (below ? 'below' : 'above')
        if (o.startMeasure === mi)
          pending.push({ beat: 0, xml: xml('direction', { placement: side },
            xml('direction-type', {}, xml('octave-shift', { type: below ? 'up' : 'down', size, number: '1' }))
          )})
        if (o.endMeasure === mi)
          pending.push({ beat: capacity, xml: xml('direction', { placement: side },
            xml('direction-type', {}, xml('octave-shift', { type: 'stop', size, number: '1' }))
          )})
      })
      pending.sort((a, b) => a.beat - b.beat)

      let cursorBeat = 0
      const noteElements = []
      const flushPendingUpTo = (beat) => {
        while (pending.length && pending[0].beat <= beat + 1e-6) {
          noteElements.push(pending.shift().xml)
        }
      }

      m.notes.filter(n => !n.chordWith).forEach(n => {
        flushPendingUpTo(cursorBeat)

        const dur  = noteDuration(n)
        const divs = Math.round(dur * DIVISIONS)
        const type = DUR_TO_XML[n.duration] || 'quarter'

        // Per-note notations: articulations / fermata / ornaments / technical
        const marks = n.articulations || (n.articulation ? [n.articulation] : [])
        const grouped = {}
        marks.forEach(mark => {
          const info = ARTICULATION_XML[mark]
          if (!info) return
          grouped[info.group] = grouped[info.group] || []
          grouped[info.group].push(xml(info.tag, {}))
        })
        const notationChildren = []
        if (n.tieStart) notationChildren.push(xml('tied', { type: 'start' }))
        if (grouped.articulations) notationChildren.push(xml('articulations', {}, ...grouped.articulations))
        if (grouped.fermata) notationChildren.push(...grouped.fermata)
        if (grouped.ornaments) notationChildren.push(xml('ornaments', {}, ...grouped.ornaments))
        if (grouped.technical) notationChildren.push(xml('technical', {}, ...grouped.technical))
        const notations = notationChildren.length ? xml('notations', {}, ...notationChildren) : ''

        if (n.isRest) {
          noteElements.push(xml('note', {},
            xml('rest', {}),
            xmlLeaf('duration', divs),
            xmlLeaf('type', type),
          ))
        } else {
          const p   = n.pitch
          const acc = p.accidental === '#' ? 'sharp' : p.accidental === 'b' ? 'flat'
                    : p.accidental === '##' ? 'double-sharp' : p.accidental === 'bb' ? 'flat-flat' : ''

          noteElements.push(xml('note', {},
            xml('pitch', {},
              xmlLeaf('step', p.step),
              acc ? xmlLeaf('alter', acc === 'sharp' ? 1 : acc === 'flat' ? -1 : acc === 'double-sharp' ? 2 : -2) : '',
              xmlLeaf('octave', p.octave),
            ),
            xmlLeaf('duration', divs),
            xmlLeaf('type', type),
            acc ? xml('accidental', {}, acc) : '',
            n.dots ? xml('dot', {}) : '',
            n.tieStart ? xml('tie', { type: 'start' }) : '',
            // verse 1 is note.lyric, verses 2+ are note.lyrics[n]
            ...[[1, n.lyric], ...Object.entries(n.lyrics || {}).map(([k, t]) => [Number(k), t])]
              .filter(([, t]) => t)
              .sort((a, b) => a[0] - b[0])
              .map(([num, t]) => xml('lyric', { number: String(num) }, xmlLeaf('text', t))),
            notations,
          ))
        }
        cursorBeat += dur
      })
      // Anything still pending belongs at the very end of the measure
      flushPendingUpTo(capacity)

      // -- Barlines: double / final / repeat marks, plus 1st/2nd-time endings ----
      const barlineEntry = (score.barlines||[]).find(b => b.measureIndex === mi)
      const reps = score.repeats || []
      const vts  = score.voltas  || []
      const isStart = barlineEntry?.type === 'repeat-start' || reps.some(r => r.start === mi)
      const isEnd   = barlineEntry?.type === 'repeat-end' || barlineEntry?.type === 'repeat-both' || reps.some(r => r.end === mi)
      const vStart  = vts.filter(v => v.startMeasure === mi)
      const vEnd    = vts.filter(v => v.endMeasure === mi)
      const escX = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const vNum = (v) => (v.numbers || [1]).join(',')
      const vText = (v) => escX(v.label || `${(v.numbers || [1]).join(', ')}.`)
      let barlineElements = []
      if (isStart || vStart.length) {
        barlineElements.push(xml('barline', { location: 'left' },
          isStart ? xmlLeaf('bar-style', 'heavy-light') : '',
          ...vStart.map(v => xmlLeaf('ending', vText(v), { number: vNum(v), type: 'start' })),
          isStart ? xml('repeat', { direction: 'forward' }) : ''
        ))
      }
      if (isEnd || vEnd.length || (barlineEntry && barlineEntry.type !== 'repeat-start')) {
        const styleMap = { double: 'light-light', final: 'light-heavy' }
        const style = isEnd ? 'light-heavy' : (styleMap[barlineEntry?.type] || 'regular')
        barlineElements.push(xml('barline', { location: 'right' },
          xmlLeaf('bar-style', style),
          ...vEnd.map(v => xmlLeaf('ending', '', {
            number: vNum(v),
            type: vts.some(o => o.startMeasure === v.endMeasure + 1) ? 'stop' : 'discontinue',
          })),
          isEnd ? xml('repeat', { direction: 'backward' }) : ''
        ))
      }

      measures.push(xml('measure', { number: mi + 1 }, attrs, ...noteElements, ...barlineElements))
    }

    return xml('part', { id: `P${pi+1}` }, ...measures)
  })

  const doc = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN"
  "http://www.musicxml.org/dtds/partwise.dtd">
${xml('score-partwise', { version: '3.1' },
  xml('work', {}, xmlLeaf('work-title', score.title || 'Untitled')),
  xmlLeaf('movement-title', score.title || 'Untitled'),
  xml('identification', {},
    xml('encoding', {}, xmlLeaf('software', 'ScoreAI'))
  ),
  xml('part-list', {}, ...partListItems),
  ...partElements
)}`

  download(doc, `${score.title || 'score'}.xml`, 'application/vnd.recordare.musicxml+xml')
}

// ── MusicXML Import ────────────────────────────────────────────────────────────
const XML_TO_DUR = { whole:'w', half:'h', quarter:'q', eighth:'8', '16th':'16', '32nd':'32', '64th':'64' }
const XML_TO_ARTICULATION = {}
Object.entries(ARTICULATION_XML).forEach(([name, info]) => { XML_TO_ARTICULATION[info.tag] = name })

function importUid() {
  return (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`
}

function makeImportRests(beats) {
  const values = [
    { duration: 'w', dots: 0, beats: 4 },
    { duration: 'h', dots: 1, beats: 3 },
    { duration: 'h', dots: 0, beats: 2 },
    { duration: 'q', dots: 1, beats: 1.5 },
    { duration: 'q', dots: 0, beats: 1 },
    { duration: '8', dots: 1, beats: 0.75 },
    { duration: '8', dots: 0, beats: 0.5 },
    { duration: '16', dots: 1, beats: 0.375 },
    { duration: '16', dots: 0, beats: 0.25 },
    { duration: '32', dots: 0, beats: 0.125 },
    { duration: '64', dots: 0, beats: 0.0625 },
  ]
  const rests = []
  let remaining = beats

  while (remaining > 0.001) {
    const rest = values.find(value => value.beats <= remaining + 0.001)
    if (!rest) break
    rests.push({
      id: importUid(),
      isRest: true,
      pitch: null,
      duration: rest.duration,
      dots: rest.dots,
    })
    remaining -= rest.beats
  }

  return rests
}

function xmlNodeName(node) {
  return node?.localName || node?.tagName?.split(':').pop() || ''
}

function xmlElementChildren(node) {
  return Array.from(node?.childNodes || []).filter(child => child.nodeType === 1)
}

function xmlQueryAll(node, selector) {
  const chain = selector.trim().split(/\s*>\s*/)
  let matches = [node]

  chain.forEach((part, index) => {
    const attributeStart = part.indexOf('[')
    const tag = attributeStart === -1 ? part : part.slice(0, attributeStart)
    const attribute = attributeStart === -1 ? null : part.slice(attributeStart + 1, -1)
    const candidates = index === 0
      ? Array.from(node.getElementsByTagName('*'))
      : matches.flatMap(xmlElementChildren)

    matches = candidates.filter(element =>
      (tag === '*' || xmlNodeName(element) === tag)
      && (!attribute || element.hasAttribute(attribute)),
    )
  })

  return matches
}

function xmlQuery(node, selector) {
  return xmlQueryAll(node, selector)[0] || null
}

function parseMusicXMLDocument(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml')
  if (xmlQuery(doc, 'parsererror')) throw new Error('The file is not valid XML.')
  return doc
}

export async function importMusicXMLFile(file) {
  if (!/\.mxl$/i.test(file.name)) return importMusicXML(await file.text())

  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const containerBytes = archive['META-INF/container.xml']
  if (!containerBytes) {
    throw new Error('This compressed MusicXML file is missing META-INF/container.xml.')
  }

  const container = parseMusicXMLDocument(new TextDecoder().decode(containerBytes))
  const scorePath = xmlQueryAll(container, 'rootfile')
    .map(rootfile => rootfile.getAttribute('full-path'))
    .find(Boolean)
  const scoreBytes = scorePath && archive[scorePath]
  if (!scoreBytes) {
    throw new Error('No MusicXML score was found inside this compressed file.')
  }

  return importMusicXML(new TextDecoder().decode(scoreBytes))
}

// Parses a MusicXML string (score-partwise) into a score object matching this
// app's data model (see EMPTY_SCORE in scoreStore.js). Returns { score, warnings }.
// score is null if the file couldn't be parsed at all; warnings lists anything
// that was skipped or approximated (this app doesn't support every MusicXML
// feature — multi-voice staves and grace notes are the main gaps).
export function importMusicXML(xmlText) {
  let doc
  try {
    doc = parseMusicXMLDocument(xmlText)
  } catch (e) {
    return { score: null, warnings: ['Could not parse this file as MusicXML: ' + e.message] }
  }

  const root = doc.documentElement
  if (xmlNodeName(root) === 'score-timewise') {
    return { score: null, warnings: [
      'This file uses "timewise" MusicXML layout, which isn\'t supported. ' +
      'Please re-export it as "partwise" (the default in most notation software).'
    ] }
  }
  if (xmlNodeName(root) !== 'score-partwise') {
    return { score: null, warnings: ['This doesn\'t look like a MusicXML file (expected <score-partwise>).'] }
  }

  const title = xmlQuery(root, 'work > work-title')?.textContent?.trim()
    || xmlQuery(root, 'movement-title')?.textContent?.trim()
    || 'Imported Score'
  const composerEl = xmlQueryAll(root, 'identification > creator')
    .find(c => c.getAttribute('type') === 'composer')
  const composer = composerEl?.textContent?.trim() || ''

  let tempo = 120
  const soundTempo = xmlQuery(root, 'sound[tempo]')
  if (soundTempo) {
    const t = Math.round(parseFloat(soundTempo.getAttribute('tempo')))
    if (t > 0) tempo = t
  } else {
    const perMin = xmlQuery(root, 'metronome > per-minute')
    if (perMin) {
      const t = Math.round(parseFloat(perMin.textContent))
      if (t > 0) tempo = t
    }
  }

  const partNameById = {}
  const partInstrById = {}
  xmlQueryAll(root, 'part-list > score-part').forEach(sp => {
    partNameById[sp.getAttribute('id')] = xmlQuery(sp, 'part-name')?.textContent?.trim() || sp.getAttribute('id')
    partInstrById[sp.getAttribute('id')] = {
      name: xmlQuery(sp, 'score-instrument > instrument-name')?.textContent?.trim() || '',
      program: parseInt(xmlQuery(sp, 'midi-instrument > midi-program')?.textContent || '', 10),
    }
  })

  const partEls = xmlQueryAll(root, 'part')
  if (!partEls.length) return { score: null, warnings: ['No parts found in this file.'] }

  const dynamics = [], hairpins = [], rehearsalMarks = [], staffTexts = [], barlines = [], voltas = [], openVoltas = []
  const octaveLines = [], openOctave = new Map() // "partId:number" -> the octave line still open
  let splitVoiceCount = 0, sawGraceNotes = false, sawUnsupportedDur = false

  const parts = partEls.flatMap((partEl, pi) => {
    const xmlPartId = partEl.getAttribute('id')
    const name = partNameById[xmlPartId] || `Part ${pi + 1}`
    const voiceInfoByKey = new Map()
    xmlQueryAll(partEl, 'note').forEach(note => {
      const staff = xmlQuery(note, 'staff')?.textContent?.trim() || '1'
      const voice = xmlQuery(note, 'voice')?.textContent?.trim() || '1'
      const key = `${staff}\u0000${voice}`
      if (!voiceInfoByKey.has(key)) voiceInfoByKey.set(key, { staff, voice })
    })
    if (!voiceInfoByKey.size) voiceInfoByKey.set('1\u00001', { staff: '1', voice: '1' })

    const voiceKeys = Array.from(voiceInfoByKey.keys())
    const internalPartIds = new Map(voiceKeys.map(key => [key, `part-${importUid()}`]))
    const primaryPartId = internalPartIds.get(voiceKeys[0])
    const measuresByVoice = new Map(voiceKeys.map(key => [key, []]))
    if (voiceKeys.length > 1) splitVoiceCount += voiceKeys.length - 1

    let divisions = 4
    const clefsByStaff = new Map([['1', 'treble']])
    let currentTs = { beats: 4, beatType: 4 }
    let currentKs = 0

    xmlQueryAll(partEl, 'measure').forEach((measureEl, mi) => {
      const attrsEl = xmlQuery(measureEl, 'attributes')
      if (attrsEl) {
        const divEl = xmlQuery(attrsEl, 'divisions')
        if (divEl) divisions = parseFloat(divEl.textContent) || divisions
        const fifths = xmlQuery(attrsEl, 'key > fifths')
        if (fifths) currentKs = parseInt(fifths.textContent, 10) || 0
        const beats = xmlQuery(attrsEl, 'time > beats')
        const beatType = xmlQuery(attrsEl, 'time > beat-type')
        if (beats && beatType) {
          currentTs = { beats: parseInt(beats.textContent, 10) || 4, beatType: parseInt(beatType.textContent, 10) || 4 }
        }
        xmlQueryAll(attrsEl, 'clef').forEach(clefEl => {
          const sign = xmlQuery(clefEl, 'sign')?.textContent
          if (!sign) return
          const staff = clefEl.getAttribute('number') || '1'
          const octChange = parseInt(xmlQuery(clefEl, 'clef-octave-change')?.textContent || '0', 10)
          const line = parseInt(xmlQuery(clefEl, 'line')?.textContent || '3', 10)
          const clef = sign === 'F' ? 'bass' : sign === 'C' ? (line === 4 ? 'tenor' : 'alto') : (octChange === -1 ? 'treble8' : 'treble')
          clefsByStaff.set(staff, clef)
        })
      }

      const capacity = measureCapacity(currentTs)
      const notesByVoice = new Map(voiceKeys.map(key => [key, []]))
      const lastNoteIdByVoice = new Map()
      let cursorBeat = 0

      xmlElementChildren(measureEl).forEach(child => {
        const tag = xmlNodeName(child)
        if (tag === 'direction') {
          // Only the side (above/below) is imported - NOT default-y, which MuseScore writes for every
          // direction; FaithScore places markings itself (src/layout/placement.js).
          const side = child.getAttribute('placement')
          const placementProp = side === 'above' || side === 'below' ? { placement: side } : {}
          const dyn = xmlQuery(child, 'direction-type > dynamics')
          if (dyn) {
            const dynEl = xmlElementChildren(dyn)[0]
            const value = xmlNodeName(dynEl) === 'other-dynamics' ? dynEl.textContent : xmlNodeName(dynEl)
            if (value) dynamics.push({ id: importUid(), partId: primaryPartId, measureIndex: mi, beat: cursorBeat, value, ...placementProp })
          }
          const words = xmlQuery(child, 'direction-type > words')
          if (words && words.textContent.trim()) {
            staffTexts.push({ id: importUid(), partId: primaryPartId, measureIndex: mi, beat: cursorBeat, text: words.textContent.trim(), ...placementProp })
          }
          const rehearsal = xmlQuery(child, 'direction-type > rehearsal')
          if (rehearsal && pi === 0) {
            rehearsalMarks.push({ id: importUid(), measureIndex: mi, text: rehearsal.textContent.trim() })
          }
          const wedge = xmlQuery(child, 'direction-type > wedge')
          if (wedge) {
            const type = wedge.getAttribute('type')
            if (type === 'crescendo' || type === 'diminuendo') {
              hairpins.push({
                id: importUid(), partId: primaryPartId, startMeasure: mi, startBeat: cursorBeat,
                endMeasure: mi, endBeat: capacity, type: type === 'crescendo' ? 'cresc' : 'decresc', ...placementProp,
              })
            } else if (type === 'stop') {
              const last = hairpins.filter(h => h.partId === primaryPartId).pop()
              if (last) { last.endMeasure = mi; last.endBeat = cursorBeat }
            }
          }
          // <octave-shift type="down|up|stop" size="8|15">: down = 8va/15ma, up = 8vb/15mb
          const octShift = xmlQuery(child, 'direction-type > octave-shift')
          if (octShift) {
            const type = octShift.getAttribute('type')
            const size = octShift.getAttribute('size') === '15' ? '15' : '8'
            const key = `${primaryPartId}:${octShift.getAttribute('number') || '1'}`
            if (type === 'down' || type === 'up') {
              const line = {
                id: importUid(), partId: primaryPartId, startMeasure: mi, endMeasure: mi,
                type: type === 'down' ? (size === '15' ? '15ma' : '8va') : (size === '15' ? '15mb' : '8vb'),
                ...placementProp,
              }
              octaveLines.push(line)
              openOctave.set(key, line)
            } else if (type === 'stop') {
              const open = openOctave.get(key)
              if (open) {
                // a stop written at the very start of a later bar closes the bar before it
                open.endMeasure = cursorBeat <= 1e-6 && mi > open.startMeasure ? mi - 1 : mi
                openOctave.delete(key)
              }
            }
          }
        } else if (tag === 'barline') {
          const style = xmlQuery(child, 'bar-style')?.textContent
          const repeat = xmlQuery(child, 'repeat')
          let type = null
          if (repeat?.getAttribute('direction') === 'forward') type = 'repeat-start'
          else if (repeat?.getAttribute('direction') === 'backward') type = 'repeat-end'
          else if (style === 'light-light') type = 'double'
          else if (style === 'light-heavy') type = 'final'
          if (type) barlines.push({ id: importUid(), measureIndex: mi, type })
          // 1st / 2nd-time endings: <ending number="1,2" type="start|stop|discontinue">
          xmlQueryAll(child, 'ending').forEach(en => {
            const et = en.getAttribute('type')
            const nums = (en.getAttribute('number') || '1').split(',').flatMap(tok => {
              const m = tok.trim().match(/^(\d+)\s*-\s*(\d+)$/)
              if (m) return Array.from({ length: Math.max(0, +m[2] - +m[1] + 1) }, (_, k) => +m[1] + k)
              return /^\d+$/.test(tok.trim()) ? [+tok.trim()] : []
            })
            if (et === 'start') {
              const label = (en.textContent || '').trim()
              const v = { id: importUid(), startMeasure: mi, endMeasure: mi, numbers: nums.length ? nums : [1], label: label || null }
              voltas.push(v); openVoltas.push(v)
            } else if (et === 'stop' || et === 'discontinue') {
              const v = openVoltas.shift()
              if (v) v.endMeasure = mi
            }
          })
        } else if (tag === 'backup' || tag === 'forward') {
          const duration = parseFloat(xmlQuery(child, 'duration')?.textContent)
          if (Number.isFinite(duration) && divisions > 0) {
            const direction = tag === 'backup' ? -1 : 1
            cursorBeat = Math.max(0, cursorBeat + direction * duration / divisions)
          }
        } else if (tag === 'note') {
          const staff = xmlQuery(child, 'staff')?.textContent?.trim() || '1'
          const voice = xmlQuery(child, 'voice')?.textContent || '1'
          const voiceKey = `${staff}\u0000${voice}`
          const voiceNotes = notesByVoice.get(voiceKey)
          if (!voiceNotes) return
          if (xmlQuery(child, 'grace')) { sawGraceNotes = true; return }

          const noteStartBeat = cursorBeat
          const isChord = !!xmlQuery(child, 'chord')
          const isRest = !!xmlQuery(child, 'rest')
          const typeEl = xmlQuery(child, 'type')
          const duration = typeEl ? (XML_TO_DUR[typeEl.textContent] || 'q') : 'q'
          if (typeEl && !XML_TO_DUR[typeEl.textContent]) sawUnsupportedDur = true
          const dots = xmlQueryAll(child, 'dot').length

          const timeMod = xmlQuery(child, 'time-modification')
          let tuplet = null
          if (timeMod) {
            const actual = parseInt(xmlQuery(timeMod, 'actual-notes')?.textContent, 10)
            const normal = parseInt(xmlQuery(timeMod, 'normal-notes')?.textContent, 10)
            if (actual && normal) tuplet = { num: actual, den: normal }
          }

          const noteObj = { id: importUid(), isRest, pitch: null, duration, dots: dots || 0 }
          if (tuplet) noteObj.tuplet = tuplet

          if (!isRest) {
            const step = xmlQuery(child, 'pitch > step')?.textContent || 'C'
            const octave = parseInt(xmlQuery(child, 'pitch > octave')?.textContent, 10)
            const alter = parseInt(xmlQuery(child, 'pitch > alter')?.textContent || '0', 10)
            const accidental = alter === 1 ? '#' : alter === -1 ? 'b' : alter === 2 ? '##' : alter === -2 ? 'bb' : ''
            noteObj.pitch = { step, octave: isNaN(octave) ? 4 : octave, accidental }

            if (xmlQueryAll(child, 'tie').some(t => t.getAttribute('type') === 'start')) {
              noteObj.tieStart = true
            }
            xmlQueryAll(child, 'lyric').forEach(ly => {
              const t = xmlQuery(ly, 'text')?.textContent
              if (!t) return
              const num = parseInt(ly.getAttribute('number') || '1', 10)
              if (!num || num === 1) noteObj.lyric = t
              else (noteObj.lyrics ||= {})[num] = t
            })

            const arts = []
            xmlQueryAll(child, 'notations > articulations > *').forEach(a => { if (XML_TO_ARTICULATION[xmlNodeName(a)]) arts.push(XML_TO_ARTICULATION[xmlNodeName(a)]) })
            xmlQueryAll(child, 'notations > fermata').forEach(() => arts.push('fermata'))
            xmlQueryAll(child, 'notations > ornaments > *').forEach(o => { if (XML_TO_ARTICULATION[xmlNodeName(o)]) arts.push(XML_TO_ARTICULATION[xmlNodeName(o)]) })
            xmlQueryAll(child, 'notations > technical > *').forEach(t => { if (XML_TO_ARTICULATION[xmlNodeName(t)]) arts.push(XML_TO_ARTICULATION[xmlNodeName(t)]) })
            if (arts.length) noteObj.articulations = arts
          }

          const beatLen = noteDuration(noteObj)
          const lastNoteId = lastNoteIdByVoice.get(voiceKey)
          if (isChord && lastNoteId) {
            noteObj.chordWith = lastNoteId
          } else {
            lastNoteIdByVoice.set(voiceKey, noteObj.id)
            const xmlDuration = parseFloat(xmlQuery(child, 'duration')?.textContent)
            cursorBeat += Number.isFinite(xmlDuration) && divisions > 0
              ? xmlDuration / divisions
              : beatLen
          }
          voiceNotes.push({ beat: noteStartBeat, note: noteObj })
        }
      })

      voiceKeys.forEach(key => {
        const voiceNotes = notesByVoice.get(key).sort((a, b) => a.beat - b.beat)
        const notes = []
        let voiceCursor = 0

        voiceNotes.forEach(({ beat, note }) => {
          if (note.chordWith) {
            notes.push(note)
            return
          }
          if (beat > voiceCursor + 0.001) notes.push(...makeImportRests(beat - voiceCursor))
          notes.push(note)
          voiceCursor = Math.max(voiceCursor, beat + noteDuration(note))
        })

        measuresByVoice.get(key).push({
          id: importUid(),
          timeSignature: { ...currentTs },
          keySignature: currentKs,
          notes: normalizeMeasure(notes, capacity),
        })
      })
    })

    const declared = partInstrById[xmlPartId] || {}
    return voiceKeys.map(key => {
      const { staff, voice } = voiceInfoByKey.get(key)
      const partName = voiceKeys.length > 1 ? `${name} (Staff ${staff}, Voice ${voice})` : name
      let instrument = guessInstrumentId(partName, partEls.length)
      if (instrument === 'piano' && declared.name) instrument = guessInstrumentId(declared.name, partEls.length)
      if (instrument === 'piano' && declared.program > 0) {
        const byProgram = INSTRUMENTS.find((x) => !x.unpitched && x.program === declared.program - 1)
        if (byProgram) instrument = byProgram.id
      }
      return {
        id: internalPartIds.get(key),
        name: partName,
        instrument,
        clef: clefsByStaff.get(staff) || clefsByStaff.get('1') || 'treble',
        measures: measuresByVoice.get(key),
      }
    })
  })

  // Defensive: pad all parts to the same measure count
  const maxMeasures = Math.max(...parts.map(p => p.measures.length), 0)
  const paddedParts = parts.map(p => {
    if (p.measures.length >= maxMeasures) return p
    const last = p.measures[p.measures.length - 1]
    const ts = last?.timeSignature || { beats: 4, beatType: 4 }
    const extra = Array.from({ length: maxMeasures - p.measures.length }, () => ({
      id: importUid(), timeSignature: ts, keySignature: last?.keySignature || 0,
      notes: normalizeMeasure([], measureCapacity(ts)),
    }))
    return { ...p, measures: [...p.measures, ...extra] }
  })

  const warnings = []
  if (splitVoiceCount > 0) {
    warnings.push(`This file contains multiple voices or staves within a part. All were imported as separate staves (${splitVoiceCount} additional staff${splitVoiceCount === 1 ? '' : 's'}).`)
  }
  if (sawGraceNotes) warnings.push("Grace notes were found and skipped — they aren't supported yet.")
  if (sawUnsupportedDur) warnings.push('Some notes had an unusual duration type and were approximated as quarter notes.')

  const score = {
    id: importUid(),
    title, composer, tempo,
    parts: paddedParts,
    dynamics, hairpins, rehearsalMarks, staffTexts, barlines, voltas, octaveLines,
  }

  return { score, warnings }
}

// ── MIDI Export ────────────────────────────────────────────────────────────────
// Builds a minimal Type-0 MIDI file from scratch (no external library needed)
export function exportMIDI(score) {
  const tempo      = score.tempo || 120
  const uspb       = Math.round(60_000_000 / tempo)  // microseconds per beat
  const TPQ        = 480  // ticks per quarter note

  function varLen(n) {
    // Variable-length MIDI encoding
    const bytes = []
    bytes.push(n & 0x7F)
    n >>= 7
    while (n > 0) { bytes.unshift((n & 0x7F) | 0x80); n >>= 7 }
    return bytes
  }

  const NOTE_ON  = 0x90
  const NOTE_OFF = 0x80

  // Build events for all parts merged into one track (Type-0)
  const events = []

  // Tempo event at tick 0
  events.push({ tick: 0, data: [0xFF, 0x51, 0x03, (uspb>>16)&0xFF, (uspb>>8)&0xFF, uspb&0xFF] })

  const parts = score.parts
  const numM  = Math.max(...parts.map(p => p.measures.length), 0)

  // Play order: Segno / D.S. jumps, then repeats and 1st/2nd endings unrolled.
  const playOrder = expandRepeats(
    buildPlaySegments(markersFromStaffTexts(score.staffTexts, (partId, mi, beat) => {
      const part = parts.find(p => p.id === partId) || parts[0]
      let cursor = 0
      for (const n of (part?.measures[mi]?.notes || []).filter(n => !n.chordWith)) {
        const d = noteDuration(n)
        if (Math.abs(cursor - beat) < 1e-6) return cursor + d
        cursor += d
      }
      return null
    }), numM),
    effectiveRepeats(score),
    score.voltas,
  )

  let globalTick = 0
  for (const entry of playOrder) {
    const mi = entry.m
    const capacity = measureCapacity(parts[0]?.measures[mi]?.timeSignature)
    // slice of the bar to play (Segno/Coda note ... D.S./D.C./Fine/To Coda note)
    const fromBeat = entry.from || 0
    const beats = Math.min(capacity, entry.lastEnd) - fromBeat

    for (const part of parts) {
      const m = part.measures[mi]
      if (!m) continue

      const ch = parts.indexOf(part)  // channel per part
      let beatCursor = 0

      for (const note of m.notes.filter(n => !n.chordWith)) {
        const durBeats = noteDuration(note)
        const durTicks = Math.round(durBeats * TPQ)
        if (beatCursor < fromBeat - 1e-6 || beatCursor > entry.lastStart + 1e-6) { beatCursor += durBeats; continue }

        if (!note.isRest && note.pitch) {
          const midi = pitchToMidi(note.pitch)
          const tick = globalTick + Math.round((beatCursor - fromBeat) * TPQ)
          events.push({ tick, data: [NOTE_ON | ch, midi, 80] })
          events.push({ tick: tick + durTicks - 10, data: [NOTE_OFF | ch, midi, 0] })
        }
        beatCursor += durBeats
      }
    }

    globalTick += Math.round(beats * TPQ)
  }

  // End of track
  events.push({ tick: globalTick, data: [0xFF, 0x2F, 0x00] })
  events.sort((a, b) => a.tick - b.tick)

  // Convert to delta-time events
  let prevTick = 0
  const trackBytes = []
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick)
    prevTick = ev.tick
    trackBytes.push(...varLen(delta), ...ev.data)
  }

  // Build MIDI file bytes
  const header = [
    0x4D,0x54,0x68,0x64,  // MThd
    0,0,0,6,              // length = 6
    0,0,                  // format = 0 (single track)
    0,1,                  // num tracks = 1
    (TPQ>>8)&0xFF, TPQ&0xFF  // ticks per quarter
  ]

  const trackLen = trackBytes.length
  const track = [
    0x4D,0x54,0x72,0x6B,  // MTrk
    (trackLen>>24)&0xFF, (trackLen>>16)&0xFF, (trackLen>>8)&0xFF, trackLen&0xFF,
    ...trackBytes
  ]

  const bytes = new Uint8Array([...header, ...track])
  downloadBytes(bytes, `${score.title || 'score'}.mid`, 'audio/midi')
}

function pitchToMidi(pitch) {
  const base = { C:0,D:2,E:4,F:5,G:7,A:9,B:11 }
  let semi = base[pitch.step] + (pitch.octave + 1) * 12
  if (pitch.accidental === '#') semi++
  if (pitch.accidental === 'b') semi--
  if (pitch.accidental === '##') semi+=2
  if (pitch.accidental === 'bb') semi-=2
  return Math.max(0, Math.min(127, semi))
}

// ── Print / PDF ────────────────────────────────────────────────────────────────
// printScore — prints in THIS window rather than a new popup.
//
// Why not a popup: VexFlow loads the Bravura music font via the FontFace API
// straight into document.fonts — it is never registered as a CSS @font-face
// rule in document.styleSheets, so there was never any font CSS to copy into
// a new window. Printing in the current window sidesteps that: the font is
// already loaded and already rendering correctly right here.
//
// Why explicit slicing: the whole score is ONE tall, continuous <svg>. Left
// to the browser's native print pagination, that single element is treated
// as an atomic, non-fragmentable block — if it doesn't fit in the space left
// on a page, browsers just push it whole to the next page (or, worse, clip
// it at an arbitrary pixel with no regard for where systems fall), which is
// exactly what produced the blank first page / skipped systems / cropped
// clef bug. Instead we compute each system's Y-position ourselves (using the
// small system-start measure-number label ScoreRenderer already draws at a
// known x-position), group systems into page-sized chunks ourselves, and
// render each chunk as its OWN cropped <svg> (via viewBox) in its own
// print-page block with an explicit page-break-after. Each page is then a
// small, simple, already-correctly-sized element — nothing for the browser's
// pagination to get wrong.
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// A4 default page geometry (mm) — actual values used at print time come from
// score.pageSettings (see Page Settings in the Format menu); these are just
// the fallback for scores that predate that setting.
const DEFAULT_PAGE_W_MM   = 210
const DEFAULT_PAGE_H_MM   = 297
const DEFAULT_MARGIN_TOP  = 8
const DEFAULT_MARGIN_BOT  = 8
const DEFAULT_MARGIN_SIDE = 14
const HEADER_H_MM_EST = 9 // rough estimate of .fs-print-header's rendered height (title + composer only) — this was the pre-existing estimate, already proven safe in real-world use before Arranger/Copyright/CCLI existed, so left as-is.
const ARRANGER_LINE_MM_EST = 7 // extra .fs-print-header height reserved when an arranger line is present. Deliberately generous (roughly 2x a single 9pt line's real height): .fs-print-row has break-inside:avoid, which — confirmed via a weasyprint pagination test — has zero tolerance for underestimating available space: if page 1's music doesn't fit the remaining area by even a few mm, the WHOLE thing gets pushed to page 2 rather than just the overflow, leaving page 1 blank under the header. A few extra mm of harmless whitespace under the header is a far better failure mode than that.

// The composer/arranger block is a single extra print line when arranger is
// set — bump the header estimate accordingly so page-1 pagination (and the
// PDF image's start-y) don't crowd or overlap it. Kept as a function rather
// than baking arranger-awareness into the constant so scores without an
// arranger (the common case) keep the tighter, already-tuned estimate.
function headerHeightMmFor(arranger) {
  return HEADER_H_MM_EST + (arranger ? ARRANGER_LINE_MM_EST : 0)
}

// ScoreRenderer draws each system's starting measure number as text at a
// fixed x=24, y = systemTopY - 10 (see ScoreRenderer's `ctx.fillText(String(startCol+1), 24, sysY-10)`).
// We use those labels purely as position markers — they're on-page anyway.
//
// topMargin: when the sol-fa-above-staff overlay is on, each system's own
// sol-fa row is drawn ABOVE that system's nominal top (sysY) — the measure-
// number label position used here as the "top" marker does NOT account for
// that row. Without correcting for it, a page crop that starts exactly at
// sysY clips the row's top off, and because the row overhangs into what the
// PREVIOUS page's slice treats as its own bottom boundary, the same content
// can bleed onto both pages at once. topMargin shifts every detected top
// upward by that overhang so the crop actually starts above the row.
function findSystemTops(svg, topMargin = 0) {
  const markers = Array.from(svg.querySelectorAll('text'))
    .filter(t => !t.closest('[data-markings-export]')) // marking text is not a bar number
    .map(t => ({
      y: parseFloat(t.getAttribute('y')),
      x: parseFloat(t.getAttribute('x')),
      text: (t.textContent || '').trim(),
    }))
    .filter(m => /^\d+$/.test(m.text) && !isNaN(m.y) && !isNaN(m.x) && Math.abs(m.x - 24) < 2)
    .sort((a, b) => a.y - b.y)
  if (markers.length < 2) return null
  return markers.map(m => Math.max(0, m.y + 10 - topMargin)) // undo the "-10" offset used when drawing, then reserve room for the sol-fa row above it
}

// How far above a system's nominal top (sysY) the sol-fa row can actually
// reach, in the SVG's own coordinate units. Mirrors the extra headroom
// ScoreRenderer itself reserves for the overlay (STAVE_TOP grows by 2
// staff-spaces specifically for this — see its own PART_HEIGHT/STAVE_TOP
// comments), plus a little slack for font ascent and the octave-number
// marks, which reach a bit further up than the main glyph body.
function solfaTopMarginFor(score) {
  const staffSize = useScoreStore.getState().staffSize || 10
  // Markings above the staff (text, dynamics, octave lines, the sol-fa row) reach up to ~3.5 sp
  // above a system's nominal top; the renderer leaves SYSTEM_GAP = 5 sp between systems, so a
  // crop that starts 3.5 sp early never touches the previous system.
  return staffSize * 3.5
}

// Groups system top-positions into page-sized chunks (in the SVG's own
// coordinate units), returning [{ y, height }, ...] slices.
function paginateSystems(sysTops, totalH, usableFirstUnits, usableRestUnits) {
  const n = sysTops.length
  const bottoms = sysTops.slice(1).concat([totalH]) // bottoms[i] = bottom Y of system i
  const slices = []
  let pageStart = 0
  let usable = usableFirstUnits
  for (let i = 0; i < n; i++) {
    const heightIfIncluded = bottoms[i] - sysTops[pageStart]
    if (heightIfIncluded > usable && i > pageStart) {
      // System i doesn't fit on the current page — close the page at the
      // previous system's bottom and start a fresh page at system i.
      slices.push({ y: sysTops[pageStart], height: bottoms[i - 1] - sysTops[pageStart] })
      pageStart = i
      usable = usableRestUnits
    }
  }
  slices.push({ y: sysTops[pageStart], height: bottoms[n - 1] - sysTops[pageStart] })
  return slices
}

// Builds one cropped <svg> clone showing only [y, y+height) of the original.
// The score page holds TWO svgs: VexFlow's (notes, staves, lyrics) and the placement layer
// (dynamics, hairpins, octave lines, staff text — see components/MarkingsLayer). Print and PDF
// need ONE svg per page, so the layer's artwork is copied into a clone of the VexFlow svg (both
// share one coordinate system). Hit areas, selection boxes and the diagnostic overlay are left out.
function scorePageSvgs(pageEl) {
  const layer = pageEl.querySelector('svg[data-markings-layer]')
  const out = []
  pageEl.querySelectorAll('svg').forEach(svg => {
    if (svg.hasAttribute('data-markings-layer')) return
    if (!layer) { out.push(svg); return }
    const merged = svg.cloneNode(true)
    const NS = 'http://www.w3.org/2000/svg'
    const g = document.createElementNS(NS, 'g')
    g.setAttribute('data-markings-export', '')
    layer.childNodes.forEach(node => g.appendChild(node.cloneNode(true)))
    g.querySelectorAll('[data-export-skip]').forEach(el => el.remove())
    merged.appendChild(g)
    out.push(merged)
  })
  return out
}

function cropSvg(svg, totalW, y, height) {
  const clone = svg.cloneNode(true)
  clone.removeAttribute('width')
  clone.removeAttribute('height')
  clone.setAttribute('viewBox', `0 ${y} ${totalW} ${height}`)
  clone.style.width  = '100%'
  clone.style.height = 'auto'
  clone.style.display = 'block'
  return clone
}

export function printScore(score) {
  const title     = score?.title     || 'Untitled Score'
  const composer  = score?.composer  || ''
  const arranger  = score?.arranger  || ''
  const copyright = score?.copyright || ''
  const ccli      = score?.ccli      || ''
  const headerMm  = headerHeightMmFor(arranger)

  const ps = score?.pageSettings || {}
  const sizeMm = PAGE_SIZES_MM[ps.size] || PAGE_SIZES_MM.A4
  const PAGE_W_MM   = sizeMm.w
  const PAGE_H_MM   = sizeMm.h
  const MARGIN_TOP  = ps.marginTop    ?? DEFAULT_MARGIN_TOP
  const MARGIN_BOT  = ps.marginBottom ?? DEFAULT_MARGIN_BOT
  const MARGIN_SIDE = ps.marginSide   ?? DEFAULT_MARGIN_SIDE
  const USABLE_W_MM = PAGE_W_MM - MARGIN_SIDE * 2
  const USABLE_H_MM = PAGE_H_MM - MARGIN_TOP - MARGIN_BOT

  const pages = document.querySelectorAll('.score-page')
  if (!pages.length) { dialog.alert('Add some notes first, then print.', { tone: 'warn', title: 'Nothing to print yet' }); return }

  const svgElements = []
  pages.forEach(page => {
    scorePageSvgs(page).forEach(svg => svgElements.push(svg))
  })
  if (!svgElements.length) { dialog.alert('The score hasn\'t finished drawing yet. Wait a moment and try again.', { tone: 'warn', title: 'Nothing to print yet' }); return }

  // Clean up any leftovers from a previous print (e.g. if afterprint never fired)
  document.getElementById('faithscore-print-root')?.remove()
  document.getElementById('faithscore-print-style')?.remove()

  // ── Build the print-only DOM ────────────────────────────────────────────
  const root = document.createElement('div')
  root.id = 'faithscore-print-root'

  const pageEl = document.createElement('div')
  pageEl.className = 'fs-print-page'

  const header = document.createElement('div')
  header.className = 'fs-print-header'
  header.innerHTML = `<h1>${escapeHtml(title)}</h1>` +
    (composer ? `<p>${escapeHtml(composer)}</p>` : '') +
    (arranger ? `<p class="fs-print-arranger">${escapeHtml(arranger)}</p>` : '')
  pageEl.appendChild(header)

  const rows = []
  svgElements.forEach(svg => {
    const vb = svg.viewBox && svg.viewBox.baseVal
    const totalW = (vb && vb.width)  || svg.width.baseVal.value  || svg.getBoundingClientRect().width
    const totalH = (vb && vb.height) || svg.height.baseVal.value || svg.getBoundingClientRect().height

    const scaleUnitsPerMm  = totalW / USABLE_W_MM
    const usableFirstUnits = (USABLE_H_MM - headerMm) * scaleUnitsPerMm
    const usableRestUnits  = USABLE_H_MM * scaleUnitsPerMm

    const sysTops = findSystemTops(svg, solfaTopMarginFor(score))
    const slices = sysTops
      ? paginateSystems(sysTops, totalH, Math.max(usableFirstUnits, 1), Math.max(usableRestUnits, 1))
      : [{ y: 0, height: totalH }] // couldn't detect systems — fall back to one uncut block

    slices.forEach(slice => {
      const clone = cropSvg(svg, totalW, slice.y, slice.height)
      const row = document.createElement('div')
      row.className = 'fs-print-row'
      row.appendChild(clone)
      rows.push(row)
    })
  })

  rows.forEach((row, i) => {
    pageEl.appendChild(row)
    if (i < rows.length - 1) {
      row.style.breakAfter = 'page'
      row.style.pageBreakAfter = 'always'
    }
    row.style.breakInside = 'avoid'
    row.style.pageBreakInside = 'avoid'
  })

  // Footer — copyright/CCLI only, deliberately WITHOUT a per-page number.
  // An earlier version of this tried to pin a numbered "Page N of M" to the
  // exact bottom of each individual page using a fixed-height wrapper per
  // page (matched to an estimated/measured header height) plus
  // break-inside:avoid. That combination has zero tolerance: if the real
  // rendered height is even slightly off from the estimate — different
  // font metrics, sub-pixel rounding, anything not caught by testing this
  // outside a real Chrome print — break-inside:avoid doesn't split or
  // overflow the mismatched box, it moves the ENTIRE thing to the next
  // page. That's exactly what caused a real regression (blank page 1,
  // music pushed to page 2) once this ran in an actual browser.
  // A single `position: fixed` element sidesteps all of that: Chrome
  // repeats it at the same spot on every physical printed page automatically,
  // with no height math and no fragile fit requirement — genuinely the
  // standard technique for a repeating print footer. The one thing it can't
  // do is show different text per page (there's no "which page am I on"
  // signal available to pure position:fixed content), so the page number
  // that used to live here is gone from THIS export path. It's still shown
  // reliably in the one-click Publish PDF export, which builds pages in JS
  // and always knows the real page count.
  if (copyright || ccli) {
    const footer = document.createElement('div')
    footer.className = 'fs-print-footer'
    const footerLeft = [copyright && escapeHtml(copyright), ccli ? `CCLI Song # ${escapeHtml(ccli)}` : null]
      .filter(Boolean).join('&nbsp;&nbsp;&bull;&nbsp;&nbsp;')
    footer.innerHTML = `<span>${footerLeft}</span>`
    pageEl.appendChild(footer)
  }

  root.appendChild(pageEl)
  document.body.appendChild(root)

  // ── Print-only styling: hidden on screen, shown (and everything else
  //    hidden) during printing ──────────────────────────────────────────────
  const style = document.createElement('style')
  style.id = 'faithscore-print-style'
  style.textContent = `
    #faithscore-print-root { display: none; }
    .fs-print-header {
      text-align: center; margin-bottom: 2mm; padding-bottom: 1mm;
      border-bottom: 0.5pt solid #ccc; font-family: Edwin, 'Gentium Plus', 'Times New Roman', serif;
    }
    .fs-print-header h1 { font-size: 15pt; font-weight: bold; margin: 0; }
    .fs-print-header p  { font-size: 9pt; color: #555; text-align: right; margin: 1mm 0 0; }
    .fs-print-header p.fs-print-arranger { font-style: italic; }
    .fs-print-row { width: 100%; }
    .fs-print-row svg { width: 100% !important; height: auto !important; display: block; }
    .fs-print-footer {
      position: fixed; left: ${MARGIN_SIDE}mm; right: ${MARGIN_SIDE}mm; bottom: ${Math.max(2, MARGIN_BOT - 4)}mm;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-family: Arial, Helvetica, sans-serif; font-size: 7.5pt; color: #777;
    }
    @media print {
      body > *:not(#faithscore-print-root) { display: none !important; }
      #faithscore-print-root { display: block !important; }
      @page { size: ${PAGE_W_MM}mm ${PAGE_H_MM}mm; margin: ${MARGIN_TOP}mm ${MARGIN_SIDE}mm ${MARGIN_BOT}mm ${MARGIN_SIDE}mm; }
    }
  `
  document.head.appendChild(style)

  // The browser's own print header/footer (date/time, page title, URL, page
  // numbers) is NOT something a web page can fully remove — it's controlled
  // by the browser's print dialog ("Headers and footers" toggle), and there
  // is no CSS/JS override for the date, URL, or page-number portions. The
  // page TITLE portion, though, comes from document.title — so we blank
  // that for the duration of the print job, which removes the "faithscore"
  // text specifically. For the timestamp/URL to disappear too, the user
  // still needs to switch off "Headers and footers" in their browser's
  // print dialog (usually under "More settings").
  const prevTitle = document.title
  document.title = ''

  const cleanup = () => {
    document.getElementById('faithscore-print-root')?.remove()
    document.getElementById('faithscore-print-style')?.remove()
    document.title = prevTitle
    window.removeEventListener('afterprint', cleanup)
  }
  window.addEventListener('afterprint', cleanup)

  // Give the browser a couple of frames to lay out the cloned SVGs before
  // opening the print dialog (avoids printing a stale/empty layout).
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.print()
    // Fallback in case `afterprint` doesn't fire (happens in some
    // print-to-PDF / headless flows) — clean up after a delay regardless.
    setTimeout(cleanup, 8000)
  }))
}

// ── Publish: PDF Blob (no print dialog) ─────────────────────────────────────
// Same system-detection/pagination math as printScore() above, but produces
// an in-memory PDF Blob instead of a browser print job. Reads the currently
// rendered `.score-page svg` elements from the live DOM, same as printScore.
export async function exportScorePdfBlob(score) {
  const title     = score?.title     || 'Untitled Score'
  const composer  = score?.composer  || ''
  const arranger  = score?.arranger  || ''
  const copyright = score?.copyright || ''
  const ccli      = score?.ccli      || ''
  const headerMm  = headerHeightMmFor(arranger)

  const ps = score?.pageSettings || {}
  const sizeMm = PAGE_SIZES_MM[ps.size] || PAGE_SIZES_MM.A4
  const PAGE_W_MM   = sizeMm.w
  const PAGE_H_MM   = sizeMm.h
  const MARGIN_TOP  = ps.marginTop    ?? DEFAULT_MARGIN_TOP
  const MARGIN_BOT  = ps.marginBottom ?? DEFAULT_MARGIN_BOT
  const MARGIN_SIDE = ps.marginSide   ?? DEFAULT_MARGIN_SIDE
  const USABLE_W_MM = PAGE_W_MM - MARGIN_SIDE * 2
  const USABLE_H_MM = PAGE_H_MM - MARGIN_TOP - MARGIN_BOT

  const pageEls = document.querySelectorAll('.score-page')
  if (!pageEls.length) throw new Error('Nothing to publish yet — add some notes first.')

  const svgElements = []
  pageEls.forEach(page => {
    scorePageSvgs(page).forEach(svg => svgElements.push(svg))
  })
  if (!svgElements.length) throw new Error('No score SVG found.')

  const pages = []
  svgElements.forEach(svg => {
    const vb = svg.viewBox && svg.viewBox.baseVal
    const totalW = (vb && vb.width)  || svg.width.baseVal.value  || svg.getBoundingClientRect().width
    const totalH = (vb && vb.height) || svg.height.baseVal.value || svg.getBoundingClientRect().height

    const scaleUnitsPerMm  = totalW / USABLE_W_MM
    const usableFirstUnits = (USABLE_H_MM - headerMm) * scaleUnitsPerMm
    const usableRestUnits  = USABLE_H_MM * scaleUnitsPerMm

    const sysTops = findSystemTops(svg, solfaTopMarginFor(score))
    const slices = sysTops
      ? paginateSystems(sysTops, totalH, Math.max(usableFirstUnits, 1), Math.max(usableRestUnits, 1))
      : [{ y: 0, height: totalH }]

    slices.forEach(slice => {
      pages.push({ svgElement: cropSvg(svg, totalW, slice.y, slice.height), totalW, sliceHeight: slice.height })
    })
  })

  const { buildPdfFromSvgPages } = await import('./pdfExport')
  return buildPdfFromSvgPages({
    pages,
    pageWmm: PAGE_W_MM, pageHmm: PAGE_H_MM, marginTop: MARGIN_TOP, marginSide: MARGIN_SIDE,
    title, subtitle: composer, arranger,
    copyright, ccli,
    headerHeightMm: headerMm,
  })
}

// ── Download helpers ──────────────────────────────────────────────────────────
function download(text, filename, mimeType) {
  const blob = new Blob([text], { type: mimeType })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}

function downloadBytes(bytes, filename, mimeType) {
  const blob = new Blob([bytes], { type: mimeType })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}