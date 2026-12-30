import { test, assert } from 'orca/testing'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { run } from './exec'
import * as cp from './checkpoints'

function ok<T>(r: T | { error: string }): T {
  if (r && typeof r === 'object' && 'error' in r) throw Error(r.error)
  return r as T
}

for (const crlf of ['false', 'true']) {
  test(`a checkpoint brings back edits, deletions and new files, and leaves Git alone (autocrlf ${crlf})`, async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-check-'))
    const git = async (...args: string[]) => (await run('git', args, { cwd })).stdout
    const put = (name: string, text: string) => fs.writeFile(path.join(cwd, name), crlf === 'true' ? text.replace(/\n/g, '\r\n') : text)
    const get = async (name: string) => (await fs.readFile(path.join(cwd, name), 'utf8')).replace(/\r\n/g, '\n')
    const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n') + '\n'
    try {
      await git('init', '-q')
      for (const [k, v] of [['user.name', 'T'], ['user.email', 't@example.com'], ['core.autocrlf', crlf]]) await git('config', k, v)
      assert.deepEqual(ok(await cp.compare(cwd, null)).files, [])
      await put('a.cs', long)
      await put('gone.cs', 'old\n')
      await put('.gitignore', 'Library/\n')
      await git('add', '.')
      await git('commit', '-qm', 'one')
      await put('a.cs', long.replace('line 3\n', 'mine\n'))
      await put('моё [x].cs', 'untracked\n')
      const status = await git('status', '--porcelain')
      const { id } = ok(await cp.createCheckpoint(cwd, '  before\nthe agent '))
      assert.equal(await git('status', '--porcelain'), status)
      assert.deepEqual(ok(await cp.listCheckpoints(cwd)).map((c) => [c.id, c.label, c.auto]), [[id, 'before the agent', false]])
      assert.equal(ok(await cp.createCheckpoint(cwd, 'same', true)).id, id)

      // What an agent might do.
      await put('a.cs', long.replace('line 3\n', 'mine\n').replace('line 10\n', '').replace('line 30\n', 'agent\n'))
      await put('моё [x].cs', 'changed\n')
      await fs.rm(path.join(cwd, 'gone.cs'))
      await put('fresh.cs', 'new\n')
      await fs.mkdir(path.join(cwd, 'Library'))
      await put('Library/skip.cs', 'x')
      const { files } = ok(await cp.compare(cwd, id))
      assert.deepEqual(files.map((f) => [f.path, f.kind, f.added, f.removed]).sort(), [['a.cs', 'M', 1, 2], ['fresh.cs', 'A', 1, 0], ['gone.cs', 'D', 0, 1], ['моё [x].cs', 'M', 1, 1]].sort())

      const { hunks } = ok(await cp.compareFile(cwd, id, 'a.cs'))
      assert.equal(hunks.length, 2)
      ok(await cp.undoHunk(cwd, id, 'a.cs', hunks[1]))
      assert.equal(await get('a.cs'), long.replace('line 3\n', 'mine\n').replace('line 10\n', ''))
      assert.ok('error' in (await cp.undoHunk(cwd, id, 'a.cs', hunks[1])))
      assert.equal(ok(await cp.compareFile(cwd, id, 'fresh.cs')).hunks.length, 1)

      assert.deepEqual(ok(await cp.restoreFiles(cwd, id, files.map((f) => f.path))), { restored: 3, deleted: 1 })
      assert.equal(await get('a.cs'), long.replace('line 3\n', 'mine\n'))
      assert.equal(await get('моё [x].cs'), 'untracked\n')
      assert.equal(await get('gone.cs'), 'old\n')
      assert.deepEqual(ok(await cp.compare(cwd, id)).files, [])
      assert.equal(await git('status', '--porcelain'), status)

      // The restore itself can be taken back.
      const auto = ok(await cp.listCheckpoints(cwd))[0]
      assert.equal(auto.auto, true)
      ok(await cp.restoreFiles(cwd, auto.id, ['fresh.cs']))
      assert.equal(await get('fresh.cs'), 'new\n')
      ok(await cp.deleteCheckpoint(cwd, id))
      assert.ok('error' in (await cp.compare(cwd, id)))
    } finally {
      await fs.rm(cwd, { recursive: true, force: true })
    }
  })
}
