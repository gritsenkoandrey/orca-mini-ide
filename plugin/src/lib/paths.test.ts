import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { isInside, normalizeRoot, resolveInside, toPosix, toRelative } from './paths'

/** The `code` a promise rejects with; 'resolved' when it does not reject. */
async function failureCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return String((error as { code?: string }).code)
  }
}

async function tempProject(): Promise<{ base: string; root: string; outside: string }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-paths-'))
  // A root with a space and Cyrillic, as in the acceptance criteria.
  const root = path.join(base, 'Мой проект')
  const outside = path.join(base, 'secret')
  await fs.mkdir(path.join(root, 'Assets', 'Скрипты'), { recursive: true })
  await fs.mkdir(outside)
  await fs.writeFile(path.join(root, 'Assets', 'Скрипты', 'Player.cs'), 'class Player {}')
  await fs.writeFile(path.join(outside, 'key.cs'), 'secret')
  return { base, root, outside }
}

test('toPosix and normalizeRoot accept both separators', () => {
  assert.equal(toPosix('Assets\\Scripts\\Player.cs'), 'Assets/Scripts/Player.cs')
  if (process.platform === 'win32') {
    assert.equal(normalizeRoot('D:/Unity/Work/'), 'D:\\Unity\\Work')
  }
})

test('isInside and toRelative stop at the root', () => {
  const root = path.resolve('/proj/game')
  assert.equal(isInside(root, path.join(root, 'Assets', 'a.cs')), true)
  assert.equal(isInside(root, root), true)
  assert.equal(isInside(root, path.resolve('/proj/game2/a.cs')), false)
  assert.equal(isInside(root, path.resolve('/proj/a.cs')), false)
  assert.equal(toRelative(root, path.join(root, 'Assets', 'a.cs')), 'Assets/a.cs')
  assert.equal(toRelative(root, path.resolve('/elsewhere')), null)
})

test('resolveInside follows real paths with spaces and Cyrillic', async () => {
  const { base, root } = await tempProject()
  try {
    const real = await resolveInside(root, 'Assets/Скрипты/Player.cs')
    assert.equal(await fs.readFile(real, 'utf8'), 'class Player {}')
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('resolveInside refuses .. and a junction that leads out', async () => {
  const { base, root, outside } = await tempProject()
  try {
    assert.equal(await failureCode(resolveInside(root, '../secret/key.cs')), 'outside_root')
    await fs.symlink(outside, path.join(root, 'Assets', 'link'), 'junction')
    assert.equal(await failureCode(resolveInside(root, 'Assets/link/key.cs')), 'outside_root')
    assert.equal(await failureCode(resolveInside(root, 'Assets/missing.cs')), 'ENOENT')
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})
