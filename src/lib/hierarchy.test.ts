import { assert, test } from 'orca/testing'
import { Hierarchy, typesOfFile } from './hierarchy'

const files: Record<string, string> = {
  'IComponent.cs': ['public interface IComponent', '{', '    void Tick(float dt);', '}'].join('\n'),
  'Unit.cs': [
    'public abstract class Unit : MonoBehaviour, IComponent',
    '{',
    '    public void Tick(float dt) { }',
    '    protected virtual void Die() { }',
    '    public void Plain() { }',
    '}'
  ].join('\n'),
  'Orc.cs': ['public class Orc : Unit', '{', '    protected override void Die() { }', '    public void Plain() { }', '}'].join('\n'),
  'Boss.cs': ['class Boss : Orc', '{', '    protected override void Die() { }', '}'].join('\n')
}
const h = new Hierarchy(Object.entries(files).flatMap(([p, t]) => typesOfFile(p, t)))

test('inheritors are transitive, nearest first', () => {
  assert.deepEqual(h.inheritors('IComponent').map((t) => t.name), ['Unit', 'Orc', 'Boss'])
  assert.deepEqual(h.inheritors('Unit').map((t) => t.name), ['Orc', 'Boss'])
  assert.deepEqual(h.inheritors('Boss'), [])
})

test('marks: implements, overrides and who overrides', () => {
  const unit = h.marks('Unit.cs')
  assert.deepEqual(unit.map((m) => `${m.line}:${m.up.map((t) => t.label).join(',')}|${m.down.map((t) => t.label).join(',')}`), [
    '1:IComponent|Orc,Boss',
    '3:IComponent.Tick|',
    '4:|Orc.Die,Boss.Die'
  ])
  const orc = h.marks('Orc.cs')
  assert.deepEqual(orc.map((m) => `${m.line}:${m.up.map((t) => t.label).join(',')}|${m.down.map((t) => t.label).join(',')}`), ['1:Unit|Boss', '3:Unit.Die|Boss.Die'])
  const iface = h.marks('IComponent.cs')
  assert.deepEqual(iface.map((m) => `${m.line}:${m.down.map((t) => t.label).join(',')}`), ['1:Unit,Orc,Boss', '3:Unit.Tick'])
})
