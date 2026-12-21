import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { childEnv, findExecutable, runFile } from './exec'

test('findExecutable skips the current directory, as Orca.exe sits in the worker cwd', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-exec-'))
  const cwd = path.join(base, 'install')
  const bin = path.join(base, 'bin')
  try {
    await fs.mkdir(cwd)
    await fs.mkdir(bin)
    await fs.writeFile(path.join(cwd, 'tool.exe'), '')
    await fs.writeFile(path.join(bin, 'tool.exe'), '')
    const pathEnv = [cwd, 'relative-dir', bin].join(path.delimiter)
    assert.equal(await findExecutable('tool', { pathEnv, cwd, exts: ['.exe'] }), path.join(bin, 'tool.exe'))
    assert.equal(await findExecutable('absent', { pathEnv, cwd, exts: ['.exe'] }), null)
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('childEnv drops ELECTRON_RUN_AS_NODE and keeps the rest', () => {
  const env = childEnv({ PATH: 'x', ELECTRON_RUN_AS_NODE: '1', ORCA_USER_DATA_PATH: 'y' })
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
  assert.equal(env.PATH, 'x')
  assert.equal(env.ORCA_USER_DATA_PATH, 'y')
})

test('runFile passes arguments without a shell', async () => {
  const tricky = 'a b & echo "c" | д'
  const result = await runFile(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', tricky])
  assert.equal(result.code, 0)
  assert.equal(result.stdout, tricky)
})

test('runFile reports an abort', async () => {
  const controller = new AbortController()
  const pending = runFile(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { signal: controller.signal })
  setTimeout(() => controller.abort(), 50)
  const result = await pending
  assert.equal(result.code, 'ABORT_ERR')
})
