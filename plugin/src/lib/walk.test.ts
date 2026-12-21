import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { parseConfig } from './config'
import { walkScripts } from './walk'

async function write(root: string, rel: string, text = ''): Promise<void> {
  const full = path.join(root, ...rel.split('/'))
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, text)
}

async function fixture(): Promise<{ base: string; root: string }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-walk-'))
  const root = path.join(base, 'Unity проект')
  for (const rel of [
    'Assets/Scripts/Character/Player.cs',
    'Assets/Scripts/Character/Player.cs.meta',
    'Assets/Scripts/UI/Player.cs',
    'Assets/Скрипты/Меню игры.cs',
    'Assets/Scenes/Main.unity',
    'Library/Cache.cs',
    'Temp/Gen.cs',
    'Packages/Local/Runtime/Lib.cs',
    'Assets/Plugins/obj/Skip.cs'
  ]) {
    await write(root, rel)
  }
  await write(base, 'outside/Secret.cs')
  return { base, root }
}

test('lists scripts only, skipping .meta and excluded folders at any depth', async () => {
  const { base, root } = await fixture()
  try {
    const result = await walkScripts(root, parseConfig({}))
    assert.deepEqual(result.files.sort(), [
      'Assets/Scripts/Character/Player.cs',
      'Assets/Scripts/UI/Player.cs',
      'Assets/Скрипты/Меню игры.cs',
      'Packages/Local/Runtime/Lib.cs'
    ])
    assert.equal(result.truncated, false)
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('follows a junction inside the project, never one that leads out', async () => {
  const { base, root } = await fixture()
  try {
    await fs.symlink(path.join(base, 'outside'), path.join(root, 'Assets', 'Out'), 'junction')
    await fs.symlink(path.join(root, 'Packages', 'Local'), path.join(root, 'Assets', 'LocalLink'), 'junction')
    const files = (await walkScripts(root, parseConfig({}))).files
    assert.ok(!files.some((f) => f.includes('Secret')))
    assert.ok(files.includes('Assets/LocalLink/Runtime/Lib.cs'))
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})

test('custom extensions, a limit, and cancellation', async () => {
  const { base, root } = await fixture()
  try {
    const unity = await walkScripts(root, parseConfig({ filesCSharp: false, scriptExtensions: '.unity' }))
    assert.deepEqual(unity.files, ['Assets/Scenes/Main.unity'])

    const limited = await walkScripts(root, parseConfig({}), { limit: 2 })
    assert.equal(limited.files.length, 2)
    assert.equal(limited.truncated, true)

    const controller = new AbortController()
    controller.abort()
    let code = 'none'
    await walkScripts(root, parseConfig({}), { signal: controller.signal }).catch((e) => (code = e.code))
    assert.equal(code, 'cancelled')
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
})
