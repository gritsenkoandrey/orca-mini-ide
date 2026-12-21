import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

test('shows the probe result', async () => {
  const host = mockHost({
    requests: {
      'probe.run': () => ({
        checks: [
          { id: 'node', title: 'Node', ok: true, detail: '{}' },
          { id: 'rg', title: 'ripgrep', ok: false, detail: 'ENOENT' }
        ],
        target: null
      })
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ role: 'status' })?.text, '1/2')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
