// MusicXML <octave-shift> and direction placement: import, export, round trip.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DOMParser } from '@xmldom/xmldom'
globalThis.DOMParser = DOMParser
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.crypto ??= (await import('node:crypto')).webcrypto
const { importMusicXML, exportMusicXML } = await import('../utils/exportScore.js')

// exportMusicXML() triggers a browser download; capture the text instead.
async function exportText(score) {
  let captured = null
  const RealBlob = globalThis.Blob
  globalThis.Blob = class { constructor(parts) { captured = parts.join('') } }
  globalThis.URL.createObjectURL = () => 'blob:x'
  globalThis.URL.revokeObjectURL = () => {}
  globalThis.document = { createElement: () => ({ click() {} }) }
  try { await exportMusicXML(score) } finally { globalThis.Blob = RealBlob; delete globalThis.document }
  return captured
}

const note = (step, oct) =>
  `<note><pitch><step>${step}</step><octave>${oct}</octave></pitch><duration>4</duration><type>whole</type></note>`
const bar = (n, inner, attrs = '') => `<measure number="${n}">${attrs}${inner}</measure>`
const ATTRS = `<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
// MuseScore writes default-y on every direction — it must be ignored.
const shift = (type, extra = '') =>
  `<direction placement="above"><direction-type><octave-shift type="${type}" ${extra} number="1"/></direction-type></direction>`

const xml = `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>S</part-name></score-part></part-list>
<part id="P1">
 ${bar(1, shift('down', 'size="8"') + note('C', 5), ATTRS)}
 ${bar(2, note('D', 5) + shift('stop', 'size="8"'))}
 ${bar(3, `<direction placement="below"><direction-type><dynamics default-y="-70"><mf/></dynamics></direction-type></direction>` + note('E', 4))}
 ${bar(4, shift('up', 'size="15"') + note('F', 3))}
 ${bar(5, note('G', 3) + shift('stop', 'size="15"'))}
</part></score-partwise>`

test('imports octave-shift as octaveLines (down=8va, up=15mb) and closes on stop', () => {
  const { score } = importMusicXML(xml)
  const pid = score.parts[0].id
  assert.equal(score.octaveLines.length, 2)
  const [a, b] = score.octaveLines
  assert.deepEqual([a.partId, a.type, a.startMeasure, a.endMeasure], [pid, '8va', 0, 1])
  assert.deepEqual([b.type, b.startMeasure, b.endMeasure], ['15mb', 3, 4])
  assert.equal(a.placement, 'above')
})

test('imports only the placement attribute of a direction (never default-y)', () => {
  const { score } = importMusicXML(xml)
  const d = score.dynamics[0]
  assert.equal(d.value, 'mf')
  assert.equal(d.placement, 'below')
  assert.equal('offset' in d, false)
  assert.equal(JSON.stringify(d).includes('-70'), false)
})

test('a stop written at the start of the next bar closes the previous bar', () => {
  const x = `<score-partwise><part-list><score-part id="P1"><part-name>S</part-name></score-part></part-list><part id="P1">
   ${bar(1, shift('down') + note('C', 5), ATTRS)} ${bar(2, shift('stop') + note('D', 5))}</part></score-partwise>`
  const { score } = importMusicXML(x)
  assert.deepEqual([score.octaveLines[0].type, score.octaveLines[0].endMeasure], ['8va', 0])
})

test('export writes octave-shift start/stop and round-trips', async () => {
  const { score } = importMusicXML(xml)
  const out = await exportText(score)
  assert.match(out, /<octave-shift type="down" size="8"/)
  assert.match(out, /<octave-shift type="up" size="15"/)
  assert.equal((out.match(/<octave-shift type="stop"/g) || []).length, 2)
  const again = importMusicXML(out).score
  assert.deepEqual(
    again.octaveLines.map((o) => [o.type, o.startMeasure, o.endMeasure]),
    score.octaveLines.map((o) => [o.type, o.startMeasure, o.endMeasure]),
  )
  assert.equal(again.dynamics[0].placement, 'below')
})