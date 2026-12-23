import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { decodeChanges, encodeChanges, type Change } from './changes'
import { parseConfig } from './config'
import { locate, runFile } from './exec'
import { classify, gitStatus, lineMarks, nestedRepos, parseNumstatZ, parsePorcelainZ, repoOf, scriptChanges, toChanges, withLineCounts } from './git'

test('parses porcelain -z, renames carry the old path after the new one', () => {
  const out = ' M a.cs\0R  new name.cs\0old name.cs\0?? Папка/новый.cs\0UU c.cs\0'
  assert.deepEqual(parsePorcelainZ(out), [
    { x: ' ', y: 'M', path: 'a.cs' },
    { x: 'R', y: ' ', path: 'new name.cs', from: 'old name.cs' },
    { x: '?', y: '?', path: 'Папка/новый.cs' },
    { x: 'U', y: 'U', path: 'c.cs' }
  ])
})

test('one letter per XY pair', () => {
  const cases: [string, string][] = [
    [' M', 'M'], ['M ', 'M'], ['MM', 'M'], ['T ', 'M'], ['A ', 'A'], ['AM', 'A'], ['AD', 'D'],
    ['D ', 'D'], [' D', 'D'], ['R ', 'R'], ['RM', 'R'], ['RD', 'D'], ['C ', 'A'], ['??', 'U'],
    ['UU', '!'], ['AA', '!'], ['DD', '!'], ['AU', '!'], ['UD', '!'], ['UA', '!'], ['DU', '!']
  ]
  for (const [xy, kind] of cases) assert.equal(classify(xy[0], xy[1]), kind, xy)
})

test('a path is counted once; the project prefix is stripped and others dropped', () => {
  const entries = parsePorcelainZ('MM Game/a.cs\0D  Game/b.cs\0?? Game/b.cs\0 M Other/x.cs\0R  Game/n.cs\0Other/o.cs\0')
  const changes = toChanges(entries, 'Game/')
  assert.deepEqual(changes, [
    { path: 'a.cs', kind: 'M', deleted: false },
    { path: 'b.cs', kind: 'U', deleted: false },
    { path: 'n.cs', kind: 'R', deleted: false, oldPath: null }
  ])
})

test('only scripts outside excluded folders; a rename counts if either side is a script', () => {
  const changes: Change[] = [
    { path: 'Assets/a.cs', kind: 'M', deleted: false },
    { path: 'Assets/a.cs.meta', kind: 'M', deleted: false },
    { path: 'Assets/Main.unity', kind: 'M', deleted: false },
    { path: 'Library/x.cs', kind: 'U', deleted: false },
    { path: 'Assets/b.txt', kind: 'R', deleted: false, oldPath: 'Assets/b.cs' }
  ]
  assert.deepEqual(
    scriptChanges(changes, parseConfig({})).map((c) => c.path),
    ['Assets/a.cs', 'Assets/b.txt']
  )
})

test('changes survive the trip to the panel', () => {
  const changes: Change[] = [
    { path: 'Assets/Скрипты/Меню игры.cs', kind: 'R', deleted: false, oldPath: 'Assets/Old.cs' },
    { path: 'Assets/Gone.cs', kind: 'D', deleted: true, added: 0, removed: 4 }
  ]
  assert.deepEqual(decodeChanges(encodeChanges(changes)), changes)
  assert.deepEqual(decodeChanges(''), [])
})

test('numstat -z: plain, renamed and binary files', () => {
  const counts = parseNumstatZ('3\t1\tЯ a.cs\0-\t-\tb.png\x000\t2\t\0old.cs\0new.cs\x005\t0\tc.cs\0')
  assert.deepEqual([...counts], [['Я a.cs', { added: 3, removed: 1 }], ['new.cs', { added: 0, removed: 2 }], ['c.cs', { added: 5, removed: 0 }]])
})

async function git(cwd: string, ...args: string[]): Promise<void> {
  const file = await locate('git')
  if (!file) throw new Error('git missing')
  const result = await runFile(
    file,
    ['-c', 'user.name=Mini IDE test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { cwd }
  )
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`)
}

async function write(root: string, rel: string, text: string): Promise<void> {
  const full = path.join(root, ...rel.split('/'))
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, text)
}

test('a real repository: every kind of change, in a project inside the repository', async () => {
  if (!(await locate('git'))) return // git is optional; the parser tests above still run
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-git-'))
  const project = path.join(base, 'Unity проект')
  try {
    await git(base, 'init', '-q', '-b', 'main')
    await write(base, 'README.md', 'outside the project')
    for (const rel of ['Assets/Player.cs', 'Assets/UI/Player.cs', 'Assets/Old.cs', 'Assets/Gone.cs', 'Assets/Main.unity']) {
      await write(project, rel, `// ${rel}\n`)
    }
    await git(base, 'add', '-A')
    await git(base, 'commit', '-q', '-m', 'init')

    await write(project, 'Assets/Player.cs', '// changed on disk\n')
    await write(project, 'Assets/UI/Player.cs', '// staged\n')
    await git(project, 'add', 'Assets/UI/Player.cs')
    await write(project, 'Assets/UI/Player.cs', '// staged, then changed again\n')
    await git(project, 'mv', 'Assets/Old.cs', 'Assets/Renamed.cs')
    await fs.rm(path.join(project, 'Assets', 'Gone.cs'))
    await write(project, 'Assets/Новая папка/Новый скрипт.cs', '// untracked\n')
    await write(project, 'Assets/Main.unity', 'scene changed')
    await write(base, 'README.md', 'changed outside the project')

    const result = await gitStatus(project)
    assert.equal(result.status, 'ok')
    if (result.status !== 'ok') return
    const scripts = scriptChanges(result.changes, parseConfig({}))
    const byPath = Object.fromEntries(scripts.map((c) => [c.path, c]))
    assert.deepEqual(Object.keys(byPath).sort(), [
      'Assets/Gone.cs',
      'Assets/Player.cs',
      'Assets/Renamed.cs',
      'Assets/UI/Player.cs',
      'Assets/Новая папка/Новый скрипт.cs'
    ])
    assert.equal(byPath['Assets/UI/Player.cs'].kind, 'M')
    assert.equal(byPath['Assets/Gone.cs'].deleted, true)
    assert.equal(byPath['Assets/Renamed.cs'].kind, 'R')
    assert.equal(byPath['Assets/Renamed.cs'].oldPath, 'Assets/Old.cs')
    assert.equal(byPath['Assets/Новая папка/Новый скрипт.cs'].kind, 'U')
    const counted = Object.fromEntries((await withLineCounts(project, scripts)).map((c) => [c.path, [c.added, c.removed]]))
    assert.deepEqual(counted, {
      'Assets/Gone.cs': [0, 1],
      'Assets/Player.cs': [1, 1],
      'Assets/Renamed.cs': [0, 0],
      'Assets/UI/Player.cs': [1, 1],
      'Assets/Новая папка/Новый скрипт.cs': [1, 0]
    })
    // The scene counts as a change, the README outside the project does not.
    assert.equal(result.changes.length, 6)

    // After a commit, nothing is left.
    await git(base, 'add', '-A')
    await git(base, 'commit', '-q', '-m', 'all')
    const after = await gitStatus(project)
    assert.deepEqual(after.status === 'ok' ? after.changes : after, [])
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('a folder outside any repository is not-repo', async () => {
  if (!(await locate('git'))) return
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-nogit-'))
  try {
    const result = await gitStatus(base)
    assert.equal(result.status, 'not-repo')
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('line marks of one file: changed, untracked, ignored, no commits yet, no repository', async () => {
  if (!(await locate('git'))) return
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-marks-'))
  try {
    await git(base, 'init', '-q', '-b', 'main')
    await write(base, 'Assets/A.cs', 'a\nb\n')
    await git(base, 'add', '-A')
    // Tracked but nothing committed: everything is new.
    assert.deepEqual((await lineMarks(base, 'Assets/A.cs', 2)).added, [1, 2])
    await git(base, 'commit', '-q', '-m', 'init')
    assert.deepEqual(await lineMarks(base, 'Assets/A.cs', 2), { added: [], modified: [], deleted: [] })

    await write(base, 'Assets/A.cs', 'top\na\nB\n')
    assert.deepEqual(await lineMarks(base, 'Assets/A.cs', 3), { added: [1], modified: [3], deleted: [] })

    await write(base, '.gitignore', 'Library/\n')
    await write(base, 'Library/Cache.cs', 'x\n')
    await write(base, 'Assets/Новый.cs', 'x\ny\n')
    assert.deepEqual((await lineMarks(base, 'Assets/Новый.cs', 2)).added, [1, 2])
    assert.deepEqual(await lineMarks(base, 'Library/Cache.cs', 1), { added: [], modified: [], deleted: [] })
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-marks-nogit-'))
  try {
    await write(outside, 'A.cs', 'x\n')
    assert.deepEqual(await lineMarks(outside, 'A.cs', 1), { added: [], modified: [], deleted: [] })
  } finally {
    await fs.rm(outside, { recursive: true, force: true })
  }
})

test('a repository one folder down: changes, line marks and file paths from the opened folder', async () => {
  if (!(await locate('git'))) return
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-nested-'))
  const repo = path.join(base, 'game')
  try {
    await write(base, 'GDD.md', 'docs next to the Unity project\n')
    await fs.mkdir(repo, { recursive: true })
    await git(repo, 'init', '-q', '-b', 'main')
    await write(repo, 'Assets/A.cs', 'a\nb\n')
    await write(repo, 'Library/Cache.cs', 'x\n')
    await git(repo, 'add', 'Assets')
    await git(repo, 'commit', '-q', '-m', 'init')
    await write(repo, 'Assets/A.cs', 'a\nB\n')
    await write(repo, 'Assets/New.cs', 'n\n')

    assert.deepEqual(await nestedRepos(base), ['game'])
    assert.deepEqual(await repoOf(base, 'game/Assets/A.cs'), { cwd: repo, path: 'Assets/A.cs' })
    assert.deepEqual(await repoOf(base, 'GDD.md'), { cwd: base, path: 'GDD.md' })
    const result = await gitStatus(base)
    assert.equal(result.status, 'ok')
    if (result.status !== 'ok') return
    const scripts = scriptChanges(result.changes, parseConfig({}))
    assert.deepEqual(scripts.map((c) => `${c.kind} ${c.path}`).sort(), ['M game/Assets/A.cs', 'U game/Assets/New.cs'])
    assert.deepEqual((await withLineCounts(base, scripts)).map((c) => `${c.path} +${c.added} -${c.removed}`).sort(), ['game/Assets/A.cs +1 -1', 'game/Assets/New.cs +1 -0'])
    assert.deepEqual(await lineMarks(base, 'game/Assets/A.cs', 2), { added: [], modified: [2], deleted: [] })
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})
