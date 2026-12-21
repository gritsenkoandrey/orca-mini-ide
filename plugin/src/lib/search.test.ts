import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { findInLine, PREVIEW_MAX, previewOf, searchFiles, type TextQuery } from './search'

const q = (text: string, caseSensitive = false, wholeWord = false): TextQuery => ({ text, caseSensitive, wholeWord })

test('literal text: special characters are not patterns', () => {
  assert.deepEqual(findInLine('    player.Stop();', q('player.Stop()')), [4])
  assert.deepEqual(findInLine('a.*b a.*b', q('.*')), [1, 6])
  assert.deepEqual(findInLine('[x] (y)', q('(y)')), [4])
})

test('case and whole word', () => {
  assert.deepEqual(findInLine('Stop stop STOP', q('stop')), [0, 5, 10])
  assert.deepEqual(findInLine('Stop stop STOP', q('stop', true)), [5])
  assert.deepEqual(findInLine('Stop StopAll _Stop Stop()', q('Stop', true, true)), [0, 19])
  // Whole word only checks edges that are word characters: Stop() still matches as "Stop()".
  assert.deepEqual(findInLine('x.Stop();', q('Stop()', true, true)), [2])
  assert.deepEqual(findInLine('Игрок игрокА', q('игрок', false, true)), [0])
})

test('previews keep the match visible', () => {
  assert.equal(previewOf('        void Stop()   ', 13), 'void Stop()')
  const long = `${'x'.repeat(300)} target ${'y'.repeat(300)}`
  const preview = previewOf(long, 301)
  assert.ok(preview.includes('target'))
  assert.ok(preview.length <= PREVIEW_MAX + 2)
  assert.ok(preview.startsWith('…') && preview.endsWith('…'))
})

test('searches files in order, counts all matches, keeps the first ones, skips missing files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mini-ide-search-'))
  try {
    await fs.mkdir(path.join(root, 'Папка с пробелом'))
    await fs.writeFile(path.join(root, 'a.cs'), '\uFEFFvoid Stop()\r\n{\r\n  Stop(); Stop();\r\n}')
    await fs.writeFile(path.join(root, 'Папка с пробелом', 'b.cs'), 'nothing here\nplayer.Stop();\n')
    const files = ['a.cs', 'Папка с пробелом/b.cs', 'gone.cs']
    const all = await searchFiles(root, files, q('Stop('), { limit: 10 })
    assert.deepEqual(
      all.matches.map((m) => `${m.path}:${m.line}:${m.column}`),
      ['a.cs:1:6', 'a.cs:3:3', 'a.cs:3:11', 'Папка с пробелом/b.cs:2:8']
    )
    assert.equal(all.matchCount, 4)
    assert.equal(all.fileCount, 2)
    assert.equal(all.searched, 2)
    assert.equal(all.skipped, 1)

    const first = await searchFiles(root, files, q('Stop('), { limit: 2 })
    assert.equal(first.matches.length, 2)
    assert.equal(first.matchCount, 4)

    const controller = new AbortController()
    controller.abort()
    let code = 'none'
    await searchFiles(root, files, q('Stop'), { limit: 5, signal: controller.signal }).catch((e) => (code = e.code))
    assert.equal(code, 'cancelled')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
