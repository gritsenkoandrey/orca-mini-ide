import { test, assert } from 'orca/testing'
import { codeOnly, declarationBlock, foldRanges } from './csharp'
import { expandSelection } from '../../editor/smartselect'
import { textOf, type Sel } from '../../editor/textedit'
import { commonNamespace, nameProblem, scriptText } from './newscript'
import { fillPrompt, parseAiActions } from './aiactions'
import { Trail } from './trail'

const CODE = `using UnityEngine;

public class Hero : MonoBehaviour
{
    /// <summary>Moves.</summary>
    [ContextMenu("Go")]
    void Move(int step)
    {
        Log("hello big, world", transform.position.x + step, (1));
    }

    int Two(int k) =>
        k * 2;
}`.split('\n')

test('smart selection grows by meaning and ends with the whole file', () => {
  const grow = (line: number, word: string) => {
    let s: Sel | null = { anchor: { line, col: CODE[line - 1].indexOf(word) + 1 }, head: { line, col: CODE[line - 1].indexOf(word) + 1 } }
    const seen: string[] = []
    while ((s = expandSelection(CODE, codeOnly(CODE), foldRanges(CODE), s)) && seen.length < 30) seen.push(textOf(CODE, s))
    return seen
  }
  const position = grow(9, 'position')
  assert.deepEqual(position.slice(0, 6), ['position', 'transform.position.x', 'transform.position.x + step',
    '"hello big, world", transform.position.x + step, (1)', '("hello big, world", transform.position.x + step, (1))', 'Log("hello big, world", transform.position.x + step, (1))'])
  assert.equal(position[position.length - 1], CODE.join('\n'))
  assert.ok(position.some((t) => t.startsWith('void Move')) && position.some((t) => t.startsWith('/// <summary>')))
  assert.deepEqual(grow(9, 'big').slice(0, 3), ['big', 'hello big, world', '"hello big, world"'])
  for (let i = 1; i < position.length; i++) assert.ok(position[i].length > position[i - 1].length)
})

test('a declaration block has its docs, attributes and body', () => {
  assert.deepEqual(declarationBlock(CODE, 7), { start: 5, end: 10 })
  assert.deepEqual(declarationBlock(CODE, 12), { start: 12, end: 13 })
  assert.deepEqual(declarationBlock(['int a;', 'int b;'], 1), { start: 1, end: 1 })
})

test('new scripts follow their neighbours', () => {
  assert.equal(commonNamespace(['namespace A.B {', 'namespace A.B;', 'class X']), 'A.B')
  assert.equal(commonNamespace([]), null)
  assert.equal(nameProblem('My Script') !== null && nameProblem('class') !== null && nameProblem('1a') !== null, true)
  assert.equal(nameProblem('Hero'), null)
  assert.equal(scriptText('interface', 'IUnit', 'Game', '\r\n'), 'namespace Game\r\n{\r\n    public interface IUnit\r\n    {\r\n    }\r\n}\r\n')
  assert.match(scriptText('behaviour', 'Hero', null), /^using UnityEngine;\n\npublic class Hero : MonoBehaviour\n/)
})

test('AI actions are lines of Title = request', () => {
  assert.deepEqual(parseAiActions('A = b = c\n\n# no\nJust this\n= x\nEmpty ='), [{ title: 'A', prompt: 'b = c' }, { title: 'Just this', prompt: 'Just this' }, { title: 'x', prompt: 'x' }])
  assert.equal(fillPrompt('{name} in {file}:{lines} {other}', { name: 'Run$&', file: 'A.cs', lines: '1–2' }), 'Run$& in A.cs:1–2 {other}')
})

test('back and forward cross files and forget what was ahead after a new jump', () => {
  const t = new Trail()
  const a = { path: 'A.cs', line: 10 }, b = { path: 'B.cs', line: 5 }, c = { path: 'B.cs', line: 90 }
  t.visit(a); t.visit(b); t.visit(c)
  assert.deepEqual(t.go(-1, c), b)
  t.visit(b)
  assert.deepEqual(t.go(-1, b), a)
  assert.equal(t.go(-1, a), null)
  assert.deepEqual(t.go(1, a), b)
  assert.deepEqual(t.go(-1, { path: 'B.cs', line: 300 }), b)
  assert.deepEqual(t.go(1, b), { path: 'B.cs', line: 300 })
  t.go(-1, { path: 'B.cs', line: 300 })
  t.visit({ path: 'D.cs', line: 1 })
  assert.equal(t.go(1, { path: 'D.cs', line: 1 }), null)
  assert.deepEqual(t.recent[0], { path: 'D.cs', line: 1 })
})
