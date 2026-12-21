import { assert, test } from 'orca/testing'
import { complete, insertionOf, wordsOf } from './completion'

test('completions: prefix first, then fuzzy; Unity messages after void', () => {
  const words = wordsOf(['int playerSpeed = 3;', 'playerSpeed += 1; playerHealth = 2;'])
  assert.equal(words[0], 'playerSpeed')
  const sources = { words, types: ['PlayerController'] }
  const list = complete('play', sources).map((c) => c.label)
  assert.ok(list.indexOf('playerSpeed') < list.indexOf('PlayerController'))
  assert.ok(complete('gcic', sources).some((c) => c.label === 'GetComponentInChildren'))
  const afterVoid = complete('OnTri', sources, true)
  assert.equal(afterVoid[0].label, 'OnTriggerEnter')
  assert.ok(!complete('pub', sources, true).some((c) => c.kind === 'keyword'))
  assert.deepEqual(complete('', sources), [])
})

test('a Unity message after void becomes a method with a body', () => {
  const r = insertionOf({ label: 'OnTriggerEnter', kind: 'message' }, '    private void ', '    ')
  assert.equal(r.text, 'OnTriggerEnter(Collider other)\n    {\n        \n    }')
  assert.equal(r.text.slice(0, r.caret).endsWith('{\n        '), true)
  assert.deepEqual(insertionOf({ label: 'Update', kind: 'message' }, 'x = ', ''), { text: 'Update', caret: 6 })
})
