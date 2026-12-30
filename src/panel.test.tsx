import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { encodeChanges, type Change } from './lib/changes'
import type { GitAnswer, TreeAnswer, WorkspaceAnswer } from './protocol'

const TOOLS = { git: 'C:\\Git\\git.exe', rg: null, orca: 'C:\\orca\\orca.exe' }
const TREE = { type: 'Tree' }
const TABS = { type: 'Tabs' }
const FILES = ['Assets/Scripts/Character/Player.cs', 'Assets/Scripts/UI/Player.cs', 'Assets/Scripts/UI/Menu.cs']

function ok(id: string, name: string): WorkspaceAnswer {
  return { status: 'ok', workspace: { workspaceId: id, name, kind: 'worktree', root: `D:\\${name}`, branch: 'main' } }
}

function treeOf(workspaceId: string, files: string[]): TreeAnswer {
  return { status: 'ok', workspaceId, files: files.join('\n'), count: files.length, truncated: false, ms: 1, extensions: ['.cs'] }
}

function gitOf(workspaceId: string, changes: Change[], total = changes.length): GitAnswer {
  return { status: 'ok', workspaceId, changes: encodeChanges(changes), count: changes.length, total, ms: 1 }
}

function context(id: string | null) {
  return { context: id ? { workspaceId: id, branch: 'main', displayName: id, terminals: [] } : null }
}

function host(extra: Record<string, (input: any) => unknown> = {}) {
  return mockHost({
    requests: {
      'workspace.resolve': ({ workspaceId }: { workspaceId: string | null }) =>
        workspaceId === 'b' ? ok('b', 'Beta') : ok('a', 'Alpha'),
      'tree.list': ({ workspaceId }: { workspaceId: string }) =>
        treeOf(workspaceId, workspaceId === 'b' ? ['Beta.cs'] : FILES),
      'git.status': ({ workspaceId }: { workspaceId: string }) => gitOf(workspaceId, []),
      'env.tools': () => TOOLS,
      ...extra
    } as never
  })
}

test('shows the focused project tree and follows a switch', async () => {
  const view = await mount(panel, { host: host() })
  await view.emit('workspace.changed', context('a'))
  assert.ok(view.find({ text: 'Alpha · main' }))
  assert.ok(view.find({ text: '3 scripts' }))

  await view.emit('workspace.changed', context('b'))
  assert.ok(view.find({ text: 'Beta · main' }))
  assert.ok(view.find({ text: '1 script' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('the review keeps, undoes and restores files against a checkpoint', async () => {
  const calls: [string, any][] = []
  const files = [
    { path: 'Assets/A.cs', kind: 'M', added: 1, removed: 1, binary: false, stamp: '1' },
    { path: 'Assets/New.cs', kind: 'A', added: 3, removed: 0, binary: false, stamp: '2' }
  ]
  const note = (name: string, answer: unknown) => (input: unknown) => {
    calls.push([name, input])
    return answer
  }
  const view = await mount(panel, { host: host({
    'git.view': () => ({ repos: [{ key: '', label: 'Alpha' }], repo: '', prefix: '', error: null, status: { branch: 'main', upstream: null, ahead: 0, behind: 0, initial: false, gone: false, staged: [], unstaged: [] } }),
    'check.list': () => ({ items: [{ id: '100', at: 100, label: 'before', auto: false }], error: null }),
    'check.compare': note('compare', { files, skipped: 0, error: null }),
    'check.file': note('file', { hunks: ['@@ -1 +1 @@\n-a\n+b\n'], binary: false, error: null }),
    'check.create': note('create', { id: '100', skipped: 0, error: null }),
    'check.undoHunk': note('undo', { error: null }),
    'check.restore': note('restore', { restored: 0, deleted: 1, error: null })
  }) })
  await view.emit('workspace.changed', context('a'))
  await view.select(TABS, 'git')
  await view.press({ type: 'Button', text: 'Review' })
  assert.equal(calls[0][1].id, null)
  await view.press({ type: 'Button', text: 'Checkpoint' })
  assert.equal(calls[calls.length - 1][1].id, '100')
  await view.selectItem({ type: 'Tree', label: 'Files to review' }, 'Assets/A.cs')
  await view.press({ type: 'Button', text: 'Undo this change' })
  assert.equal(calls.find((c) => c[0] === 'undo')![1].hunk, '@@ -1 +1 @@\n-a\n+b\n')
  await view.press({ type: 'Button', text: 'Keep, next' })
  assert.ok(view.find({ text: 'New.cs' }))
  await view.press({ type: 'Button', text: 'Delete file' })
  assert.equal(calls.some((c) => c[0] === 'restore'), false)
  await view.press({ type: 'Button', text: 'Restore' })
  assert.deepEqual(calls.find((c) => c[0] === 'restore')![1].paths, ['Assets/New.cs'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('a new script is made in the folder shown and opened', async () => {
  let made: any
  let opened = ''
  const view = await mount(panel, { host: host({
    'script.create': (input: any) => ((made = input), { path: `${input.folder}/${input.name}.cs` }),
    'file.open': ({ path }: { path: string }) => ((opened = path), { opened: true })
  }) })
  await view.emit('workspace.changed', context('a'))
  await view.press({ label: 'New script' })
  await view.type({ type: 'Input', label: 'Script name' }, 'Enemy')
  await view.press({ type: 'Button', text: 'Create' })
  assert.deepEqual([made.folder, made.name, made.kind, opened], ['Assets/Scripts', 'Enemy', 'behaviour', 'Assets/Scripts/Enemy.cs'])
  assert.equal(view.find({ type: 'Button', text: 'Create' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('expanding folders keeps them open per workspace and a click opens the file', async () => {
  const view = await mount(panel, { host: host({ 'file.open': () => ({ opened: true }) }) })
  await view.emit('workspace.changed', context('a'))
  // Assets holds only Scripts: they share a row.
  await view.expand(TREE, 'd:Assets/Scripts')
  await view.expand(TREE, 'd:Assets/Scripts/UI')
  assert.deepEqual(view.persisted.workspace['tree.expanded'], ['d:Assets/Scripts', 'd:Assets/Scripts/UI'])

  await view.selectItem(TREE, 'f:Assets/Scripts/UI/Player.cs')
  assert.equal(view.persisted.workspace['tree.selected'], 'f:Assets/Scripts/UI/Player.cs')
  assert.ok(JSON.stringify(view.host.calls).includes('Assets/Scripts/UI/Player.cs'))

  await view.collapse(TREE, 'd:Assets/Scripts')
  assert.deepEqual(view.persisted.workspace['tree.expanded'], ['d:Assets/Scripts/UI'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a failed open shows why', async () => {
  const view = await mount(panel, {
    host: host({
      'file.open': () => {
        throw Object.assign(new Error('File not found: Assets/Gone.cs'), { code: 'not_found' })
      }
    })
  })
  await view.emit('workspace.changed', context('a'))
  // Assets holds only Scripts: they share a row.
  await view.expand(TREE, 'd:Assets/Scripts')
  await view.expand(TREE, 'd:Assets/Scripts/UI')
  await view.activateItem(TREE, 'f:Assets/Scripts/UI/Menu.cs')
  assert.match(String(view.summary()), /File did not open/)
  await view.unmount()
})

test('a slow answer for the old project never replaces the new one', async () => {
  // The old project's answers arrive 50 ms after the new one's.
  const slow = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 50))
  const view = await mount(panel, {
    host: host({
      'workspace.resolve': ({ workspaceId }) => (workspaceId === 'old' ? slow(ok('old', 'Old')) : ok('new', 'New')),
      'tree.list': ({ workspaceId }) => (workspaceId === 'old' ? slow(treeOf('old', FILES)) : treeOf('new', ['New.cs']))
    })
  })
  const first = view.emit('workspace.changed', context('old'))
  await view.emit('workspace.changed', context('new'))
  await first
  await new Promise((r) => setTimeout(r, 120))
  assert.ok(view.find({ text: 'New · main' }))
  assert.ok(view.find({ text: '1 script' }))
  assert.equal(view.find({ text: 'Old · main' }), null)
  await view.unmount()
})

test('no project, an unsupported one, and a project without scripts', async () => {
  const view = await mount(panel, {
    host: host({
      'workspace.resolve': ({ workspaceId }) =>
        workspaceId === 'r'
          ? { status: 'unsupported', workspaceId: 'r', reason: 'The project is on a remote host' }
          : workspaceId === 'e'
            ? ok('e', 'Empty')
            : { status: 'none' },
      'tree.list': ({ workspaceId }) => treeOf(workspaceId, [])
    })
  })
  await view.emit('workspace.changed', context(null))
  assert.match(String(view.summary()), /No open project/)
  await view.emit('workspace.changed', context('r'))
  assert.match(String(view.summary()), /Project unavailable/)
  assert.ok(view.find({ text: /remote host/ }))
  await view.emit('workspace.changed', context('e'))
  assert.match(String(view.summary()), /No scripts found/)
  await view.unmount()
})

test('loads the focused project even if no workspace.changed event arrives', async () => {
  const view = await mount(panel, {
    host: host({ 'workspace.resolve': ({ workspaceId }) => (workspaceId === null ? ok('f', 'Focused') : { status: 'none' }) })
  })
  assert.ok(view.find({ text: 'Focused · main' }))
  await view.unmount()
})

test('plural forms', () => {
  assert.deepEqual([0, 1, 2, 21].map((n) => panel.plural(n, 'script')), ['scripts', 'script', 'scripts', 'scripts'])
  assert.equal(panel.plural(2, 'match', 'matches'), 'matches')
})

const CHANGES: Change[] = [
  { path: 'Assets/Scripts/UI/Player.cs', kind: 'M', deleted: false, added: 12, removed: 3 },
  { path: 'Assets/Scripts/UI/Renamed.cs', kind: 'R', deleted: false, oldPath: 'Assets/Scripts/UI/Old.cs' },
  { path: 'Assets/Scripts/Gone.cs', kind: 'D', deleted: true, added: 0, removed: 7 }
]

function itemOf(view: Awaited<ReturnType<typeof mount>>, key: string): Record<string, unknown> | undefined {
  const walk = (items: unknown): Record<string, unknown> | undefined => {
    for (const item of (items as Record<string, unknown>[]) ?? []) {
      if (item.key === key) return item
      const found = walk(item.children)
      if (found) return found
    }
    return undefined
  }
  const find = (node: any): any => {
    if (!node || typeof node !== 'object') return undefined
    if (node.type === 'Tree') return node
    for (const child of node.children ?? []) {
      const hit = find(child)
      if (hit) return hit
    }
    return undefined
  }
  return walk(find(view.tree())?.props?.items)
}

type View = Awaited<ReturnType<typeof mount>>

/** The colored "Changed" list as `tone: text` lines, row by row. */
function changedRows(view: View): string[] {
  const rows: string[] = []
  const texts = (node: any): string => (typeof node === 'object' && node ? (node.children ?? []).map(texts).join('') : String(node ?? ''))
  const parts = (node: any): string[] => {
    if (!node || typeof node !== 'object') return []
    if (node.type === 'Button' || node.type === 'Text') return [`${node.props?.tone ?? '-'}: ${texts(node)}`]
    return (node.children ?? []).flatMap(parts)
  }
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'Box' && node.props?.radius === 'sm' && node.props?.direction === 'row') rows.push(parts(node).join(' | '))
    else for (const child of node.children ?? []) walk(child)
  }
  walk(view.tree())
  return rows
}

test('"Changed" shows only changed scripts, opens their folders, and marks each change', async () => {
  const view = await mount(panel, {
    host: host({ 'git.status': ({ workspaceId }) => gitOf(workspaceId, CHANGES, 7), 'file.open': () => ({ opened: true }) })
  })
  await view.emit('workspace.changed', context('a'))
  assert.ok(view.find({ type: 'Tab', label: 'Changed · 3' }))
  // "All" shows the letters too, on files that exist.
  // Assets holds only Scripts: they share a row.
  await view.expand(TREE, 'd:Assets/Scripts')
  await view.expand(TREE, 'd:Assets/Scripts/UI')
  assert.equal(itemOf(view, 'f:Assets/Scripts/UI/Player.cs')?.description, 'M +12 −3')

  await view.select(TABS, 'changed')
  assert.equal(view.persisted.workspace['filter.changed'], true)
  assert.ok(view.find({ text: '3 changed: 1 modified, 1 deleted, 1 renamed · +12 −10' }))
  assert.deepEqual(changedRows(view), [
    '-: ▾ | -: Assets/Scripts | -: 3',
    '-: ▾ | -: UI | -: 2',
    'warning: Player.cs | warning: M | success: +12 | danger: −3',
    'accent: Renamed.cs | accent: R | -: ← Old.cs',
    'danger: Gone.cs | danger: D | danger: −7'
  ])

  // A deleted file is never opened.
  const before = view.host.calls.length
  await view.press({ text: 'Gone.cs' })
  assert.ok(!JSON.stringify(view.host.calls.slice(before)).includes('file.open'))
  await view.press({ text: 'Player.cs' })
  assert.ok(JSON.stringify(view.host.calls.slice(before)).includes('file.open'))
  assert.equal(view.persisted.workspace['tree.selected'], 'f:Assets/Scripts/UI/Player.cs')

  await view.select(TABS, 'all')
  assert.ok(view.find({ text: '3 scripts' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('folders opened by the filter can still be closed', async () => {
  const view = await mount(panel, {
    host: host({ 'git.status': ({ workspaceId }) => gitOf(workspaceId, CHANGES) }),
    persisted: { workspace: { 'filter.changed': true } }
  })
  await view.emit('workspace.changed', context('a'))
  assert.ok(view.find({ text: 'Player.cs' }))
  await view.press({ text: 'UI' })
  assert.equal(view.find({ text: 'Player.cs' }), null)
  assert.ok(view.find({ text: 'Gone.cs' }))
  await view.press({ text: 'UI' })
  assert.ok(view.find({ text: 'Player.cs' }))
  await view.unmount()
})

test('new and conflicted files have their colors, and a huge change list falls back to the tree', async () => {
  const kinds: Change[] = [
    { path: 'A.cs', kind: 'A', deleted: false, added: 5, removed: 0 },
    { path: 'B.cs', kind: 'U', deleted: false },
    { path: 'C.cs', kind: '!', deleted: false }
  ]
  const many = Array.from({ length: 251 }, (_, i): Change => ({ path: `S${i}.cs`, kind: 'M', deleted: false, added: 1, removed: 1 }))
  const view = await mount(panel, {
    host: host({ 'git.status': ({ workspaceId }) => gitOf(workspaceId, workspaceId === 'b' ? many : kinds) }),
    persisted: { workspace: { 'filter.changed': true } }
  })
  await view.emit('workspace.changed', context('a'))
  assert.deepEqual(changedRows(view), ['success: A.cs | success: A | success: +5', 'success: B.cs | success: U', 'danger: C.cs | danger: ! conflict'])
  await view.emit('workspace.changed', context('b'))
  await view.select(TABS, 'changed')
  assert.equal(itemOf(view, 'f:S0.cs')?.description, 'M +1 −1')

  // The largest colored list still fits in a panel.
  many.pop()
  await view.post('project.changed', { workspaceId: 'b', paths: [], structure: false, git: true })
  assert.equal(changedRows(view).length, 250)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('no changes, no git, not a repository and a git error look different', async () => {
  const answers: Record<string, GitAnswer> = {
    a: gitOf('a', [], 4),
    b: { status: 'no-git', workspaceId: 'b' },
    c: { status: 'not-repo', workspaceId: 'c' },
    d: { status: 'error', workspaceId: 'd', message: 'fatal: index file corrupt' }
  }
  const view = await mount(panel, {
    host: host({
      'workspace.resolve': ({ workspaceId }) => ok(workspaceId ?? 'a', workspaceId ?? 'a'),
      'git.status': ({ workspaceId }) => answers[workspaceId]
    }),
    persisted: { workspace: { 'filter.changed': true } }
  })
  const seen: string[] = []
  for (const id of ['a', 'b', 'c', 'd']) {
    await view.emit('workspace.changed', context(id))
    seen.push(String(view.summary()))
  }
  assert.match(seen[0], /No changed scripts/)
  assert.match(seen[1], /Git not found/)
  assert.match(seen[2], /Not a Git repository/)
  assert.match(seen[3], /Git error/)
  await view.unmount()
})

const SEARCH = { type: 'Input' }

test('name search filters the tree, opens matching folders and keeps the query per workspace', async () => {
  const view = await mount(panel, { host: host() })
  await view.emit('workspace.changed', context('a'))
  await view.type(SEARCH, 'player')
  assert.equal(view.persisted.workspace['search.name'], 'player')
  assert.ok(view.find({ text: 'Found 2 of 3 scripts' }))
  assert.ok(view.expandedOf(TREE).includes('d:Assets/Scripts/UI'))
  assert.ok(itemOf(view, 'f:Assets/Scripts/Character/Player.cs'))
  assert.equal(itemOf(view, 'f:Assets/Scripts/UI/Menu.cs'), undefined)
  // Nothing the person had open was changed by the search.
  assert.deepEqual(view.persisted.workspace['tree.expanded'] ?? [], [])

  await view.type(SEARCH, 'ui/menu', { replace: true })
  assert.ok(view.find({ text: 'Found 1 of 3 scripts' }))

  await view.type(SEARCH, 'zzz', { replace: true })
  assert.match(String(view.summary()), /Nothing found/)

  await view.press({ label: 'Clear search' })
  assert.ok(view.find({ text: '3 scripts' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('name search works inside "Changed"', async () => {
  const view = await mount(panel, {
    host: host({ 'git.status': ({ workspaceId }) => gitOf(workspaceId, CHANGES) }),
    persisted: { workspace: { 'filter.changed': true } }
  })
  await view.emit('workspace.changed', context('a'))
  await view.type(SEARCH, 'player')
  assert.ok(view.find({ text: 'Found 1 of 3 changed scripts' }))
  assert.equal(changedRows(view).filter((row) => row.includes('.cs')).length, 1)
  assert.ok(view.find({ text: 'Player.cs' }))
  await view.type(SEARCH, 'menu', { replace: true })
  assert.match(String(view.summary()), /Nothing found/)
  await view.unmount()
})

test('too many matches keep folders closed', async () => {
  const many = Array.from({ length: panel.AUTO_OPEN_LIMIT + 5 }, (_, i) => `Assets/F${i % 7}/Script${i}.cs`)
  const view = await mount(panel, { host: host({ 'tree.list': ({ workspaceId }) => treeOf(workspaceId, many) }) })
  await view.emit('workspace.changed', context('a'))
  await view.type(SEARCH, 'script')
  assert.deepEqual(view.expandedOf(TREE), [])
  assert.ok(view.find({ text: /narrow the query/ }))
  await view.unmount()
})

const MATCHES = [
  { path: 'Assets/Scripts/Character/Player.cs', line: 41, column: 10, preview: 'void Stop()' },
  { path: 'Assets/Scripts/UI/StopButton.cs', line: 18, column: 16, preview: 'player.Stop();' }
]

function textAnswer(input: { workspaceId: string; query: string }, matches = MATCHES, matchCount = matches.length) {
  return {
    status: 'ok',
    workspaceId: input.workspaceId,
    query: input.query,
    matches,
    matchCount,
    fileCount: new Set(matches.map((m) => m.path)).size,
    searched: 3,
    skipped: 0,
    ms: 1
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('text search: modes, debounce, results grouped by file, options and "Changed"', async () => {
  const requests: Record<string, unknown>[] = []
  const opened: unknown[] = []
  const view = await mount(panel, {
    host: host({
      'search.text': (input) => {
        requests.push(input)
        return textAnswer(input)
      },
      'file.openAt': (input) => {
        opened.push(input)
        return { opened: true, positioned: true }
      }
    })
  })
  await view.emit('workspace.changed', context('a'))
  await view.press({ label: 'Search text in files' })
  assert.equal(view.persisted.workspace['search.mode'], 'text')
  await view.type(SEARCH, 'S')
  await view.type(SEARCH, 'top')
  await pause(panel.TEXT_DEBOUNCE_MS + 100)
  await view.settled()
  // Typing two chunks started one search, for the whole query.
  assert.equal(requests.length, 1)
  assert.equal(requests[0].query, 'Stop')
  assert.equal(requests[0].changedOnly, false)
  assert.ok(view.find({ text: '2 matches in 2 of 3 files' }))
  const key = panel.matchKey(MATCHES[0])
  assert.equal(itemOf(view, key)?.label, '41  void Stop()')
  assert.deepEqual(panel.matchOf(key), { path: MATCHES[0].path, line: 41, column: 10 })

  await view.selectItem(TREE, key)
  assert.deepEqual(opened.at(-1), { workspaceId: 'a', path: MATCHES[0].path, line: 41, column: 10 })

  await view.press({ text: 'Aa' })
  assert.equal(requests.at(-1)?.caseSensitive, true)
  await view.press({ text: 'W' })
  assert.equal(requests.at(-1)?.wholeWord, true)
  await view.select(TABS, 'changed')
  assert.equal(requests.at(-1)?.changedOnly, true)
  await view.select(TABS, 'all')
  assert.equal(requests.at(-1)?.changedOnly, false)

  // Back to names: the tree returns, without the text query's results.
  await view.press({ label: 'Search file names' })
  assert.ok(view.find({ text: '3 scripts' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('text search: "More" asks for the next page, and nothing found says where it looked', async () => {
  const limits: number[] = []
  const view = await mount(panel, {
    host: host({
      'search.text': (input) => {
        limits.push(input.limit)
        return input.query === 'none' ? textAnswer(input, [], 0) : textAnswer(input, MATCHES, 450)
      }
    }),
    persisted: { workspace: { 'search.mode': 'text', 'search.text': 'Stop' } }
  })
  await view.emit('workspace.changed', context('a'))
  await view.settled()
  assert.ok(view.find({ text: '200 more of 448' }))
  await view.press({ text: '200 more of 448' })
  assert.deepEqual(limits.slice(-1), [panel.TEXT_PAGE * 2])

  await view.type(SEARCH, 'none', { replace: true, submit: true })
  await view.settled()
  assert.match(String(view.summary()), /Nothing found/)
  await view.unmount()
})

test('text summary wording', () => {
  assert.equal(panel.textSummary(1, 1, 1), '1 match in 1 of 1 file')
  assert.equal(panel.textSummary(2, 2, 3), '2 matches in 2 of 3 files')
  assert.equal(panel.textSummary(25, 21, 21), '25 matches in 21 of 21 files')
})

test('a match opened without its line says so', async () => {
  const view = await mount(panel, {
    host: host({
      'search.text': (input) => textAnswer(input),
      'file.openAt': () => ({ opened: true, positioned: false, reason: 'orca CLI not found on PATH' })
    }),
    persisted: { workspace: { 'search.mode': 'text', 'search.text': 'Stop' } }
  })
  await view.emit('workspace.changed', context('a'))
  await view.settled()
  await view.activateItem(TREE, panel.matchKey(MATCHES[1]))
  assert.match(String(view.summary()), /not at line 18/)
  assert.ok(view.find({ text: /orca CLI not found/ }))
  await view.unmount()
})

const LAST = 'Reveal the file last opened from this panel'

test('reveal: shows the last opened file in the full tree, then returns to the results', async () => {
  const view = await mount(panel, {
    host: host({
      'git.status': ({ workspaceId }) => gitOf(workspaceId, CHANGES),
      'file.open': () => ({ opened: true }),
      'editor.active': () => ({ supported: false, path: null })
    })
  })
  await view.emit('workspace.changed', context('a'))
  // Open Menu.cs from a name search, then narrow the view so Menu.cs is hidden.
  await view.type(SEARCH, 'menu')
  await view.selectItem(TREE, 'f:Assets/Scripts/UI/Menu.cs')
  assert.equal(view.persisted.workspace['open.last'], 'Assets/Scripts/UI/Menu.cs')
  await view.type(SEARCH, 'player', { replace: true })
  await view.select(TABS, 'changed')
  assert.equal(itemOf(view, 'f:Assets/Scripts/UI/Menu.cs'), undefined)

  await view.press({ label: LAST })
  assert.equal(view.persisted.workspace['filter.changed'], false)
  assert.equal(view.persisted.workspace['search.name'], '')
  assert.equal(view.persisted.workspace['tree.selected'], 'f:Assets/Scripts/UI/Menu.cs')
  assert.ok(view.expandedOf(TREE).includes('d:Assets/Scripts/UI'))
  assert.ok(itemOf(view, 'f:Assets/Scripts/UI/Menu.cs'))
  // Pressing again does not stack snapshots or open anything.
  const opens = view.host.calls.length
  await view.press({ label: LAST })
  assert.ok(!JSON.stringify(view.host.calls.slice(opens)).includes('file.open'))

  await view.press({ text: 'Back to results' })
  assert.equal(view.persisted.workspace['filter.changed'], true)
  assert.equal(view.persisted.workspace['search.name'], 'player')
  assert.equal(view.find({ text: 'Back to results' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('reveal: hides text results for a while; a manual change drops the way back', async () => {
  const view = await mount(panel, {
    host: host({
      'search.text': (input) => textAnswer(input),
      'file.openAt': () => ({ opened: true, positioned: true }),
      'editor.active': () => ({ supported: false, path: null })
    }),
    persisted: { workspace: { 'search.mode': 'text', 'search.text': 'Stop' } }
  })
  await view.emit('workspace.changed', context('a'))
  await view.settled()
  await view.activateItem(TREE, panel.matchKey(MATCHES[0]))
  assert.equal(view.persisted.workspace['open.last'], MATCHES[0].path)
  await view.press({ label: LAST })
  assert.equal(view.persisted.workspace['search.mode'], 'name')
  assert.equal(view.persisted.workspace['tree.selected'], 'f:' + MATCHES[0].path)
  await view.press({ text: 'Back to results' })
  assert.equal(view.persisted.workspace['search.mode'], 'text')
  assert.ok(view.find({ text: '2 matches in 2 of 3 files' }))

  await view.press({ label: LAST })
  await view.type(SEARCH, 'x')
  assert.equal(view.find({ text: 'Back to results' }), null)
  await view.unmount()
})

test('reveal: a file missing from the tree says so; the active tab wins when Orca tells it', async () => {
  const view = await mount(panel, {
    host: host({ 'editor.active': () => ({ supported: true, path: 'Assets/Scripts/Character/Player.cs' }) })
  })
  await view.emit('workspace.changed', context('a'))
  await view.settled()
  await view.press({ label: 'Reveal the open file in the tree' })
  assert.equal(view.persisted.workspace['tree.selected'], 'f:Assets/Scripts/Character/Player.cs')

  panel.revealInTree('Assets/Gone.cs')
  await view.settled()
  assert.match(String(view.summary()), /File is not in the tree/)
  await view.unmount()
})

test('switching projects during a text search never shows the old project’s matches', async () => {
  const searched: string[] = []
  const view = await mount(panel, {
    host: host({
      'search.text': (input) => {
        searched.push(input.workspaceId)
        const answer = textAnswer(input, input.workspaceId === 'a' ? MATCHES : [{ path: 'Beta.cs', line: 3, column: 1, preview: 'Stop()' }])
        // Project a answers late, after b's search has landed.
        return input.workspaceId === 'a' ? pause(80).then(() => answer) : answer
      }
    }),
    persisted: { workspace: { 'search.mode': 'text', 'search.text': 'Stop' } }
  })
  const first = view.emit('workspace.changed', context('a'))
  await pause(20)
  await view.emit('workspace.changed', context('b'))
  await first
  await pause(150)
  await view.settled()
  assert.ok(searched.includes('b'))
  assert.ok(itemOf(view, panel.matchKey({ path: 'Beta.cs', line: 3, column: 1 })))
  assert.equal(itemOf(view, panel.matchKey(MATCHES[0])), undefined)
  assert.ok(view.find({ text: 'Beta · main' }))
  await view.unmount()
})

test('files changed on disk: Git is read again, the tree only when files came or went', async () => {
  let files = FILES
  const view = await mount(panel, { host: host({ 'tree.list': ({ workspaceId }: { workspaceId: string }) => treeOf(workspaceId, files) }) })
  await view.emit('workspace.changed', context('a'))
  const count = (name: string) => view.host.calls.filter((c) => (c as { method?: string; name?: string }).name === name || JSON.stringify(c).includes(`"${name}"`)).length
  const git = count('git.status')
  const tree = count('tree.list')

  await view.post('project.changed', { workspaceId: 'a', paths: ['Assets/Scripts/UI/Menu.cs'], structure: false, git: false })
  await view.settled()
  assert.equal(count('git.status'), git + 1)
  assert.equal(count('tree.list'), tree)

  files = [...FILES, 'Assets/New.cs']
  await view.post('project.changed', { workspaceId: 'a', paths: ['Assets/New.cs'], structure: true, git: false })
  await view.settled()
  assert.equal(count('tree.list'), tree + 1)
  assert.ok(view.find({ text: '4 scripts' }))

  await view.post('project.changed', { workspaceId: 'other', paths: [], structure: true, git: true })
  await view.settled()
  assert.equal(count('tree.list'), tree + 1)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('the Git view: stage, commit, discard with a confirmation, and history', async () => {
  const calls: { name: string; input: any }[] = []
  const log = (name: string, answer: unknown) => (input: any) => {
    calls.push({ name, input })
    return answer
  }
  const status = {
    branch: 'main',
    upstream: 'origin/main',
    ahead: 1,
    behind: 0,
    initial: false,
    gone: false,
    staged: [{ path: 'Assets/A.cs', kind: 'M' }],
    unstaged: [
      { path: 'Assets/B.cs', kind: 'M' },
      { path: 'Assets/New.cs', kind: 'U' }
    ]
  }
  const view = await mount(panel, {
    host: host({
      'git.view': log('git.view', { repos: [{ key: '', label: 'Alpha' }], repo: '', status, prefix: '', error: null }),
      'git.diff': log('git.diff', { text: '--- a/Assets/B.cs\n+++ b/Assets/B.cs\n@@ -1 +1 @@\n-old\n+new', truncated: false, error: null }),
      'git.stage': log('git.stage', { ok: true }),
      'git.commit': log('git.commit', { ok: true, short: 'abc1234' }),
      'git.discard': log('git.discard', { ok: true }),
      'git.sync': log('git.sync', { ok: true }),
      'git.log': log('git.log', {
        commits: [{ sha: 'a'.repeat(40), short: 'aaaaaaa', author: 'Dev', at: Date.now() - 7_200_000, refs: ['main'], subject: 'Add A' }],
        error: null
      }),
      'git.commitFiles': log('git.commitFiles', { files: [{ path: 'Assets/A.cs', kind: 'A' }], error: null })
    })
  })
  try {
  await view.emit('workspace.changed', context('a'))
  assert.ok(view.find({ type: 'Tab', label: 'Git · 3' }))
  await view.select(TABS, 'git')
  assert.ok(view.find({ text: 'main' }))
  assert.ok(view.find({ text: '↑1 ↓0' }))
  assert.ok(view.find({ text: 'Commit · 1' }))

  await view.selectItem(TREE, 'w:Assets/B.cs')
  await view.settled()
  assert.deepEqual(calls.find((c) => c.name === 'git.diff')?.input, { workspaceId: 'a', repo: '', file: { path: 'Assets/B.cs', kind: 'M' }, staged: false })
  assert.ok(view.find({ type: 'CodeView' }))
  await view.press({ text: 'Stage' })
  await view.settled()
  assert.deepEqual(calls.find((c) => c.name === 'git.stage')?.input, { workspaceId: 'a', repo: '', paths: ['Assets/B.cs'], staged: true })

  await view.type({ label: 'Commit message' }, 'Fix the menu')
  await view.press({ text: 'Commit · 1' })
  await view.settled()
  assert.deepEqual(calls.find((c) => c.name === 'git.commit')?.input, { workspaceId: 'a', repo: '', message: 'Fix the menu', all: false })
  assert.equal(view.find({ type: 'Callout' })?.text, 'Done Committed abc1234')

  await view.press({ text: 'Discard all' })
  await view.settled()
  assert.equal(calls.some((c) => c.name === 'git.discard'), false)
  assert.ok(view.find({ label: 'Discard changes in 2 files?' }))
  await view.press({ text: 'Discard' })
  await view.settled()
  assert.deepEqual(calls.find((c) => c.name === 'git.discard')?.input.files, status.unstaged)

  await view.press({ label: 'Push' })
  await view.settled()
  assert.deepEqual(calls.find((c) => c.name === 'git.sync')?.input, { workspaceId: 'a', repo: '', action: 'push' })

  await view.press({ text: 'History' })
  await view.settled()
  assert.ok(calls.some((c) => c.name === 'git.log'))
  await view.expand(TREE, `c:${'a'.repeat(40)}`)
  await view.settled()
  assert.ok(calls.some((c) => c.name === 'git.commitFiles'))
  await view.selectItem(TREE, `f:${'a'.repeat(40)}:Assets/A.cs`)
  await view.settled()
  assert.equal(calls.filter((c) => c.name === 'git.diff').at(-1)?.input.sha, 'a'.repeat(40))
  } finally {
    await view.unmount()
  }
})
