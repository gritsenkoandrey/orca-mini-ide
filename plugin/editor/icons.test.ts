import { assert, test } from 'orca/testing'
import { accessOf } from './icons'

test('access from the declaration line; members default to private, types to internal', () => {
  assert.equal(accessOf('    public void A()', 16, 'method'), 'public')
  assert.equal(accessOf('    protected internal int B', 23, 'field'), 'protected')
  assert.equal(accessOf('    void C()', 9, 'method'), 'private')
  assert.equal(accessOf('    [SerializeField] private float d;', 33, 'field'), 'private')
  assert.equal(accessOf('class E', 6, 'class'), 'internal')
  assert.equal(accessOf('    internal static class F', 26, 'class'), 'internal')
  assert.equal(accessOf('    Red,', 4, 'enumMember'), null)
})
