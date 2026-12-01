// Marking offset / placement actions in scoreStore (offset in staff spaces, undoable).
import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.crypto ??= (await import('node:crypto')).webcrypto
const { useScoreStore } = await import('../store/scoreStore.js')

const st = () => useScoreStore.getState()
function fresh() {
  const part = st().score.parts[0]
  st().addDynamic(part.id, 0, 0, 'mf')
  return st().score.dynamics.at(-1)
}

test('setMarkingOffset stores sp offset, undo/redo, null resets', () => {
  const d = fresh()
  st().setMarkingOffset('dynamic', d.id, { x: 1.5, y: -0.75 })
  assert.deepEqual(st().score.dynamics.find(m => m.id === d.id).offset, { x: 1.5, y: -0.75 })
  st().undo()
  assert.equal(st().score.dynamics.find(m => m.id === d.id).offset, undefined)
  st().redo()
  assert.deepEqual(st().score.dynamics.find(m => m.id === d.id).offset, { x: 1.5, y: -0.75 })
  st().setMarkingOffset('dynamic', d.id, null)
  assert.equal('offset' in st().score.dynamics.find(m => m.id === d.id), false)
})

test('setMarkingPlacement sets / clears the side; unknown ids and kinds are ignored', () => {
  const d = fresh()
  st().setMarkingPlacement('dynamic', d.id, 'below')
  assert.equal(st().score.dynamics.find(m => m.id === d.id).placement, 'below')
  st().setMarkingPlacement('dynamic', d.id, null)
  assert.equal('placement' in st().score.dynamics.find(m => m.id === d.id), false)
  const before = st()._undoStack.length
  st().setMarkingOffset('dynamic', 'nope', { x: 1, y: 1 })
  st().setMarkingOffset('bogus', d.id, { x: 1, y: 1 })
  assert.equal(st()._undoStack.length, before)
})

test('showPlacementDebug toggles', () => {
  assert.equal(st().showPlacementDebug, false)
  st().setShowPlacementDebug(true)
  assert.equal(st().showPlacementDebug, true)
  st().setShowPlacementDebug(false)
})