import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const ID = 'identity:wt2:local:aaaa'

function row(overrides: Record<string, unknown>) {
  return { id: ID, kind: 'worktree', name: 'game', path: '', branch: 'main', hostId: 'local', ...overrides }
}

test('resolves the focused workspace to its root, whichever slashes Orca uses', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-ws-'))
  try {
    const host = mockHost({
      results: {
        'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
        'workspace.list': { workspaces: [row({ path: base.replace(/\\/g, '/') })], truncated: false }
      }
    })
    const worker = await mountWorker(main, { host })
    const answer = await worker.request('workspace.resolve', { workspaceId: null })
    assert.equal(answer.status, 'ok')
    if (answer.status === 'ok') {
      assert.equal(answer.workspace.root, path.resolve(base))
      assert.equal(answer.workspace.workspaceId, ID)
    }
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('nothing focused, unknown id, remote host and a missing folder', async () => {
  const host = mockHost({
    results: {
      'workspace.readContext': null,
      'workspace.list': {
        workspaces: [
          row({ id: 'remote', hostId: 'ssh:box', path: '/home/x' }),
          row({ id: 'gone', path: path.join(os.tmpdir(), 'mini-ide-no-such-folder') })
        ],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('workspace.resolve', { workspaceId: null }), { status: 'none' })
  assert.deepEqual(await worker.request('workspace.resolve', { workspaceId: 'other' }), { status: 'none' })
  assert.equal((await worker.request('workspace.resolve', { workspaceId: 'remote' })).status, 'unsupported')
  assert.equal((await worker.request('workspace.resolve', { workspaceId: 'gone' })).status, 'unsupported')
  await worker.deactivate()
})

test('env.tools answers with absolute paths or null', async () => {
  const worker = await mountWorker(main, { host: mockHost() })
  const tools = await worker.request('env.tools', { refresh: true })
  for (const value of [tools.git, tools.rg, tools.orca]) {
    assert.ok(value === null || path.isAbsolute(value))
  }
  await worker.deactivate()
})

async function project(): Promise<{ base: string; host: ReturnType<typeof mockHost> }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-tree-'))
  await fs.mkdir(path.join(base, 'Assets', 'Скрипты'), { recursive: true })
  await fs.writeFile(path.join(base, 'Assets', 'Скрипты', 'Player.cs'), 'class Player {}')
  await fs.writeFile(path.join(base, 'Assets', 'Shader.shader'), '')
  await fs.mkdir(path.join(base, 'outside'))
  const host = mockHost({
    settings: { scriptExtensions: '.cs, .shader' },
    results: {
      'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
      'workspace.list': { workspaces: [row({ path: base })], truncated: false },
      'editor.open': { opened: true }
    }
  })
  return { base, host }
}

test('tree.list walks the project with the extensions from settings', async () => {
  const { base, host } = await project()
  try {
    const worker = await mountWorker(main, { host })
    const answer = await worker.request('tree.list', { workspaceId: ID })
    assert.equal(answer.status, 'ok')
    if (answer.status === 'ok') {
      assert.deepEqual(answer.files.split('\n').sort(), ['Assets/Shader.shader', 'Assets/Скрипты/Player.cs'])
      assert.equal(answer.count, 2)
      assert.deepEqual(answer.extensions, ['.cs', '.shader'])
    }
    const unknown = await worker.request('tree.list', { workspaceId: 'nope' })
    assert.equal(unknown.status, 'unavailable')
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('file.open opens files inside the project only', async () => {
  const { base, host } = await project()
  try {
    const worker = await mountWorker(main, { host })
    assert.deepEqual(await worker.request('file.open', { workspaceId: ID, path: 'Assets/Скрипты/Player.cs' }), { opened: true })
    assert.deepEqual(host.callsOf('editor.open').at(-1), { workspaceId: ID, path: 'Assets/Скрипты/Player.cs' })

    const codes: string[] = []
    for (const p of ['../evil.cs', 'Assets/Missing.cs']) {
      await worker.request('file.open', { workspaceId: ID, path: p }).catch((e: { code: string }) => codes.push(e.code))
    }
    assert.deepEqual(codes, ['outside_root', 'not_found'])
    assert.equal(host.callsOf('editor.open').length, 1)
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('search.text searches all scripts or only changed ones, never deleted files', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-text-'))
  try {
    await fs.mkdir(path.join(base, 'Assets', 'UI'), { recursive: true })
    await fs.writeFile(path.join(base, 'Assets', 'Player.cs'), 'void Stop()\n{\n}\n')
    await fs.writeFile(path.join(base, 'Assets', 'UI', 'StopButton.cs'), 'player.Stop();\n')
    await fs.writeFile(path.join(base, 'Assets', 'Notes.txt'), 'Stop()\n')
    const host = mockHost({
      results: {
        'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
        'workspace.list': { workspaces: [row({ path: base })], truncated: false }
      }
    })
    const worker = await mountWorker(main, { host })
    const input = { workspaceId: ID, query: 'Stop()', caseSensitive: true, wholeWord: false, changedOnly: false, limit: 200 }
    const all = await worker.request('search.text', input)
    assert.equal(all.status, 'ok')
    if (all.status === 'ok') {
      assert.deepEqual(
        all.matches.map((m) => `${m.path}:${m.line}`),
        ['Assets/Player.cs:1', 'Assets/UI/StopButton.cs:1']
      )
      assert.equal(all.searched, 2)
    }
    // Not a Git repository: the changed-only search says so instead of searching everything.
    const changed = await worker.request('search.text', { ...input, changedOnly: true })
    assert.equal(changed.status, 'unavailable')
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('file.openAt runs the CLI with the line, falls back to editor.open, refuses files outside', async () => {
  const { base, host } = await project()
  const calls: string[][] = []
  let reply = JSON.stringify({ ok: true, result: { opened: true } })
  main.setRunCliForTests(async (args) => {
    calls.push(args)
    return { code: 0, stdout: reply, stderr: '', ms: 1 }
  })
  try {
    const worker = await mountWorker(main, { host })
    const target = { workspaceId: ID, path: 'Assets/Скрипты/Player.cs', line: 1, column: 7 }
    assert.deepEqual(await worker.request('file.openAt', target), { opened: true, positioned: true })
    assert.deepEqual(calls[0].slice(0, 7), ['file', 'open', 'Assets/Скрипты/Player.cs', '--line', '1', '--column', '7'])
    assert.equal(calls[0][8], `path:${path.resolve(base)}`)
    assert.equal(host.callsOf('editor.open').length, 0)

    reply = JSON.stringify({ ok: false, error: { message: 'renderer_unavailable' } })
    assert.deepEqual(await worker.request('file.openAt', target), { opened: true, positioned: false, reason: 'renderer_unavailable' })
    assert.equal(host.callsOf('editor.open').length, 1)

    let code = ''
    await worker.request('file.openAt', { ...target, path: '../x.cs' }).catch((e: { code: string }) => (code = e.code))
    assert.equal(code, 'outside_root')
    assert.equal(calls.length, 2)
    await worker.deactivate()
  } finally {
    main.setRunCliForTests((args, options) => Promise.resolve({ code: 'ENOENT', stdout: '', stderr: String(args) + String(options), ms: 0 }))
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('editor.active: this Orca cannot tell the active tab', async () => {
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('editor.active', { workspaceId: ID }), { supported: false, path: null })
  await worker.deactivate()
})
