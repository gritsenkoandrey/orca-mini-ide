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

/** Types keys into a text where `|` is the caret; returns it the same way. */
async function keys(text: string, typed: string): Promise<string> {
  const { typeChar, inEmptyPair } = await import('./textedit')
  const { codeOnly } = await import('../src/lib/csharp')
  const at = text.slice(0, text.indexOf('|')).split('\n')
  let lines = text.replace('|', '').split('\n')
  let sel = caretAt(p(at.length, at[at.length - 1].length))
  for (const ch of typed) {
    const code = codeOnly(lines)
    if (ch === '\n') {
      const r = newline(lines, sel, '    ', code)
      lines = r.lines
      sel = caretAt(r.caret)
    } else if (ch === '\b') {
      const r = inEmptyPair(lines, sel, code) ? replace(lines, p(sel.head.line, sel.head.col - 1), p(sel.head.line, sel.head.col + 1), '') : deleteBackward(lines, sel)
      lines = r.lines
      sel = caretAt(r.caret)
    } else ({ lines, sel } = typeChar(lines, sel, ch, { code }))
  }
  lines[sel.head.line - 1] = `${lines[sel.head.line - 1].slice(0, sel.head.col)}|${lines[sel.head.line - 1].slice(sel.head.col)}`
  return lines.join('\n')
}

test('brackets and quotes come in pairs, and closing ones are stepped over', async () => {
  assert.equal(await keys('|', 'Foo(a[0])'), 'Foo(a[0])|')
  assert.equal(await keys('|', 'Foo("x", \'c\');'), 'Foo("x", \'c\');|')
  assert.equal(await keys('|', '('), '(|)')
  assert.equal(await keys('|', 'F("a (b") + "c"'), 'F("a (b") + "c"|')
  assert.equal(await keys('|', '"a\\"b"'), '"a\\"b"|')
  assert.equal(await keys('|', '""'), '""|')
  assert.equal(await keys('F(|', ')'), 'F()|')
  assert.equal(await keys('F(G(|)', ')'), 'F(G()|)')
  assert.equal(await keys('|foo', '('), '(|foo')
  assert.equal(await keys('// |', "don't (x \"q"), "// don't (x \"q|")
  assert.equal(await keys('|', '// ("'), '// ("|')
  assert.equal(await keys('F(|)', '\b'), 'F|')
  assert.equal(await keys('F("|")', '\b'), 'F(|)')
  assert.equal(await keys('F(x|)', '\b'), 'F(|)')
})

test('a selection is wrapped, or replaced inside a template', async () => {
  const { typeChar } = await import('./textedit')
  const sel = { anchor: p(1, 2), head: p(1, 3) }
  assert.deepEqual(typeChar(['a b'], sel, '(', { code: ['a b'] }), { lines: ['a (b)'], sel: { anchor: p(1, 3), head: p(1, 4) } })
  assert.deepEqual(typeChar(['a b'], sel, '"', { code: ['a b'], wrap: false }), { lines: ['a ""'], sel: caretAt(p(1, 3)) })
  assert.deepEqual(typeChar(['a b'], sel, 'x', { code: ['a b'] }).lines, ['a x'])
  assert.deepEqual(typeChar(['a '], caretAt(p(1, 2)), '(', { code: null }).lines, ['a ('])
})

test('a statement without braces is indented one step, then back', async () => {
  assert.equal(await keys('    |', 'if (a)\nb();\nc'), '    if (a)\n        b();\n    c|')
  assert.equal(await keys('|', 'for (;;)\nif (a)\nb();\nc'), 'for (;;)\n    if (a)\n        b();\nc|')
  assert.equal(await keys('|', 'if (a)\n{\nb();'), 'if (a)\n{\n    b();|\n}')
  assert.equal(await keys('|', 'if (a) {\nb();'), 'if (a) {\n    b();|\n}')
  assert.equal(await keys('|', 'else\nb();\n'), 'else\n    b();\n|')
  assert.equal(await keys('|', 'if (a) b();\nc'), 'if (a) b();\nc|')
  assert.equal(await keys('|', 'Foo(a)\nc'), 'Foo(a)\nc|')
  assert.equal(await keys('if (a)|\n{\n}', '\n'), 'if (a)\n    |\n{\n}')
})
