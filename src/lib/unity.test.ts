import { assert, test } from 'orca/testing'
import { editorLogPath, logProject, projectFolder, metaGuid, parseEditorLog, relativeToRoot, scriptRefs, usesSummary } from './unity'

test('GUID from a .meta file and m_Script references in prefabs', () => {
  assert.equal(metaGuid('fileFormatVersion: 2\nguid: 0123456789abcdef0123456789abcdef\nMonoImporter:\n'), '0123456789abcdef0123456789abcdef')
  assert.equal(metaGuid('nothing'), null)
  const g = 'a'.repeat(32)
  const refs = scriptRefs(`  m_Script: {fileID: 11500000, guid: ${g}, type: 3}\n  m_Script: {fileID: 11500000, guid: ${g}, type: 3}\n  m_Script: {fileID: 0}\n`)
  assert.deepEqual([...refs], [[g, 2]])
  assert.equal(usesSummary([{ path: 'a.prefab', count: 1, kind: 'prefab' }, { path: 'b.prefab', count: 2, kind: 'prefab' }, { path: 'c.unity', count: 1, kind: 'scene' }]), '2 prefabs · 1 scene')
})

test('editor log: project, latest compile only, paths inside the project, exceptions with a project frame', () => {
  const log = [
    'COMMAND LINE ARGUMENTS:',
    'C:\\Unity\\Unity.exe',
    '-projectpath',
    'D:\\Work\\Game',
    '[ScriptCompilation] Requested script compilation because: old',
    'Assets\\Old.cs(1,1): error CS0001: stale',
    '[ScriptCompilation] Requested script compilation because: Assetdatabase observed changes',
    'Assets\\Scripts\\Player.cs(40,12): error CS0103: The name \'x\' does not exist in the current context',
    'Assets\\Scripts\\Player.cs(40,12): error CS0103: The name \'x\' does not exist in the current context',
    'D:\\Work\\Game\\Assets\\Enemy.cs(7,3): warning CS0168: The variable \'e\' is declared but never used',
    'D:\\Other\\X.cs(1,1): error CS0002: elsewhere',
    '*** Tundra build failed (1.00 seconds), 1 items updated',
    'NullReferenceException: Object reference not set to an instance of an object',
    'UnityEngine.Debug:Log (object)',
    'Player.Update () (at Assets/Scripts/Player.cs:55)',
    '',
    'Hello from Debug.Log',
    'Player:Start () (at Assets/Scripts/Player.cs:10)'
  ].join('\r\n')
  assert.equal(logProject(log), 'D:/Work/Game')
  const problems = parseEditorLog(log, 'D:\\Work\\Game')
  assert.deepEqual(
    problems.map((p) => `${p.severity} ${p.path}:${p.line}:${p.column} ${p.code} x${p.count}`),
    ['error Assets/Scripts/Player.cs:40:12 CS0103 x2', 'exception Assets/Scripts/Player.cs:55:1 NullReferenceException x1', 'warning Assets/Enemy.cs:7:3 CS0168 x1']
  )
  assert.equal(problems[1].message, 'NullReferenceException: Object reference not set to an instance of an object')
})

test('paths relative to the project root, and where the log lives', () => {
  assert.equal(relativeToRoot('Assets\\A.cs', 'D:/P'), 'Assets/A.cs')
  assert.equal(relativeToRoot('d:\\p\\Assets\\A.cs', 'D:\\P'), 'Assets/A.cs')
  assert.equal(relativeToRoot('E:\\Q\\A.cs', 'D:\\P'), null)
  assert.match(editorLogPath({ LOCALAPPDATA: 'C:\\L' }, 'win32', 'C:\\H'), /Unity[\\/]Editor[\\/]Editor\.log$/)
})

test('log path on each platform, without node: modules (the Reader frame loads this file)', () => {
  assert.equal(editorLogPath({ LOCALAPPDATA: 'C:\\L\\' }, 'win32', 'C:\\H'), 'C:\\L\\Unity\\Editor\\Editor.log')
  assert.equal(editorLogPath({}, 'win32', 'C:\\H'), 'C:\\H\\AppData\\Local\\Unity\\Editor\\Editor.log')
  assert.equal(editorLogPath({}, 'darwin', '/Users/u'), '/Users/u/Library/Logs/Unity/Editor.log')
  assert.equal(editorLogPath({}, 'linux', '/home/u/'), '/home/u/.config/unity3d/Editor.log')
})

test('the Unity project may sit a folder inside the opened one', () => {
  assert.equal(projectFolder('D:\\Work\\Game\\', 'D:/Work/Game'), '')
  assert.equal(projectFolder('D:\\Work\\Game\\game', 'D:\\work\\game'), 'game')
  assert.equal(projectFolder('D:\\Other', 'D:\\Work\\Game'), null)
  assert.equal(projectFolder('D:\\Work\\GameX', 'D:\\Work\\Game'), null)
})
