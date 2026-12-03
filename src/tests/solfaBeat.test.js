import test from 'node:test'
import assert from 'node:assert/strict'
import { beatSuffixes, tileSlots } from '../utils/solfaBeat.js'

const ev = (...d) => d.map((duration) => ({ duration }))
const marks = (...d) => beatSuffixes(ev(...d)).join('|')

test('whole beat has no separator', () => assert.equal(marks(4), ''))
test('d,d.d,d  — four quarters', () => assert.equal(marks(1, 1, 1, 1), ',|.|,|'))
test('d,d.d    — quarter, quarter, half', () => assert.equal(marks(1, 1, 2), ',|.|'))
test('d.d,d    — half, quarter, quarter', () => assert.equal(marks(2, 1, 1), '.|,|'))
test('d.d      — two halves', () => assert.equal(marks(2, 2), '.|'))
test('d.,d     — three-quarter then quarter', () => assert.equal(marks(3, 1), '.,|'))
test('d,d.,d   — quarter, half, quarter: the 3/4 mark sits after a slot that began in the first half', () =>
  assert.equal(marks(1, 2, 1), ',|.,|'))
test('an empty first half still shows its dot (". d")', () => assert.equal(marks(2, 2), '.|'))
test('trailing empty slot: "d."', () => assert.equal(marks(2, 2), '.|'))
test('quarter then rest of three: "d,"', () => assert.equal(marks(1, 3), ',|'))
test('triplet members are separated by commas', () => {
  const t = [1, 2, 3].map(() => ({ duration: 4 / 3, tuplet: true }))
  assert.deepEqual(beatSuffixes(t), [',', ',', ''])
})
test('tileSlots', () => {
  assert.deepEqual(tileSlots(4, 2), [2, 2])
  assert.deepEqual(tileSlots(4, 1), [1, 1, 1, 1])
  assert.deepEqual(tileSlots(4, 3), [3, 1])
  assert.deepEqual(tileSlots(3, 2), [2, 1])
  assert.deepEqual(tileSlots(2, 1), [1, 1])
  assert.deepEqual(tileSlots(4, 4), [4])
})