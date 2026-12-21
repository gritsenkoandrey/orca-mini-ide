import { assert, test } from 'orca/testing'
import { CancelScope } from './cancel'

test('a new run of a kind aborts the previous one only', () => {
  const scope = new CancelScope()
  const search1 = scope.begin('search')
  const tree = scope.begin('tree')
  const search2 = scope.begin('search')
  assert.equal(search1.aborted, true)
  assert.equal(search2.aborted, false)
  assert.equal(tree.aborted, false)
})

test('abortAll cancels everything, end forgets finished runs', () => {
  const scope = new CancelScope()
  const a = scope.begin('a')
  const b = scope.begin('b')
  scope.end('a', a)
  assert.equal(scope.size, 1)
  scope.abortAll()
  assert.equal(a.aborted, false)
  assert.equal(b.aborted, true)
  assert.equal(scope.size, 0)
})

test('the outer request signal aborts the run', () => {
  const scope = new CancelScope()
  const outer = new AbortController()
  const signal = scope.begin('x', outer.signal)
  outer.abort()
  assert.equal(signal.aborted, true)
})
