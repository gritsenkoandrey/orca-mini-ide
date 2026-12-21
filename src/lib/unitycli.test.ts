import { assert, test } from 'orca/testing'
import { actionArgs, cliFailure, editorState, instanceFor, parseConsole, parseInstances } from './unitycli'

test('Editors from unity status, and the one of an opened folder', () => {
  const json = JSON.stringify({
    data: {
      instances: [
        { port: 7800, projectPath: 'D:\\Work\\Game\\game', state: 'ready', editorVersion: '6000.0.1f1', pid: 1 },
        { port: 7801, projectPath: 'D:\\Other', state: 'ready', editorVersion: '6000.0.1f1', pid: 2 }
      ]
    }
  })
  const list = parseInstances(json)
  assert.equal(list.length, 2)
  assert.deepEqual(instanceFor(list, 'D:\\Work\\Game'), { instance: list[0], folder: 'game' })
  assert.equal(instanceFor(list, 'D:\\Nothing'), null)
  assert.deepEqual(parseInstances('not json'), [])
})

test('editor state from editor status and console status', () => {
  const s = editorState(
    JSON.stringify({ status: 'ready', compiling: false, playMode: 'playing' }),
    JSON.stringify({ groundTruth: { compilationFailed: true, consoleErrors: 2, consoleWarnings: 5 } })
  )
  assert.deepEqual(s, { status: 'ready', playMode: 'playing', compiling: false, compilationFailed: true, errors: 2, warnings: 5 })
  assert.equal(editorState('oops', null), null)
})

test('console entries: levels, project locations, repeats folded', () => {
  const json = JSON.stringify({
    cursor: 9,
    session: 's',
    entries: [
      { seq: 1, level: 'Error', message: 'Assets\\A.cs(12,5): error CS1002: ; expected' },
      { seq: 2, level: 'Exception', message: 'NullReferenceException', stackTrace: 'B.Go () (at Library/X.cs:3)\nB.Update () (at Assets/B.cs:40)' },
      { seq: 3, level: 'Log', message: 'hello' },
      { seq: 4, level: 'Log', message: 'hello' },
      { seq: 5, level: 'Warning', message: 'careful' }
    ]
  })
  const r = parseConsole(json, 'game')
  assert.equal(r.cursor, 9)
  assert.deepEqual(
    r.entries.map((e) => [e.level, e.path, e.line, e.count]),
    [
      ['error', 'game/Assets/A.cs', 12, 1],
      ['error', 'game/Assets/B.cs', 40, 1],
      ['log', null, 0, 2],
      ['warn', null, 0, 1]
    ]
  )
})

test('actions and failures', () => {
  assert.deepEqual(actionArgs('play'), ['editor.playmode', 'start'])
  assert.deepEqual(actionArgs('recompile'), ['script', 'recompile'])
  assert.equal(cliFailure(JSON.stringify({ success: false, errors: [{ code: 'X', message: 'No editor' }] }), ''), 'No editor')
  assert.equal(cliFailure('', 'boom\nmore'), 'boom')
})

test('the Unity panel shows the focused project when Unity has it, else a picked or the first one', async () => {
  const { pickProject } = await import('./unitycli')
  const list = [{ workspaceId: 'game' }, { workspaceId: 'other' }]
  assert.equal(pickProject('game', list, ''), 'game')
  assert.equal(pickProject('ide', list, 'other'), 'other')
  assert.equal(pickProject('ide', list, ''), 'game')
  assert.equal(pickProject('ide', [], ''), 'ide')
})
