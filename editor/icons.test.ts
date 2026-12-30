import { assert, test } from 'orca/testing'
import { accessOf, isPrivateHere } from './icons'
import { outline } from '../src/lib/csharp'

test('access from the declaration line; members default to private, types to internal', () => {
  assert.equal(accessOf('    public void A()', 16, 'method'), 'public')
  assert.equal(accessOf('    protected internal int B', 23, 'field'), 'protected')
  assert.equal(accessOf('    void C()', 9, 'method'), 'private')
  assert.equal(accessOf('    [SerializeField] private float d;', 33, 'field'), 'private')
  assert.equal(accessOf('class E', 6, 'class'), 'internal')
  assert.equal(accessOf('    internal static class F', 26, 'class'), 'internal')
  assert.equal(accessOf('    Red,', 4, 'enumMember'), null)
})

test('isPrivateHere: only private members of types in this file', () => {
  const lines = [
    'public class Unit',
    '{',
    '    [SerializeField] private float speed;',
    '    float hidden;',
    '    public int Health;',
    '    void Run(Unit other) { this.speed = other.speed + speed; }',
    '}',
    'public interface IUnit',
    '{',
    '    int Level { get; }',
    '}'
  ]
  const symbols = outline(lines)
  const at = (name: string, line: number, from = 0) => isPrivateHere(lines, symbols, name, line, lines[line - 1].indexOf(name, from))
  assert.equal(at('speed', 3), true)
  assert.equal(at('hidden', 4), true)
  assert.equal(at('Run', 6), true)
  assert.equal(at('Health', 5), false)
  assert.equal(at('Unit', 1), false)
  assert.equal(at('Level', 10), false)
  assert.equal(at('speed', 6), true) // this.speed
  assert.equal(at('speed', 6, 38), false) // other.speed may be another type's
  assert.equal(at('other', 6), false)
  const partial = ['public partial class Unit', ...lines.slice(1)]
  assert.equal(isPrivateHere(partial, outline(partial), 'speed', 3, 35), false)
})
