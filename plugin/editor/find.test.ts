import { assert, test } from 'orca/testing'
import { findAll, nearest, replaceHits } from './find'

const lines = ['Stop(); stop();', 'void Stop() {}', 'Stopwatch w;']

test('case-insensitive by default, case and whole word on request', () => {
  assert.equal(findAll(lines, 'stop').length, 4)
  assert.deepEqual(findAll(lines, 'Stop', { caseSensitive: true }).map((h) => `${h.line}:${h.col}`), ['1:0', '2:5', '3:0'])
  assert.deepEqual(findAll(lines, 'Stop', { caseSensitive: true, wholeWord: true }).map((h) => `${h.line}:${h.col}`), ['1:0', '2:5'])
  assert.deepEqual(findAll(['aaaa'], 'aa').map((h) => h.col), [0, 2])
  assert.deepEqual(findAll(lines, ''), [])
  assert.equal(findAll(lines, 'stop', { limit: 2 }).length, 2)
})

test('nearest wraps around in both directions', () => {
  const hits = findAll(lines, 'stop')
  assert.equal(nearest(hits, 2), 2)
  assert.equal(nearest(hits, 4), 0)
  assert.equal(nearest(hits, 2, true), 1)
  assert.equal(nearest(hits, 1, true), 3)
  assert.equal(nearest([], 1), -1)
})

test('brackets match across lines in both directions; strings were blanked', async () => {
  const { matchBracket } = await import('./find')
  const code = ['void F()', '{', '    if (a[1]) { }', '}']
  assert.deepEqual(matchBracket(code, 2, 0)?.b, { line: 4, col: 0, length: 1 })
  assert.deepEqual(matchBracket(code, 4, 1)?.b, { line: 2, col: 0, length: 1 })
  assert.deepEqual(matchBracket(code, 3, 7)?.b, { line: 3, col: 12, length: 1 })
  assert.deepEqual(matchBracket(code, 3, 11)?.b, { line: 3, col: 9, length: 1 })
  assert.equal(matchBracket(code, 1, 2), null)
  assert.equal(matchBracket(['{'], 1, 0), null)
})

test('indent levels; blank lines follow the smaller neighbour', async () => {
  const { indentLevels } = await import('./find')
  assert.deepEqual(indentLevels(['class A', '{', '    void F()', '    {', '        x();', '', '        y();', '    }', '', '}', '\tz;']), [0, 0, 1, 1, 2, 2, 2, 1, 0, 0, 1])
})

test('indent unit: 2 for two-space files, else 4', async () => {
  const { indentLevels, indentUnit } = await import('./find')
  const json = ['{', '  "a": [', '    1', '  ]', '}']
  assert.equal(indentUnit(json), 2)
  assert.deepEqual(indentLevels(json, 2), [0, 1, 2, 1, 0])
  assert.equal(indentUnit(['class A', '{', '    int x;', '}']), 4)
  assert.equal(indentUnit(['\tx']), 4)
})

test('replacing hits keeps the other text in place', () => {
  const lines = ['foo foo', 'bar', 'xfoo']
  const hits = findAll(lines, 'foo', { wholeWord: true })
  assert.deepEqual(replaceHits(lines, hits, 'baz'), ['baz baz', 'bar', 'xfoo'])
  assert.deepEqual(replaceHits(lines, [hits[1]], ''), ['foo ', 'bar', 'xfoo'])
})
