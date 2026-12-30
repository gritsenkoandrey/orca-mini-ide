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

test('reader.locate finds a file by its text and hands over the line the panel asked for', async () => {
  const { base, host } = await project()
  main.setRunCliForTests(async () => ({ code: 0, stdout: JSON.stringify({ ok: true, result: { opened: true } }), stderr: '', ms: 1 }))
  try {
    await fs.writeFile(path.join(base, 'Assets', 'Enemy.cs'), 'class Enemy\r\n{\r\n}\r\n')
    const worker = await mountWorker(main, { host })
    const { fingerprint } = await import('./lib/fingerprint')
    const found = await worker.request('reader.locate', fingerprint('class Enemy\n{\n}\n'))
    assert.equal(found.location?.path, 'Assets/Enemy.cs')
    assert.equal(found.reveal, null)

    await worker.request('file.openAt', { workspaceId: ID, path: 'Assets/Скрипты/Player.cs', line: 1, column: 7 })
    const opened = await worker.request('reader.locate', fingerprint('class Player {}'))
    assert.equal(opened.location?.path, 'Assets/Скрипты/Player.cs')
    assert.deepEqual(opened.reveal, { line: 1, column: 7 })
    assert.equal((await worker.request('reader.locate', fingerprint('nothing like it'))).location, null)
    await worker.deactivate()
  } finally {
    main.setRunCliForTests((args, options) => Promise.resolve({ code: 'ENOENT', stdout: '', stderr: String(args) + String(options), ms: 0 }))
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('reader.declarations finds types first, in the file of their name, then members', async () => {
  const { base, host } = await project()
  try {
    await fs.writeFile(path.join(base, 'Assets', 'Health.cs'), 'public class Health\n{\n    public int Value;\n}\n')
    await fs.writeFile(
      path.join(base, 'Assets', 'Unit.cs'),
      'class Unit\n{\n    // class Health is elsewhere\n    public Health Health { get; set; }\n    void Heal() { var Health = 1; }\n}\n'
    )
    const worker = await mountWorker(main, { host })
    const answer = await worker.request('reader.declarations', { workspaceId: ID, name: 'Health' })
    assert.deepEqual(
      answer.declarations.map((d) => `${d.path}:${d.line}:${d.column} ${d.kind}`),
      ['Assets/Health.cs:1:14 class', 'Assets/Unit.cs:4:19 property']
    )
    assert.equal(answer.declarations[1].preview, 'public Health Health { get; set; }')
    // No doc comment: the field is left out, as Orca refuses an answer with an `undefined` in it.
    assert.deepEqual(answer, JSON.parse(JSON.stringify(answer)))
    assert.ok(!('doc' in answer.declarations[0]))
    let code = ''
    await worker.request('reader.declarations', { workspaceId: ID, name: 'a.b' }).catch((e: { code: string }) => (code = e.code))
    assert.equal(code, 'invalid_params')
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('reader.vision counts mentions across scripts; no Git, no authors; reader.usages lists them', async () => {
  const { base, host } = await project()
  try {
    await fs.writeFile(path.join(base, 'Assets', 'Game.cs'), 'class Game\n{\n    void Run() { new Player(); Run(); }\n}\n')
    const worker = await mountWorker(main, { host })
    const vision = await worker.request('reader.vision', {
      workspaceId: ID,
      path: 'Assets/Game.cs',
      members: [{ name: 'Game', from: 1, to: 4 }, { name: 'Run', from: 3, to: 3 }, { name: 'Player', from: 1, to: 1 }]
    })
    assert.deepEqual(vision.mentions, { Game: 1, Run: 2, Player: 2 })
    // The temporary folder may sit inside some repository; blame of an untracked file fails either way.
    assert.equal(vision.authors, null)
    const usages = await worker.request('reader.usages', { workspaceId: ID, name: 'Player' })
    assert.deepEqual(usages.matches.map((m) => `${m.path}:${m.line}`).sort(), ['Assets/Game.cs:3', 'Assets/Скрипты/Player.cs:1'])
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('a script written on disk refreshes the caches and tells the panels; others are ignored', async () => {
  const { base, host } = await project()
  try {
    const worker = await mountWorker(main, { host })
    await worker.request('workspace.resolve', { workspaceId: null })
    const before = await worker.request('project.items', { workspaceId: ID })
    assert.ok(!before.types.includes('Fresh'))
    await new Promise((r) => setTimeout(r, 100))
    await fs.mkdir(path.join(base, 'Library'), { recursive: true })
    await fs.writeFile(path.join(base, 'Library', 'Cache.cs'), 'class Cached {}')
    await fs.writeFile(path.join(base, 'Assets', 'notes.txt'), 'x')
    await fs.writeFile(path.join(base, 'Assets', 'Fresh.cs'), 'class Fresh {}')
    let changed: { payload?: unknown } | undefined
    for (let i = 0; i < 40 && !changed; i++) {
      await new Promise((r) => setTimeout(r, 100))
      changed = worker.posts.find((p) => p.event === 'project.changed')
    }
    assert.ok(changed, 'no project.changed')
    const payload = changed!.payload as { paths: string[]; structure: boolean }
    assert.deepEqual(payload.paths, ['Assets/Fresh.cs'])
    assert.equal(payload.structure, true)
    const after = await worker.request('project.items', { workspaceId: ID })
    assert.match(after.types, /^Fresh\tclass\tAssets\/Fresh\.cs\t1$/m)
    assert.deepEqual((await worker.request('project.recent', { workspaceId: ID })).paths, [])
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('chat.launch starts a chat in the project; reader.hierarchy and reader.inheritors read base lists', async () => {
  const { base, host } = await project()
  const calls: string[][] = []
  main.setRunCliForTests(async (args) => {
    calls.push(args)
    if (args[1] === 'installed') return { code: 0, stdout: JSON.stringify({ ok: true, result: { agents: [{ id: 'claude', name: 'Claude' }] } }), stderr: '', ms: 1 }
    return { code: 0, stdout: JSON.stringify({ ok: true, result: {} }), stderr: '', ms: 1 }
  })
  try {
    await fs.writeFile(path.join(base, 'Assets', 'IHit.cs'), 'public interface IHit\n{\n    void Hit();\n}\n')
    await fs.writeFile(path.join(base, 'Assets', 'Wall.cs'), 'public class Wall : MonoBehaviour, IHit\n{\n    public void Hit() { }\n}\n')
    const worker = await mountWorker(main, { host })
    assert.deepEqual(await worker.request('chat.agents', {}), { agents: [{ id: 'claude', name: 'Claude', isDefault: false }] })
    assert.deepEqual(await worker.request('chat.launch', { workspaceId: ID, agent: 'claude', prompt: 'look' }), { launched: true })
    assert.deepEqual(calls[1], ['agent', 'launch', '--agent', 'claude', '--worktree', `path:${path.resolve(base)}`, '--surface', 'chat', '--prompt', 'look', '--focus', '--json'])
    let code = ''
    await worker.request('chat.launch', { workspaceId: ID, agent: '--evil x', prompt: 'look' }).catch((e: { code: string }) => (code = e.code))
    assert.equal(code, 'invalid_params')

    const { marks } = await worker.request('reader.hierarchy', { workspaceId: ID, path: 'Assets/Wall.cs' })
    assert.deepEqual(marks.map((m) => `${m.line}:${m.up.map((t) => t.label)}`), ['1:IHit', '3:IHit.Hit'])
    const { targets } = await worker.request('reader.inheritors', { workspaceId: ID, name: 'IHit' })
    assert.deepEqual(targets.map((t) => `${t.label} ${t.path}:${t.line}`), ['Wall Assets/Wall.cs:1'])
    await worker.deactivate()
  } finally {
    main.setRunCliForTests((args, options) => Promise.resolve({ code: 'ENOENT', stdout: '', stderr: String(args) + String(options), ms: 0 }))
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('search.replace rewrites matches in scripts only, keeping line endings', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-replace-'))
  try {
    await fs.mkdir(path.join(base, 'Assets'), { recursive: true })
    await fs.writeFile(path.join(base, 'Assets', 'A.cs'), 'int speed;\r\nspeed = speedy;\r\n')
    await fs.writeFile(path.join(base, 'Assets', 'B.cs'), 'nothing\n')
    await fs.writeFile(path.join(base, 'Assets', 'Notes.txt'), 'speed\n')
    const host = mockHost({
      results: {
        'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
        'workspace.list': { workspaces: [row({ path: base })], truncated: false }
      }
    })
    const worker = await mountWorker(main, { host })
    const r = await worker.request('search.replace', { workspaceId: ID, query: 'speed', caseSensitive: true, wholeWord: true, changedOnly: false, replacement: 'velocity' })
    assert.deepEqual(r, { files: 1, matches: 2, failed: [] })
    assert.equal(await fs.readFile(path.join(base, 'Assets', 'A.cs'), 'utf8'), 'int velocity;\r\nvelocity = speedy;\r\n')
    assert.equal(await fs.readFile(path.join(base, 'Assets', 'Notes.txt'), 'utf8'), 'speed\n')
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('worker exposes saved Inspector values, local events and disk snapshots', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-inspector-'))
  try {
    const guid = 'a'.repeat(32)
    const file = path.join(base, 'Player.cs')
    await fs.writeFile(file, 'class Player {}')
    await fs.writeFile(file + '.meta', 'guid: ' + guid + '\n')
    await fs.writeFile(path.join(base, 'Item.prefab'), [
      '--- !u!114 &1', 'MonoBehaviour:', '  m_Script: {fileID: 11500000, guid: ' + guid + ', type: 3}',
      '  hp: 100', '  onHit:', '    m_PersistentCalls:', '      m_Calls:', '      - m_Target: {fileID: 1}', '        m_MethodName: Hit'
    ].join('\n'))
    const host = mockHost({      results: {
        'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
        'workspace.list': { workspaces: [row({ path: base })], truncated: false }
      }    })
    const worker = await mountWorker(main, { host })
    try {
      const input = { workspaceId: ID, path: 'Player.cs' }
      const result = await worker.request('unity.uses', input)
      assert.deepEqual(result.details.map(d => [d.name, d.value]), [['hp', '100'], ['Hit', 'onHit']])
      await worker.request('history.list', { ...input, label: 'start' })
      await fs.writeFile(file, 'class Player { int hp; }')
      const history = await worker.request('history.list', input)
      assert.equal(history.snapshots[1].label, 'start')
      assert.equal(history.snapshots[0].text, 'class Player { int hp; }')
      assert.equal((await worker.request('history.list', { ...input, clear: true })).snapshots.length, 0)
    } finally { await worker.deactivate() }
  } finally { await fs.rm(base, { recursive: true, force: true }) }
})

test('a saved scene keeps the script caches, names assets and tells the readers it holds no code', async () => {
  const { base, host } = await project()
  try {
    const guid = 'c'.repeat(32)
    await fs.writeFile(path.join(base, 'Assets', 'Coin.png'), 'x')
    await fs.writeFile(path.join(base, 'Assets', 'Coin.png.meta'), `guid: ${guid}\n`)
    const worker = await mountWorker(main, { host })
    await worker.request('workspace.resolve', { workspaceId: null })
    assert.deepEqual((await worker.request('unity.names', { workspaceId: ID, guids: [guid, 'd'.repeat(32)] })).names, { [guid]: 'Coin' })
    await new Promise((r) => setTimeout(r, 100))
    const wait = async (path: string) => {
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 100))
        const found = worker.posts.find((p) => p.event === 'project.changed' && (p.payload as { paths: string[] }).paths.includes(path))
        if (found) return found.payload as { assets?: boolean }
      }
      throw Error('no change for ' + path)
    }
    await fs.writeFile(path.join(base, 'Assets', 'Main.unity'), 'x')
    assert.equal((await wait('Assets/Main.unity')).assets, true)
    await fs.writeFile(path.join(base, 'Assets', 'Late.cs'), 'class Late {}')
    assert.equal((await wait('Assets/Late.cs')).assets, false)
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('new scripts, checkpoints and back / forward through the worker', async () => {
  const { base, host } = await project()
  try {
    const worker = await mountWorker(main, { host })
    const made = await worker.request('script.create', { workspaceId: ID, folder: 'Assets', name: 'Enemy', kind: 'class' })
    assert.equal(made.path, 'Assets/Enemy.cs')
    assert.match(await fs.readFile(path.join(base, 'Assets', 'Enemy.cs'), 'utf8'), /public class Enemy/)
    for (const bad of [{ folder: 'Assets', name: 'enemy' }, { folder: '../', name: 'Out' }, { folder: 'Nope', name: 'X' }, { folder: 'Assets', name: 'a b' }]) {
      await assert.rejects(worker.request('script.create', { workspaceId: ID, kind: 'class', ...bad }))
    }
    const peek = await worker.request('reader.code', { workspaceId: ID, path: 'Assets/Enemy.cs', line: 1 })
    assert.deepEqual([peek.start, peek.lines.length], [1, 3])

    await worker.request('nav.visit', { workspaceId: ID, places: [{ path: 'Assets/Enemy.cs', line: 1 }, { path: 'Assets/Скрипты/Player.cs', line: 1 }, { path: 'Gone.cs', line: 1 }] })
    assert.deepEqual((await worker.request('nav.places', { workspaceId: ID })).places.map((p) => p.path), ['Assets/Скрипты/Player.cs', 'Assets/Enemy.cs'])
    assert.deepEqual((await worker.request('nav.go', { workspaceId: ID, delta: -1, now: { path: 'Gone.cs', line: 1 } })).place, { path: 'Assets/Скрипты/Player.cs', line: 1 })
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('history keeps all files within its share of the storage', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-history-'))
  try {
    const host = mockHost({ results: {
      'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
      'workspace.list': { workspaces: [row({ path: base })], truncated: false }
    } })
    const worker = await mountWorker(main, { host })
    const sizes: number[] = []
    for (let i = 0; i < 6; i++) {
      await fs.writeFile(path.join(base, `F${i}.cs`), String(i).repeat(450_000))
      await worker.request('history.list', { workspaceId: ID, path: `F${i}.cs` })
    }
    for (let i = 0; i < 6; i++) sizes.push((await worker.request('history.list', { workspaceId: ID, path: `F${i}.cs` })).snapshots.length)
    // Reading the first files again records them again and drops others; every file asked for has its version.
    assert.deepEqual(sizes, [1, 1, 1, 1, 1, 1])
    assert.ok(Buffer.byteLength(JSON.stringify(host.data().storage)) < 2_100_000)
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('rename.apply renames code uses and the script with its .meta', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-rename-'))
  try {
    await fs.mkdir(path.join(base, 'Assets', 'Game'), { recursive: true })
    await fs.writeFile(path.join(base, 'Assets', 'Game', 'Hero.cs'), 'public class Hero { } // Hero\n')
    await fs.writeFile(path.join(base, 'Assets', 'Game', 'Hero.cs.meta'), 'guid: 1\n')
    await fs.writeFile(path.join(base, 'Assets', 'Use.cs'), 'Hero h; string s = "Hero";\n')
    const host = mockHost({
      results: {
        'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
        'workspace.list': { workspaces: [row({ path: base })], truncated: false }
      }
    })
    const worker = await mountWorker(main, { host })
    const preview = await worker.request('rename.preview', { workspaceId: ID, name: 'Hero' })
    assert.equal(preview.total, 2)
    assert.equal(preview.file, 'Assets/Game/Hero.cs')
    const r = await worker.request('rename.apply', { workspaceId: ID, name: 'Hero', newName: 'Player', renameFile: true, token: preview.token, selected: [0, 1] })
    assert.deepEqual(r, { files: 2, matches: 2, renamed: 'Assets/Game/Player.cs', failed: [] })
    assert.equal(await fs.readFile(path.join(base, 'Assets', 'Game', 'Player.cs'), 'utf8'), 'public class Player { } // Hero\n')
    assert.equal(await fs.readFile(path.join(base, 'Assets', 'Game', 'Player.cs.meta'), 'utf8'), 'guid: 1\n')
    const latest = await worker.request('rename.latest', { workspaceId: ID })
    assert.equal(latest?.token, preview.token)
    assert.equal(await fs.readFile(path.join(base, 'Assets', 'Use.cs'), 'utf8'), 'Player h; string s = "Hero";\n')
    await worker.request('rename.undo', { workspaceId: ID, token: preview.token })
    assert.equal(await fs.readFile(path.join(base, 'Assets', 'Game', 'Hero.cs.meta'), 'utf8'), 'guid: 1\n')
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('the Git view works in a repository nested inside the project folder', async () => {
  const { locate, runFile } = await import('./lib/exec')
  const gitFile = await locate('git')
  if (!gitFile) return
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-gitview-'))
  try {
    const repo = path.join(base, 'game')
    await fs.mkdir(path.join(repo, 'Assets'), { recursive: true })
    const git = async (...args: string[]) => {
      const r = await runFile(gitFile, args, { cwd: repo })
      if (r.code !== 0) throw new Error(r.stderr)
    }
    await git('init', '-q', '-b', 'main')
    await git('config', 'user.name', 'Mini IDE test')
    await git('config', 'user.email', 'test@example.invalid')
    await git('config', 'commit.gpgsign', 'false')
    await fs.writeFile(path.join(repo, 'Assets', 'A.cs'), 'class A {}\n')
    const host = mockHost({
      results: {
        'workspace.readContext': { workspaceId: ID, branch: 'main', displayName: 'game', terminals: [] },
        'workspace.list': { workspaces: [row({ path: base })], truncated: false }
      }
    })
    const worker = await mountWorker(main, { host })
    let view = await worker.request('git.view', { workspaceId: ID, repo: '' })
    assert.deepEqual(view.repos, [{ key: 'game', label: 'game' }])
    assert.equal(view.prefix, 'game/')
    assert.deepEqual(view.status?.unstaged, [{ path: 'Assets/A.cs', kind: 'U' }])
    assert.deepEqual(await worker.request('git.stage', { workspaceId: ID, repo: 'game', paths: ['Assets/A.cs'], staged: true }), { ok: true })
    const done = await worker.request('git.commit', { workspaceId: ID, repo: 'game', message: 'Add A', all: false })
    assert.equal(done.ok, true)
    view = await worker.request('git.view', { workspaceId: ID, repo: 'game' })
    assert.equal(view.status?.staged.length, 0)
    assert.equal(view.status?.branch, 'main')
    const history = await worker.request('git.log', { workspaceId: ID, repo: 'game', skip: 0, limit: 50 })
    assert.deepEqual(history.commits.map((c) => c.subject), ['Add A'])
    const files = await worker.request('git.commitFiles', { workspaceId: ID, repo: 'game', sha: history.commits[0].sha })
    assert.deepEqual(files.files, [{ path: 'Assets/A.cs', kind: 'A' }])
    const diff = await worker.request('git.diff', { workspaceId: ID, repo: 'game', sha: history.commits[0].sha, file: files.files[0] })
    assert.ok(diff.text.includes('+class A {}'))
    const pushed = await worker.request('git.sync', { workspaceId: ID, repo: 'game', action: 'push' })
    assert.deepEqual(pushed, { ok: false, reason: 'This repository has no remote' })
    await worker.deactivate()
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})
