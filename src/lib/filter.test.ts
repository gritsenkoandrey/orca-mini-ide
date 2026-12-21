import { assert, test } from 'orca/testing'
import { filterByName } from './filter'

const FILES = [
  'Assets/Scripts/Character/Player.cs',
  'Assets/Scripts/UI/Player.cs',
  'Assets/Scripts/UI/Menu.cs',
  'Assets/PlayerStuff/Other.cs',
  'Assets/Скрипты/Меню игры.cs'
]

test('a plain query matches file names, case-insensitively', () => {
  assert.deepEqual(filterByName(FILES, 'player'), ['Assets/Scripts/Character/Player.cs', 'Assets/Scripts/UI/Player.cs'])
  assert.deepEqual(filterByName(FILES, 'МЕНЮ'), ['Assets/Скрипты/Меню игры.cs'])
  assert.deepEqual(filterByName(FILES, 'меню и'), ['Assets/Скрипты/Меню игры.cs'])
})

test('a query with a slash matches the relative path, either slash', () => {
  assert.deepEqual(filterByName(FILES, 'UI/Me'), ['Assets/Scripts/UI/Menu.cs'])
  assert.deepEqual(filterByName(FILES, 'ui\\player'), ['Assets/Scripts/UI/Player.cs'])
  assert.deepEqual(filterByName(FILES, 'PlayerStuff/'), ['Assets/PlayerStuff/Other.cs'])
})

test('an empty or blank query keeps everything; no match gives nothing', () => {
  assert.equal(filterByName(FILES, '').length, FILES.length)
  assert.equal(filterByName(FILES, '   ').length, FILES.length)
  assert.deepEqual(filterByName(FILES, 'zzz'), [])
})
