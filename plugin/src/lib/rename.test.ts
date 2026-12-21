import { assert, test } from 'orca/testing'
import { fileOfType, renameHits, validName } from './rename'

test('rename touches code only, by whole word', () => {
  const lines = ['class Player : MonoBehaviour // Player', '{', '  Player other; string s = "Player"; PlayerView v;', '}']
  assert.deepEqual(
    renameHits(lines, 'Player').map((h) => [h.line, h.col]),
    [
      [1, 6],
      [3, 2]
    ]
  )
  assert.equal(validName('Hero'), true)
  assert.equal(validName('class'), false)
  assert.equal(validName('1x'), false)
  assert.equal(fileOfType(['Assets/A/Player.cs', 'Assets/PlayerView.cs'], 'Player'), 'Assets/A/Player.cs')
  assert.equal(fileOfType(['Assets/A.cs'], 'Player'), null)
})
