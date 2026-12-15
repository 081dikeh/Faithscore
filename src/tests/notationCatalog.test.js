// src/tests/notationCatalog.test.js
// The notation vocabulary: integrity, search, and coverage of the reference document's own term lists.
import test from 'node:test'
import assert from 'node:assert/strict'
import { CATALOG, CATALOG_GROUPS, entriesOf, searchCatalog } from '../notation/catalog.js'
import { DYNAMIC_VELOCITY, dynamicVelocity } from '../notation/dynamics.js'
import { ARTICULATION_GLYPH, MORE_GLYPHS } from '../notation/glyphs.js'
import { dynamicGlyphs } from '../layout/placement.js'

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const has = (group, text) => entriesOf(group).some((e) => fold(e.text) === fold(text))

test('every entry is well formed and ids are unique', () => {
  const ids = new Set()
  for (const e of CATALOG) {
    assert.ok(e.id && e.text && e.meaning, `incomplete entry ${JSON.stringify(e)}`)
    assert.ok(['dynamic', 'tempo', 'text'].includes(e.kind), e.id)
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`); ids.add(e.id)
  }
  for (const [id] of CATALOG_GROUPS) assert.ok(entriesOf(id).length > 0, `empty group ${id}`)
})

test('reference §6 — every dynamic in the reference is present, and draws as music-font letters', () => {
  const ref = 'pppppp ppppp pppp ppp pp p mp mf f ff fff ffff fffff ffffff fp ffp sf sfz sff sffz sfp sfpp sffp sfffz fz rf rfz rffz fzp n'.split(' ')
  for (const d of ref) {
    assert.ok(has('dynamics', d), `missing dynamic ${d}`)
    assert.ok(dynamicGlyphs(d), `${d} would not draw as dynamic glyphs`)
    assert.ok(dynamicVelocity(d) !== undefined, `no playback level for ${d}`)
  }
  assert.ok(entriesOf('dynamics').every((e) => e.kind === 'dynamic'))
})

test('sustained dynamic levels get steadily louder', () => {
  const order = 'n pppppp ppppp pppp ppp pp p mp mf f ff fff'.split(' ')
  for (let i = 1; i < order.length; i++) assert.ok(DYNAMIC_VELOCITY[order[i]] > DYNAMIC_VELOCITY[order[i - 1]], order[i])
  assert.ok(Object.values(DYNAMIC_VELOCITY).every((v) => v >= 0 && v <= 1))
})

test('reference §6 — dynamic words (subito, sempre, morendo …) are present', () => {
  for (const w of ['cresc.', 'dim.', 'poco a poco cresc.', 'molto dim.', 'messa di voce', 'dal niente', 'al niente', 'sempre piano', 'sempre forte',
    'poco forte', 'più forte', 'più piano', 'meno forte', 'meno piano', 'morendo', 'smorzando', 'perdendosi', 'calando', 'sotto voce', 'mezza voce', 'senza crescendo', 'subito p', 'subito ff'])
    assert.ok(has('dyn-text', w), `missing ${w}`)
})

test('reference §7 — every tempo term, speed change and relative-tempo word is present', () => {
  const terms = 'Larghissimo Grave Lentissimo Largo Lento Adagissimo Larghetto Adagio Adagietto Andante Andantino Allegretto Moderato Allegro Vivace Vivacissimo Allegrissimo Presto Prestissimo Animato'.split(' ')
  for (const t of [...terms, 'Andante moderato', 'Marcia moderato', 'Allegro moderato', 'Allegro vivace']) assert.ok(has('tempo', t), `missing ${t}`)
  for (const t of ['accelerando', 'accel.', 'stringendo', 'string.', 'affrettando', 'incalzando', 'precipitando', 'animando', 'ritardando', 'rit.', 'ritard.', 'rallentando', 'rall.',
    'allargando', 'slentando', 'lentando', 'trattenuto', 'calando', 'morendo', 'smorzando', 'riten.', 'poco rit.', 'molto rall.', 'a tempo', 'Tempo primo', 'Tempo I', 'Tempo II',
    "l'istesso tempo", 'lo stesso tempo', 'più mosso', 'meno mosso', 'più lento', 'meno lento', 'più allegro', 'meno allegro', 'doppio movimento', 'doppio tempo', 'mezzo tempo',
    'tempo giusto', 'tempo ordinario', 'tempo rubato', 'rubato', 'ad libitum', 'a piacere', 'a capriccio', 'senza tempo', 'senza rigore', 'in tempo', 'sempre in tempo',
    'non rallentando', 'non accelerando', 'stretto', 'sostenuto', 'swing', 'shuffle', 'straight'])
    assert.ok(entriesOf('tempo').some((e) => fold(e.text) === fold(t)), `missing tempo word ${t}`)
  assert.ok(entriesOf('tempo').every((e) => e.kind === 'tempo'))
})

test('reference §21 — the Italian, German and French expression terms are present', () => {
  for (const t of ['dolce', 'cantabile', 'espressivo', 'con brio', 'con fuoco', 'giocoso', 'maestoso', 'scherzando', 'tranquillo', 'vivace']) assert.ok(has('expr-it', t), t)
  for (const t of ['langsam', 'sehr langsam', 'mit Gefühl', 'nicht eilen', 'nicht schleppen']) assert.ok(has('expr-de', t), t)
  for (const t of ['lent', 'très lent', 'avec expression', 'en pressant', 'sans rigueur']) assert.ok(has('expr-fr', t), t)
  assert.ok(entriesOf('expr-it').length >= 90)
})

test('instrument techniques from §16–§20 and §22 are present', () => {
  const want = { strings: ['arco', 'pizz.', 'sul ponticello', 'col legno', 'flautando', 'con sordino', 'divisi', 'scordatura'],
    guitar: ['P.M.', 'let ring', 'rasgueado', 'bend full'], winds: ['flutter tongue', 'multiphonics', 'Harmon mute', 'circular breathing', 'half-valve'],
    perc: ['rimshot', 'cross-stick', 'flam', 'buzz roll', 'choke', 'motor on'], handbells: ['martellato', 'echo'], harp: ['gliss.', 'près de la table'],
    voice: ['vocalise', 'bocca chiusa', 'Sprechgesang'], organ: ['Manual I', 'swell pedal'], piano: ['Ped.', 'una corda', 'tre corde'], jazz: ['walking bass', 'trading fours', 'stop time'] }
  for (const [g, ts] of Object.entries(want)) for (const t of ts) assert.ok(has(g, t), `${g}: missing ${t}`)
})

test('navigation words: Segno, Coda and every D.C. / D.S. / D.S.S. form', () => {
  for (const t of ['Segno', 'Double Segno', 'Coda', 'To Coda', 'Fine', 'D.C.', 'D.C. al Fine', 'D.C. al Coda', 'D.S.', 'D.S. al Fine', 'D.S. al Coda', 'D.S.S.', 'D.S.S. al Coda', 'Vamp', 'Attacca', 'G.P.', 'Luftpause'])
    assert.ok(has('nav', t), t)
})

test('search finds terms by their meaning, ignores accents, and requires every word', () => {
  assert.ok(searchCatalog('sweet').some((e) => e.text === 'dolce'))
  assert.ok(searchCatalog('GEFUHL').some((e) => e.text === 'mit Gefühl'))
  assert.ok(searchCatalog('piu forte').some((e) => e.text === 'più forte'))
  assert.deepEqual(searchCatalog('xyzzy'), [])
  assert.deepEqual(searchCatalog('   '), [])
  const both = searchCatalog('mute harmon')
  assert.ok(both.length && both.every((e) => /harmon/i.test(e.text + e.meaning)))
  assert.ok(searchCatalog('p', 5).length <= 5)
})

test('glyph tables: every symbol is one private-use SMuFL character, no duplicates', () => {
  const all = [...Object.values(ARTICULATION_GLYPH), ...Object.values(MORE_GLYPHS)]
  for (const g of all) { assert.equal([...g].length, 1); assert.ok(g.codePointAt(0) >= 0xE000 && g.codePointAt(0) <= 0xF8FF) }
  assert.equal(new Set(all).size, all.length)
  for (const id of ['staccato', 'tenuto', 'marcato', 'accent', 'trill', 'fermata', 'mordent', 'turn', 'staccatissimo', 'portato', 'harmonic', 'snap-pizz']) assert.ok(ARTICULATION_GLYPH[id], id)
})