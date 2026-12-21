import { assert, test } from 'orca/testing'
import { codeOnly } from '../src/lib/csharp'
import { bracketLevels, colorsIn, hexOf } from './decor'

test('brackets by depth; a closing bracket takes its pair color; strings do not count', () => {
  const code = codeOnly(['void F(int[] a) {', '  if (a[0] == ")") { }', '}'])
  const levels = bracketLevels(code)
  const at = (l: number) => levels[l].map((h) => `${h.line}:${h.col}`)
  assert.deepEqual(at(0), ['1:6', '1:14', '1:16', '3:0'])
  assert.deepEqual(at(1), ['1:10', '1:11', '2:5', '2:17', '2:19', '2:21'])
  assert.deepEqual(at(2), ['2:7', '2:9'])
  // A stray closer has no color, and the pairs after it still match.
  const stray = bracketLevels([') ( )'])
  assert.deepEqual(stray[0].map((h) => h.col), [2, 4])
})

test('C# colors: constructors, Color32, named colors, hex in strings only', () => {
  const line = 'var a = new Color(1f, 0.5f, 0); var b = new Color32(0, 128, 255, 128); var c = Color.red; Parse("#FF8800");'
  const found = colorsIn(line, codeOnly([line])[0], true)
  assert.deepEqual(
    found.map((f) => [line.slice(f.col, f.col + f.length), hexOf(f.rgba)]),
    [
      ['new Color(1f, 0.5f, 0)', '#FF8000'],
      ['new Color32(0, 128, 255, 128)', '#0080FF80'],
      ['Color.red', '#FF0000'],
      ['#FF8800', '#FF8800']
    ]
  )
  // Commented out code and #region are not colors.
  const commented = '// new Color(1, 0, 0)'
  assert.equal(colorsIn(commented, codeOnly([commented])[0], true).length, 0)
  assert.equal(colorsIn('#region Fields', '#region Fields', true).length, 0)
  assert.equal(colorsIn('new Color(x, 0, 0)', 'new Color(x, 0, 0)', true).length, 0)
})

test('CSS, USS and Unity YAML colors', () => {
  const css = 'color: #fff; background-color: rgba(255, 0, 0, 0.5);'
  assert.deepEqual(colorsIn(css, codeOnly([css])[0], false).map((f) => hexOf(f.rgba)), ['#FFFFFF', '#FF000080'])
  const yaml = '    - _Color: {r: 1, g: 0.5, b: 0, a: 1}'
  assert.deepEqual(colorsIn(yaml, yaml, false).map((f) => hexOf(f.rgba)), ['#FF8000'])
})
