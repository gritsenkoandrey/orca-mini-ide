import { assert, test } from 'orca/testing'
import { ancestorKeys, buildIndex, countDirs, dirKey, fileKey, filePathOf, flatten, toItems } from './tree'

const FILES = ['Assets/Scripts/UI/Menu.cs', 'Assets/Scripts/Player.cs', 'Assets/Scripts/ai.cs', 'Readme.cs', 'Assets/a10.cs', 'Assets/a2.cs']

test('collapsed folders carry no children, only hasChildren', () => {
  const items = toItems(buildIndex(FILES), new Set())
  assert.deepEqual(
    items.map((i) => [i.key, i.hasChildren ?? false, i.children?.length ?? 0]),
    [
      ['d:Assets', true, 0],
      ['f:Readme.cs', false, 0]
    ]
  )
})

test('expanded folders list folders first, then files, by natural name order', () => {
  const items = toItems(buildIndex(FILES), new Set([dirKey('Assets'), dirKey('Assets/Scripts')]))
  const assets = items[0]
  assert.deepEqual(
    assets.children?.map((i) => i.label),
    ['Scripts', 'a2.cs', 'a10.cs']
  )
  const scripts = assets.children?.[0]
  assert.deepEqual(
    scripts?.children?.map((i) => i.label),
    ['UI', 'ai.cs', 'Player.cs']
  )
  assert.equal(scripts?.children?.[0].hasChildren, true)
})

test('two files with one name in different folders get different keys', () => {
  const items = toItems(buildIndex(['A/Player.cs', 'B/Player.cs']), new Set([dirKey('A'), dirKey('B')]))
  const keys = items.flatMap((d) => d.children?.map((c) => c.key) ?? [])
  assert.deepEqual(keys, [fileKey('A/Player.cs'), fileKey('B/Player.cs')])
})

test('keys, ancestors and counts', () => {
  assert.equal(filePathOf(fileKey('Assets/Скрипты/Меню игры.cs')), 'Assets/Скрипты/Меню игры.cs')
  assert.equal(filePathOf(dirKey('Assets')), null)
  assert.deepEqual(ancestorKeys('Assets/Scripts/UI/Menu.cs'), ['d:Assets', 'd:Assets/Scripts', 'd:Assets/Scripts/UI'])
  assert.deepEqual(ancestorKeys('Readme.cs'), [])
  assert.equal(countDirs(buildIndex(FILES)), 3)
})

test('a chain of single folders shares a row; counts cover the folders below', () => {
  const index = buildIndex(['src/lib/a.ts', 'src/lib/deep/b.ts', 'editor/c.ts'])
  const items = toItems(index, new Set([dirKey('src/lib')]), undefined, undefined, true)
  assert.deepEqual(items.map((i) => [i.key, i.label, i.description]), [['d:editor', 'editor', '1'], ['d:src/lib', 'src/lib', '2']])
  assert.deepEqual(items[1].children?.map((i) => i.key), ['d:src/lib/deep', 'f:src/lib/a.ts'])
  assert.equal(toItems(index, new Set())[0].description, undefined)
})

test('flatten lists the shown rows top to bottom with their depth', () => {
  const rows = flatten(toItems(buildIndex(FILES), new Set([dirKey('Assets')])))
  assert.deepEqual(
    rows.map((r) => [r.item.label, r.depth, r.open]),
    [
      ['Assets', 0, true],
      ['Scripts', 1, false],
      ['a2.cs', 1, undefined],
      ['a10.cs', 1, undefined],
      ['Readme.cs', 0, undefined]
    ]
  )
})
