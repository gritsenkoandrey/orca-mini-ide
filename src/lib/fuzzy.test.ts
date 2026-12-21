import { assert, test } from 'orca/testing'
import { fuzzyScore, rank } from './fuzzy'

test('camel humps, prefixes and subsequences match; others do not', () => {
  assert.ok(fuzzyScore('PlCo', 'PlayerController')! > 0)
  assert.ok(fuzzyScore('pc', 'PlayerController')! > 0)
  assert.ok(fuzzyScore('move', 'Mover.cs')! > 0)
  assert.equal(fuzzyScore('xyz', 'PlayerController'), null)
  assert.equal(fuzzyScore('', 'Anything'), 0)
})

test('exact beats prefix beats humps beats scattered letters', () => {
  const names = ['PlayerControllerEditor', 'Player', 'PlayerController', 'SpeedPlayerColor', 'PopularCoin']
  assert.deepEqual(rank('Player', names, (n) => n).map((r) => r.item).slice(0, 3), ['Player', 'PlayerController', 'PlayerControllerEditor'])
  assert.equal(rank('PlCo', names, (n) => n)[0].item, 'PlayerController')
  assert.deepEqual(rank('zz', names, (n) => n), [])
})

test('matched letters: contiguous first, else hump-first', async () => {
  const { matchedIndices } = await import('./fuzzy')
  assert.deepEqual(matchedIndices('contr', 'PlayerController'), [6, 7, 8, 9, 10]);
  assert.deepEqual(matchedIndices('ctrl', 'PlayerController'), [6, 9, 10, 12])
  assert.deepEqual(matchedIndices('PlCo', 'PlayerController'), [0, 1, 6, 7])
  assert.deepEqual(matchedIndices('xyz', 'Player'), [])
})
