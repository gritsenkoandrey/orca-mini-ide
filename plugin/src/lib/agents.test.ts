import { assert, test } from 'orca/testing'
import { launchArgs, parseChatList, parseInstalled, sendArgs, sendFailure } from './agents'

test('keeps chats only, newest first, with full session ids', () => {
  const stdout = JSON.stringify({
    ok: true,
    result: {
      agents: [
        { orcaSessionId: 'a', kind: 'chat', agent: 'claude', title: ' Old\n chat ', workspace: 'w', state: 'done', updatedAt: 1 },
        { orcaSessionId: 'orca_session_id:b', kind: 'chat', agent: 'codex', title: 'New', workspace: 'w', state: 'working', updatedAt: 5 },
        { orcaSessionId: 'c', kind: 'terminal', agent: 'claude', updatedAt: 9 },
        { kind: 'chat', updatedAt: 10 }
      ]
    }
  })
  const chats = parseChatList(stdout)
  assert.deepEqual(chats.map((c) => c.id), ['orca_session_id:b', 'orca_session_id:a'])
  assert.equal(chats[1].title, 'Old chat')
})

test('an error answer throws', () => {
  assert.throws(() => parseChatList('{"ok":false,"error":{"message":"no runtime"}}'), /no runtime/)
})

test('send arguments keep the text as one argument; failures are read from JSON or stderr', () => {
  assert.deepEqual(sendArgs('orca_session_id:x', 'a "b"\nc'), ['agent', 'send', '--id', 'orca_session_id:x', '--text', 'a "b"\nc', '--json'])
  assert.equal(sendFailure(0, '{"ok":true}', ''), null)
  assert.equal(sendFailure(1, '{"ok":false,"error":{"message":"chat gone"}}', ''), 'chat gone')
  assert.equal(sendFailure(2, '', 'boom\nmore'), 'boom')
  assert.equal(sendFailure('ENOENT', '', ''), 'orca CLI not found on PATH')
})

test('installed agents: default first, odd ids dropped; launch opens a chat in the workspace', () => {
  const stdout = JSON.stringify({ ok: true, result: { agents: [{ id: 'claude', name: 'Claude', default: false }, { id: 'codex', name: 'Codex', default: true }, { id: 'a b' }] } })
  assert.deepEqual(parseInstalled(stdout), [
    { id: 'codex', name: 'Codex', isDefault: true },
    { id: 'claude', name: 'Claude', isDefault: false }
  ])
  assert.throws(() => parseInstalled(JSON.stringify({ ok: false, error: { message: 'nope' } })), /nope/)
  assert.deepEqual(launchArgs('claude', 'D:\\p', 'hi'), ['agent', 'launch', '--agent', 'claude', '--worktree', 'path:D:\\p', '--surface', 'chat', '--prompt', 'hi', '--focus', '--json'])
})
