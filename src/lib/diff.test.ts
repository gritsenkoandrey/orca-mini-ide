import { assert, test } from 'orca/testing'
import { allAdded, parseUnifiedZero } from './diff'

test('hunks become added, modified and deleted marks', () => {
  const diff = [
    'diff --git a/A.cs b/A.cs',
    '--- a/A.cs',
    '+++ b/A.cs',
    '@@ -0,0 +1,2 @@',
    '+using X;',
    '+',
    '@@ -10 +12 @@ class A',
    '-a',
    '+b',
    '@@ -20,3 +21,0 @@',
    '@@ -30,2 +30,4 @@'
  ].join('\n')
  assert.deepEqual(parseUnifiedZero(diff), { added: [1, 2], modified: [12, 30, 31, 32, 33], deleted: [21] })
})

test('no diff, no marks; an untracked file is all new', () => {
  assert.deepEqual(parseUnifiedZero(''), { added: [], modified: [], deleted: [] })
  assert.deepEqual(allAdded(3).added, [1, 2, 3])
})

test('hunks carry the old and new text; hunkAt finds the change at a line', async () => {
  const { hunkAt, parseHunks } = await import('./diff')
  const diff = ['--- a/A.cs', '+++ b/A.cs', '@@ -3 +3 @@', '-old', '+new', '@@ -8,2 +7,0 @@', '-gone 1', '-gone 2', '@@ -0,0 +1 @@', '+top'].join('\n')
  const hunks = parseHunks(diff)
  assert.deepEqual(hunks[0], { oldStart: 3, newStart: 3, newCount: 1, oldLines: ['old'], newLines: ['new'] })
  assert.deepEqual(hunkAt(hunks, 7)?.oldLines, ['gone 1', 'gone 2'])
  assert.equal(hunkAt(hunks, 3)?.newLines[0], 'new')
  assert.equal(hunkAt(hunks, 5), null)
})

test('line diff gives git -U0 hunks: changes, additions, deletions at the top and in the middle', async () => {
  const { diffLines, marksOf } = await import('./diff')
  const show = (a: string[], b: string[]) =>
    diffLines(a, b)!.map((h) => `-${h.oldStart}:${h.oldLines.join('|')} +${h.newStart},${h.newCount}:${h.newLines.join('|')}`)
  assert.deepEqual(show(['a', 'b', 'c'], ['a', 'B', 'c']), ['-2:b +2,1:B'])
  assert.deepEqual(show(['a', 'c'], ['a', 'b', 'c']), ['-1: +2,1:b'])
  assert.deepEqual(show(['a', 'b', 'c'], ['a', 'c']), ['-2:b +1,0:'])
  assert.deepEqual(show(['x', 'a'], ['a']), ['-1:x +0,0:'])
  assert.deepEqual(show(['a', 'b', 'c', 'd'], ['a', 'X', 'c', 'd', 'e']), ['-2:b +2,1:X', '-4: +5,1:e'])
  assert.deepEqual(show(['same'], ['same']), [])
  assert.deepEqual(show([], ['n1', 'n2']), ['-0: +1,2:n1|n2'])
  const marks = marksOf(diffLines(['a', 'b', 'c', 'd'], ['a', 'X', 'c', 'e', 'd'])!)
  assert.deepEqual(marks, { added: [4], modified: [2], deleted: [] })
})

test('the line diff agrees with git on a shuffled file', async () => {
  const { diffLines } = await import('./diff')
  const a = Array.from({ length: 200 }, (_, i) => `line ${i}`)
  const b = a.filter((_, i) => i % 7 !== 3).map((l, i) => (i % 11 === 5 ? `${l} changed` : l))
  b.splice(50, 0, 'inserted 1', 'inserted 2')
  const hunks = diffLines(a, b)!
  // Applying the hunks to the old text gives the new one.
  const out: string[] = []
  let at = 0
  for (const h of hunks) {
    const oldFrom = h.oldLines.length ? h.oldStart - 1 : h.oldStart
    while (at < oldFrom) out.push(a[at++])
    out.push(...h.newLines)
    at += h.oldLines.length
  }
  while (at < a.length) out.push(a[at++])
  assert.deepEqual(out, b)
})
