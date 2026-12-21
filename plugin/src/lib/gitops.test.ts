import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { locate, runFile } from './exec'
import {
  commit,
  commitDiff,
  commitFiles,
  discard,
  log,
  parseBranchHeader,
  parseLog,
  parseNameStatus,
  parseStatus,
  repoStatus,
  safePath,
  stage,
  sync,
  unstage,
  workDiff
} from './gitops'

test('branch header: tracking, ahead and behind, gone, initial, detached', () => {
  assert.deepEqual(parseBranchHeader('## main...origin/main [ahead 2, behind 1]'), {
    branch: 'main',
    upstream: 'origin/main',
    ahead: 2,
    behind: 1,
    initial: false,
    gone: false
  })
  assert.equal(parseBranchHeader('## main').upstream, null)
  assert.equal(parseBranchHeader('## feature/x...origin/feature/x [gone]').gone, true)
  assert.equal(parseBranchHeader('## feature/x...origin/feature/x [gone]').branch, 'feature/x')
  const initial = parseBranchHeader('## No commits yet on main')
  assert.equal(initial.initial, true)
  assert.equal(initial.branch, 'main')
  assert.equal(parseBranchHeader('## HEAD (no branch)').branch, null)
})

test('status splits staged and unstaged sides', () => {
  const out = ['## main...origin/main [ahead 1]', 'M  a.cs', ' M b.cs', 'MM c.cs', '?? d.cs', 'A  e.cs', 'R  new.cs', 'old.cs', 'UU f.cs', ' D g.cs', ''].join('\0')
  const s = parseStatus(out)
  assert.equal(s.ahead, 1)
  assert.deepEqual(
    s.staged.map((f) => `${f.kind} ${f.path}`),
    ['M a.cs', 'M c.cs', 'A e.cs', 'R new.cs']
  )
  assert.equal(s.staged[3].from, 'old.cs')
  assert.deepEqual(
    s.unstaged.map((f) => `${f.kind} ${f.path}`),
    ['M b.cs', 'M c.cs', 'U d.cs', '! f.cs', 'D g.cs']
  )
})

test('log and name-status parsing', () => {
  const u = '\x1f'
  const r = '\x1e'
  const out = `abc123${u}abc${u}Dev${u}1700000000${u}HEAD -> main, origin/main, tag: v1${u}Fix: a, b${r}\ndef456${u}def${u}Dev${u}1690000000${u}${u}First${r}\n`
  const commits = parseLog(out)
  assert.equal(commits.length, 2)
  assert.deepEqual(commits[0].refs, ['main', 'origin/main', 'tag: v1'])
  assert.equal(commits[0].subject, 'Fix: a, b')
  assert.equal(commits[0].at, 1700000000000)
  assert.deepEqual(commits[1].refs, [])
  const files = parseNameStatus('\nM\0a.cs\0R087\0old.cs\0new.cs\0A\0b.cs\0D\0c.cs\0')
  assert.deepEqual(
    files.map((f) => `${f.kind} ${f.path}${f.from ? ` <- ${f.from}` : ''}`),
    ['M a.cs', 'R new.cs <- old.cs', 'A b.cs', 'D c.cs']
  )
})

test('paths outside the repository are refused', () => {
  assert.equal(safePath('Assets/a.cs'), true)
  assert.equal(safePath('../a.cs'), false)
  assert.equal(safePath('Assets/../../a.cs'), false)
  assert.equal(safePath('C:/x.cs'), false)
  assert.equal(safePath('/etc/x'), false)
  assert.equal(safePath(''), false)
})

async function gitIn(cwd: string, ...args: string[]): Promise<string> {
  const file = await locate('git')
  if (!file) throw new Error('no git')
  const r = await runFile(file, args, { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

/** A repository with its own test identity, so the person's git config is never needed or used. */
async function makeRepo(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  await gitIn(dir, 'init', '-q', '-b', 'main')
  await gitIn(dir, 'config', 'user.name', 'Mini IDE test')
  await gitIn(dir, 'config', 'user.email', 'test@example.invalid')
  await gitIn(dir, 'config', 'commit.gpgsign', 'false')
  await gitIn(dir, 'config', 'core.autocrlf', 'false')
}

test('stage, unstage, commit, history, diffs and discard in a real repository', async () => {
  if (!(await locate('git'))) return
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-gitops-'))
  try {
    const repo = path.join(base, 'repo')
    await makeRepo(repo)
    await fs.writeFile(path.join(repo, 'a.cs'), 'class A {}\n')
    // Before the first commit: staging and unstaging work without HEAD.
    assert.deepEqual(await stage(repo, ['a.cs']), { ok: true })
    let s = await repoStatus(repo)
    assert.ok(!('error' in s))
    if ('error' in s) return
    assert.equal(s.initial, true)
    assert.deepEqual(s.staged.map((f) => f.path), ['a.cs'])
    assert.deepEqual(await unstage(repo, ['a.cs']), { ok: true })
    s = (await repoStatus(repo)) as Exclude<typeof s, { error: string }>
    assert.deepEqual(s.unstaged.map((f) => `${f.kind} ${f.path}`), ['U a.cs'])
    assert.equal((await log(repo, 0, 10) as unknown[]).length, 0)

    assert.deepEqual(await commit(repo, '   ', true), { ok: false, reason: 'Write a commit message first' })
    const first = await commit(repo, 'First commit\n\nWith a body', true)
    assert.equal(first.ok, true)
    assert.ok(first.short && first.short.length >= 4)

    await fs.writeFile(path.join(repo, 'a.cs'), 'class A { int x; }\n')
    await fs.writeFile(path.join(repo, 'b.cs'), 'class B {}\n')
    assert.deepEqual(await commit(repo, 'nothing staged', false), { ok: false, reason: 'Nothing to commit' })
    const diff = await workDiff(repo, { path: 'a.cs', kind: 'M' }, false)
    assert.ok(!('error' in diff) && diff.text.includes('+class A { int x; }'))
    const untracked = await workDiff(repo, { path: 'b.cs', kind: 'U' }, false)
    assert.ok(!('error' in untracked) && untracked.text.includes('+class B {}'))

    assert.deepEqual(await stage(repo, ['a.cs']), { ok: true })
    const staged = await workDiff(repo, { path: 'a.cs', kind: 'M' }, true)
    assert.ok(!('error' in staged) && staged.text.includes('-class A {}'))
    assert.equal((await commit(repo, 'Second', false)).ok, true)

    const history = await log(repo, 0, 10)
    assert.ok(Array.isArray(history))
    if (!Array.isArray(history)) return
    assert.deepEqual(history.map((c) => c.subject), ['Second', 'First commit'])
    assert.deepEqual(history[0].refs, ['main'])
    const files = await commitFiles(repo, history[0].sha)
    assert.deepEqual(files, [{ path: 'a.cs', kind: 'M' }])
    const firstFiles = await commitFiles(repo, history[1].sha)
    assert.deepEqual(firstFiles, [{ path: 'a.cs', kind: 'A' }])
    const shown = await commitDiff(repo, history[0].sha, 'a.cs')
    assert.ok(!('error' in shown) && shown.text.includes('+class A { int x; }'))
    assert.ok('error' in (await commitDiff(repo, 'not-a-sha', 'a.cs')))
    assert.equal((await log(repo, 1, 10) as unknown[]).length, 1)

    // Discard: a tracked change goes back, an untracked file is deleted, nothing else moves.
    await fs.writeFile(path.join(repo, 'a.cs'), 'broken\n')
    assert.deepEqual(await discard(repo, [{ path: 'a.cs', kind: 'M' }, { path: 'b.cs', kind: 'U' }]), { ok: true })
    assert.equal(await fs.readFile(path.join(repo, 'a.cs'), 'utf8'), 'class A { int x; }\n')
    await assert.rejects(fs.stat(path.join(repo, 'b.cs')))
    assert.deepEqual(await discard(repo, [{ path: '../outside.cs', kind: 'U' }]), { ok: false, reason: 'Bad file path' })
    s = (await repoStatus(repo)) as Exclude<typeof s, { error: string }>
    assert.equal(s.staged.length + s.unstaged.length, 0)
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('push, fetch and pull against a local remote', async () => {
  if (!(await locate('git'))) return
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-gitsync-'))
  try {
    const remote = path.join(base, 'remote.git')
    await fs.mkdir(remote)
    await gitIn(remote, 'init', '-q', '--bare', '-b', 'main')
    const one = path.join(base, 'one')
    await makeRepo(one)
    assert.deepEqual(await sync(one, 'push'), { ok: false, reason: 'This repository has no remote' })
    await gitIn(one, 'remote', 'add', 'origin', remote)
    await fs.writeFile(path.join(one, 'a.cs'), 'class A {}\n')
    assert.equal((await commit(one, 'First', true)).ok, true)
    // No upstream yet: pull refuses, push sets it.
    assert.equal((await sync(one, 'pull')).ok, false)
    assert.deepEqual(await sync(one, 'push'), { ok: true })
    let s = await repoStatus(one)
    assert.ok(!('error' in s) && s.upstream === 'origin/main' && s.ahead === 0)

    const two = path.join(base, 'two')
    await gitIn(base, 'clone', '-q', remote, two)
    await gitIn(two, 'config', 'user.name', 'Mini IDE test')
    await gitIn(two, 'config', 'user.email', 'test@example.invalid')
    await gitIn(two, 'config', 'commit.gpgsign', 'false')
    await fs.writeFile(path.join(two, 'b.cs'), 'class B {}\n')
    assert.equal((await commit(two, 'Second', true)).ok, true)
    assert.deepEqual(await sync(two, 'push'), { ok: true })

    assert.deepEqual(await sync(one, 'fetch'), { ok: true })
    s = await repoStatus(one)
    assert.ok(!('error' in s) && s.behind === 1)
    assert.deepEqual(await sync(one, 'pull'), { ok: true })
    assert.equal(await fs.readFile(path.join(one, 'b.cs'), 'utf8'), 'class B {}\n')
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})
