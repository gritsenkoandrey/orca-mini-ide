import { assert, test } from 'orca/testing'
import { kindOf, scanTypes } from './typekinds'

test('declarations of every kind, records as classes or structs', () => {
  const text = 'public struct SpeedComponent : IComponent {}\ninterface IComponent {}\nenum Mode { A }\nsealed class W {}\nrecord Point(int X);\npublic record struct P2(int X);'
  assert.deepEqual(scanTypes(text), [
    ['SpeedComponent', 'struct'],
    ['IComponent', 'interface'],
    ['Mode', 'enum'],
    ['W', 'class'],
    ['Point', 'class'],
    ['P2', 'struct']
  ])
})

test('project first, then Unity and .NET, then the I-prefix rule', () => {
  const project = new Map([['Option', 'class' as const], ['Mode', 'enum' as const]])
  assert.equal(kindOf('Mode', project), 'enum')
  assert.equal(kindOf('Option', project), 'class')
  assert.equal(kindOf('Option'), 'enum')
  assert.equal(kindOf('Vector3'), 'struct')
  assert.equal(kindOf('IComponent'), 'interface')
  assert.equal(kindOf('IOException'), null)
  assert.equal(kindOf('MonoBehaviour'), null)
})

test('declarations with their lines', async () => {
  const { scanTypesAt } = await import('./typekinds')
  assert.deepEqual(scanTypesAt('using X;\r\n\r\npublic class A\r\n{\r\n}\r\ninterface IB {}'), [
    ['A', 'class', 3],
    ['IB', 'interface', 6]
  ])
})

test('type declarations with their base lists', async () => {
  const { scanTypeDecls, bareName } = await import('./typekinds')
  const text = [
    'public sealed class SceneSwitcherWindow : EditorWindow',
    '{',
    '}',
    'public struct Speed : IComponent, IEquatable<Speed> {}',
    'class Repo<T> : Base<Dictionary<string, T>>, Game.IRepo where T : class',
    '{ }',
    'enum Mode : byte { A }',
    'record Point(int X) : Shape(X);',
    'interface IA',
    '{ }'
  ].join('\n')
  assert.deepEqual(
    scanTypeDecls(text).map((d) => `${d.name}:${d.kind}:${d.line}:${d.bases.join('+')}`),
    ['SceneSwitcherWindow:class:1:EditorWindow', 'Speed:struct:4:IComponent+IEquatable', 'Repo:class:5:Base+IRepo', 'Mode:enum:7:', 'Point:class:8:Shape', 'IA:interface:9:']
  )
  assert.equal(bareName(' System.Collections.Generic.List<int> '), 'List')
})
