import { assert, test } from 'orca/testing'
import { caretAt, deleteBackward, deleteForward, home, indentOf, newline, replace, shiftLines, textOf, wordLeft, wordRight } from './textedit'

const p = (line: number, col: number) => ({ line, col })

test('replace inserts, joins and splits lines', () => {
  assert.deepEqual(replace(['abc'], p(1, 1), p(1, 1), 'X'), { lines: ['aXbc'], caret: p(1, 2) })
  assert.deepEqual(replace(['abc', 'def'], p(1, 2), p(2, 1), ''), { lines: ['abef'], caret: p(1, 2) })
  assert.deepEqual(replace(['abc'], p(1, 3), p(1, 1), '1\n2'), { lines: ['a1', '2'], caret: p(2, 1) })
  assert.equal(textOf(['abc', 'def', 'ghi'], { anchor: p(3, 1), head: p(1, 2) }), 'c\ndef\ng')
})

test('backspace and delete, by character, word and indent step', () => {
  assert.deepEqual(deleteBackward(['ab', 'cd'], caretAt(p(2, 0))), { lines: ['abcd'], caret: p(1, 2) })
  assert.deepEqual(deleteBackward(['        x'], caretAt(p(1, 8))).lines, ['    x'])
  assert.deepEqual(deleteBackward(['foo.barBaz'], caretAt(p(1, 10)), true).lines, ['foo.'])
  assert.deepEqual(deleteForward(['ab', 'cd'], caretAt(p(1, 2))).lines, ['abcd'])
  assert.deepEqual(deleteForward(['a  b'], caretAt(p(1, 1)), true).lines, ['a'])
})

test('enter keeps the indent and opens a block between braces', () => {
  assert.deepEqual(newline(['    x = 1;'], caretAt(p(1, 10))), { lines: ['    x = 1;', '    '], caret: p(2, 4) })
  assert.deepEqual(newline(['    {}'], caretAt(p(1, 5))), { lines: ['    {', '        ', '    }'], caret: p(2, 8) })
  assert.deepEqual(newline(['if (a) {'], caretAt(p(1, 8))).caret, p(2, 4))
})

test('words, home and shifting lines', () => {
  assert.deepEqual(wordLeft(['  foo.bar'], p(1, 9)), p(1, 6))
  assert.deepEqual(wordRight(['foo  bar'], p(1, 3)), p(1, 8))
  assert.deepEqual(home(['    x'], p(1, 5)), p(1, 4))
  assert.deepEqual(home(['    x'], p(1, 4)), p(1, 0))
  const r = shiftLines(['a', '', 'b'], { anchor: p(1, 1), head: p(3, 1) }, false)
  assert.deepEqual(r.lines, ['    a', '', '    b'])
  assert.deepEqual(r.sel, { anchor: p(1, 5), head: p(3, 5) })
  assert.deepEqual(shiftLines(['\tx', '  y'], { anchor: p(1, 0), head: p(2, 3) }, true).lines, ['x', 'y'])
  assert.equal(indentOf(['\ta', '\tb', '  c']), '\t')
  assert.equal(indentOf(['a', '    b']), '    ')
})

test('comment toggling, moving lines and marks that follow edits', async () => {
  const { toggleComment, moveLines, shiftMarks, lineCommentOf } = await import('./textedit')
  const on = toggleComment(['  a', '', '    b'], { anchor: p(1, 2), head: p(3, 5) }, '//')
  assert.deepEqual(on.lines, ['  // a', '', '  //   b'])
  assert.deepEqual(on.sel, { anchor: p(1, 5), head: p(3, 8) })
  assert.deepEqual(toggleComment(on.lines, on.sel, '//').lines, ['  a', '', '    b'])
  assert.deepEqual(toggleComment(['x', '// y'], { anchor: p(1, 0), head: p(2, 1) }, '//').lines, ['// x', '// // y'])
  assert.equal(lineCommentOf('csharp'), '//')
  assert.equal(lineCommentOf('markdown'), null)

  const down = moveLines(['a', 'b', 'c'], caretAt(p(1, 1)), true)!
  assert.deepEqual(down.lines, ['b', 'a', 'c'])
  assert.deepEqual(down.sel.head, p(2, 1))
  assert.equal(moveLines(['a'], caretAt(p(1, 0)), false), null)

  assert.deepEqual(shiftMarks([1, 3, 5], ['a', 'b', 'c', 'd', 'e'], ['a', 'X', 'Y', 'b', 'c', 'd', 'e']), [1, 5, 7])
  assert.deepEqual(shiftMarks([1, 3, 5], ['a', 'b', 'c', 'd', 'e'], ['a', 'd', 'e']), [1, 3])
})
