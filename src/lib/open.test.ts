import { assert, test } from 'orca/testing'
import type { RunResult } from './exec'
import { cliArgs, openAtLine, type OpenAtDeps } from './open'

const INPUT = { workspaceId: 'w', root: 'D:\\Мои проекты\\Unity game', path: 'Assets\\Скрипты\\Меню игры.cs', line: 41, column: 10 }

function deps(result: Partial<RunResult>): OpenAtDeps & { cli: string[][]; editor: string[] } {
  const cli: string[][] = []
  const editor: string[] = []
  return {
    cli,
    editor,
    runCli: async (args) => {
      cli.push(args)
      return { code: 0, stdout: '', stderr: '', ms: 1, ...result }
    },
    editorOpen: async (_id, path) => {
      editor.push(path)
      return true
    }
  }
}

test('CLI arguments: one per value, path with /, 1-based line and column, worktree by path', () => {
  assert.deepEqual(cliArgs(INPUT), [
    'file', 'open', 'Assets/Скрипты/Меню игры.cs', '--line', '41', '--column', '10',
    '--worktree', 'path:D:\\Мои проекты\\Unity game', '--focus', '--json'
  ])
  assert.deepEqual(cliArgs({ ...INPUT, line: 0, column: undefined }).slice(3, 6), ['--line', '1', '--worktree'])
})

test('the CLI alone opens at the line; editor.open is not called first', async () => {
  const d = deps({ stdout: JSON.stringify({ ok: true, result: { opened: true } }) })
  assert.deepEqual(await openAtLine(INPUT, d), { opened: true, positioned: true })
  assert.equal(d.cli.length, 1)
  assert.deepEqual(d.editor, [])
})

test('a failing or missing CLI still opens the file and says why the line was not selected', async () => {
  for (const [result, reason] of [
    [{ code: 'ENOENT' }, 'orca CLI not found on PATH'],
    [{ code: 1, stderr: 'renderer_unavailable: no window\nmore' }, 'renderer_unavailable: no window'],
    [{ stdout: JSON.stringify({ ok: false, error: { message: 'worktree not found' } }) }, 'worktree not found'],
    [{ stdout: 'not json' }, 'unexpected CLI answer']
  ] as const) {
    const d = deps(result as Partial<RunResult>)
    assert.deepEqual(await openAtLine(INPUT, d), { opened: true, positioned: false, reason })
    assert.deepEqual(d.editor, ['Assets/Скрипты/Меню игры.cs'])
  }
})

test('a cancelled open does nothing more', async () => {
  const d = deps({ code: 'ABORT_ERR' })
  assert.deepEqual(await openAtLine(INPUT, d), { opened: false, positioned: false, reason: 'cancelled' })
  assert.deepEqual(d.editor, [])
})
