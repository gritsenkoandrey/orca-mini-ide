import { assert, test } from 'orca/testing'
import { outline } from './csharp'
import { authorship, countMentions, memberEnds, mentions, parseBlame } from './vision'

const lines = ['class A', '{', '    int f;', '    void One()', '    {', '    }', '    void Two() { }', '}', 'class B { }']

test('a member covers its lines up to the next sibling; a type its whole body', () => {
  const symbols = outline(lines)
  const ends = memberEnds(symbols, lines.length)
  const byName = Object.fromEntries(symbols.map((s, i) => [s.name, [s.line, ends[i]]]))
  assert.deepEqual(byName.A, [1, 8])
  assert.deepEqual(byName.One, [4, 6])
  assert.deepEqual(byName.Two, [7, 8])
  assert.deepEqual(byName.B, [9, 9])
})

const sha = (c: string) => c.repeat(40)
const porcelain = [
  `${sha('a')} 1 1 2`, 'author Ann', 'author-time 100', 'summary x', 'filename A.cs', '\tclass A',
  `${sha('a')} 2 2`, 'author Ann', 'author-time 100', 'filename A.cs', '\t{',
  `${sha('b')} 3 3 1`, 'author Bob', 'author-time 200', 'filename A.cs', '\t    int f;',
  `${sha('0')} 4 4 1`, 'author Not Committed Yet', 'author-time 300', 'filename A.cs', '\t    void One()'
].join('\n')

test('blame lines map to authors; uncommitted lines are marked', () => {
  const blame = parseBlame(porcelain)
  assert.deepEqual(blame.authors, ['Ann', 'Bob', 'Not Committed Yet'])
  assert.deepEqual(blame.lineAuthor, [0, 0, 1, -1])
  assert.deepEqual(blame.uncommitted, [false, false, false, true])
  assert.deepEqual(authorship(blame, 1, 3), { author: 'Bob', others: 1, uncommitted: false })
  assert.deepEqual(authorship(blame, 1, 2), { author: 'Ann', others: 0, uncommitted: false })
  assert.deepEqual(authorship(blame, 4, 4), { author: null, others: 0, uncommitted: true })
})

test('mentions are whole words; Russian plurals', () => {
  const counts = new Map<string, number>()
  countMentions('Stop(); Stopwatch s; _Stop; x.Stop(); Start', ['Stop', 'Start', 'a.b'], counts)
  assert.equal(counts.get('Stop'), 2)
  assert.equal(counts.get('Start'), 1)
  assert.deepEqual([0, 1, 2, 5, 11, 21, 22, 112].map(mentions), [
    'no usages', '1 usage', '2 usages', '5 usages', '11 usages', '21 usages', '22 usages', '112 usages'
  ])
})
