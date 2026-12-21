// Runs the probe over a mock host: it must answer even when nothing is focused.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

test('reports every check without throwing when no workspace is focused', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null, 'workspace.list': { workspaces: [], truncated: false } } })
  const worker = await mountWorker(main, { host })
  const answer = await worker.request('probe.run')
  assert.ok(answer.checks.length >= 5)
  assert.equal(answer.target, null)
  assert.equal(answer.checks.find((c) => c.id === 'context')?.ok, false)
  await worker.deactivate()
})
