import { assert, test } from 'orca/testing'
import { dedent, pick, wholeLines } from './selection'

const lines = ['class A', '{', '    void Stop()', '    {', '    }', '}']

test('a part of one line', () => {
  assert.deepEqual(pick(lines, { line: 3, col: 9 }, { line: 3, col: 13 }), { startLine: 3, endLine: 3, code: 'Stop' })
})

test('across lines, either direction', () => {
  const forward = pick(lines, { line: 3, col: 4 }, { line: 5, col: 5 })
  assert.deepEqual(forward, { startLine: 3, endLine: 5, code: 'void Stop()\n    {\n    }' })
  assert.deepEqual(pick(lines, { line: 5, col: 5 }, { line: 3, col: 4 }), forward)
})

test('ending at the start of the next line leaves that line out', () => {
  assert.deepEqual(pick(lines, { line: 3, col: 0 }, { line: 4, col: 0 }), { startLine: 3, endLine: 3, code: '    void Stop()' })
})

test('blank selections and points outside the text give null', () => {
  assert.equal(pick(lines, { line: 3, col: 0 }, { line: 3, col: 4 }), null)
  assert.equal(pick(lines, { line: 1, col: 0 }, { line: 9, col: 1 }), null)
})

test('dedent drops the common indentation of the lines after the first', () => {
  assert.equal(dedent('void Stop()\n    {\n    }'), 'void Stop()\n{\n}')
  assert.equal(dedent('    a\n        b\n\n    c'), 'a\n    b\n\nc')
})

test('whole lines are clamped to the text', () => {
  assert.deepEqual(wholeLines(lines, 6, 5), { startLine: 5, endLine: 6, code: '    }\n}' })
  assert.equal(wholeLines(lines, 0, 99).endLine, 6)
})
