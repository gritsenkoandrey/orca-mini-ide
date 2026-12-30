import { test, assert } from 'orca/testing'
import { bindings } from './inspector'
import { postfix } from './postfix'
import { expandTemplate } from './templates'
import { complete } from './completion'
import { remember, trimHistory, type Snapshot } from './history'
import { codeOnly, declarationHead, localScope, outline } from './csharp'
import { applyRename, planRename } from './renamePlan'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

test('postfix accepts standalone calls and member access, keeps receiver and indentation', () => {
  function expand(source: string, prefix: string) {
    const item = complete(prefix, { words: [], types: [], templates: postfix(source) })[0]
    return expandTemplate(item.template!, { indent: '  ', unit: '  ' })
  }
  assert.equal(expand('  player.', 'null').text, 'if (player == null)\n  {\n    \n  }')
  assert.equal(expand('GetPlayer().', 'var').text, 'var player = GetPlayer();')
  assert.equal(expand('enemies.', 'foreach').text, 'foreach (var enemy in enemies)\n  {\n    \n  }')
  assert.equal(expand('obj.TYPE.', 'logv').text, 'Debug.Log($"obj.TYPE: {obj.TYPE}");')
  assert.equal(postfix('a = player.').length, 0)
  assert.equal(postfix('// obj.').length, 0)
})

test('Inspector values and button targets use local fileIDs even above Number.MAX_SAFE_INTEGER', () => {
  const guid = 'a'.repeat(32)
  const yaml = [
    '--- !u!1 &1', 'GameObject:', '  m_Name: Player',
    '--- !u!114 &9007199254740993', 'MonoBehaviour:', '  m_GameObject: {fileID: 1}',
    '  m_Script: {fileID: 11500000, guid: ' + guid + ', type: 3}',
    '  speed: 12.5', '  target: {fileID: 0}',
    '--- !u!114 &4', 'MonoBehaviour:', '  m_OnClick:', '    m_PersistentCalls:', '      m_Calls:',
    '      - m_Target: {fileID: 9007199254740993}', '        m_MethodName: Play',
    '      - m_Target: {fileID: 9007199254740992}', '        m_MethodName: Play',
    '      - m_Target: {fileID: 9007199254740993, guid: ' + guid + '}', '        m_MethodName: Play'
  ].join('\r\n')
  const rows = bindings(yaml, guid, 'Menu.prefab')
  assert.equal(rows.find(r => r.name === 'speed')?.object, 'Player')
  assert.equal(rows.find(r => r.name === 'target')?.value, 'None')
  assert.deepEqual(rows.filter(r => r.kind === 'method').map(r => [r.name, r.value, r.line]), [['Play', 'm_OnClick', 16]])
})
test('history deduplicates, keeps named checkpoints and respects both limits', () => {
  let h = remember([], 'x', '', 1)
  assert.equal(remember(h, 'x', ''), h)
  h = remember(h, 'x', 'before', 2)
  assert.equal(h[0].label, 'before')
  for (let i = 0; i < 30; i++) h = remember(h, String(i), '')
  assert.equal(h.length, 20)
  assert.equal(remember(h, 'x'.repeat(500001), ''), h)
})

test('history makes room by dropping the oldest versions, named ones last, never the newest of the file', () => {
  const v = (at: number, label = ''): Snapshot => ({ at, label, text: 'x'.repeat(1000) })
  const store = new Map([['a', [v(9), v(1)]], ['b', [v(5), v(2, 'keep')]], ['c', [v(3)]]])
  assert.deepEqual(trimHistory(new Map(store), 'a', 10_000), [])
  const changed = trimHistory(store, 'a', 3300)
  assert.deepEqual(changed.sort(), ['a', 'c'])
  assert.deepEqual([...store].map(([k, s]) => [k, s.map(x => x.at)]), [['a', [9]], ['b', [5, 2]], ['c', []]])
  trimHistory(store, 'a', 10)
  assert.deepEqual([...store].map(([k, s]) => [k, s.map(x => x.at)]), [['a', [9]], ['b', []], ['c', []]])
  const many = new Map([1, 2, 3, 4].map(n => ['f' + n, [v(n)]] as [string, Snapshot[]]))
  assert.deepEqual(trimHistory(many, 'f1', 1e6, 3), ['f2'])
})

test('a declaration head holds the attributes and modifiers of that field only', () => {
  const code = codeOnly(['public int a;', '[Tooltip("x;y")]', '[SerializeField]', 'private float speed;', 'private readonly int b;', 'int c;'])
  const head = (line: number, name: string) => declarationHead(code, line, code[line - 1].lastIndexOf(name))
  assert.match(head(4, 'speed'), /SerializeField/)
  assert.ok(!/public/.test(head(4, 'speed')))
  assert.match(head(5, 'b'), /readonly/)
  assert.equal(head(6, 'c').trim(), 'int')
})

test('local variables and parameters are known by their method', () => {
  const lines = ['class A {', '  int speed;', '  void Run(int speed) {', '    this.speed = speed;', '  }', '  void Go() {', '    speed = 1;',
    '    list.Find(x => x.ok);', '    foreach (var e in all) Use(e, ref speed);', '  }', '  int Two(int k) => k * 2;', '}']
  const at = (name: string, line: number, col = lines[line - 1].lastIndexOf(name)) => localScope(codeOnly(lines), outline(lines), name, line, col)
  assert.deepEqual(at('speed', 4), { start: 3, end: 5 })
  assert.equal(at('speed', 4, 9), null)
  assert.equal(at('speed', 2), null)
  assert.equal(at('speed', 7), null)
  assert.deepEqual(at('x', 8), { start: 6, end: 10 })
  assert.deepEqual(at('e', 9, lines[8].indexOf('e,')), { start: 6, end: 10 })
  assert.deepEqual(at('k', 11), { start: 11, end: 11 })
  assert.equal(at('Find', 8), null)
})

test('Inspector values that point to assets keep the GUID, also when Unity wraps the line', () => {
  const guid = 'a'.repeat(32), icon = 'b'.repeat(32)
  const rows = bindings(['--- !u!114 &1', 'MonoBehaviour:', '  m_Script: {fileID: 11500000, guid: ' + guid + ', type: 3}',
    '  icon: {fileID: 21300000, guid: ' + icon + ', type: 3}', '  long: {fileID: -5, guid: ' + icon + ',', '    type: 2}',
    '  mat: {fileID: 10303, guid: 0000000000000000f000000000000000, type: 0}', '  hp: 1'].join('\n'), guid, 'A.prefab')
  assert.deepEqual(rows.map(r => [r.name, r.value, r.asset?.id]), [['icon', 'Asset bbbbbbbb', '21300000'], ['long', 'Asset bbbbbbbb', '-5'], ['mat', 'Unity built-in', '10303'], ['hp', '1', undefined]])
})

async function fixture(run: (root: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-rename-'))
  try {
    await fs.writeFile(path.join(root, 'Hero.cs'), 'class Hero {\r\n  [SerializeField]\r\n  private float speed;\r\n}\r\n')
    await fs.writeFile(path.join(root, 'Hero.cs.meta'), 'guid: original')
    await fs.writeFile(path.join(root, 'Use.cs'), 'Hero first; Hero second;')
    await run(root)
  } finally { await fs.rm(root, { recursive: true, force: true }) }
}
async function rejected(action: Promise<unknown>, message: string) {
  let reason = ''
  try { await action } catch (e) { reason = String(e) }
  assert.equal(reason.includes(message), true, reason)
}
test('rename selects individual hits, moves metadata and can undo the entire operation', () => fixture(async root => {
  const plan = await planRename(root, ['Hero.cs', 'Use.cs'], 'Hero')
  const result = await applyRename(plan, 'Player', [0, 2], true)
  assert.equal(await fs.readFile(path.join(root, 'Use.cs'), 'utf8'), 'Hero first; Player second;')
  assert.equal(await fs.readFile(path.join(root, 'Player.cs.meta'), 'utf8'), 'guid: original')
  await result.revert()
  assert.equal(await fs.readFile(path.join(root, 'Use.cs'), 'utf8'), 'Hero first; Hero second;')
  assert.equal(await fs.readFile(path.join(root, 'Hero.cs.meta'), 'utf8'), 'guid: original')
}))
test('rename skips scripts in another encoding and lists those that may hold the name', () => fixture(async root => {
  await fs.writeFile(path.join(root, 'Old.cs'), Buffer.concat([Buffer.from('// '), Buffer.from([0xcf, 0xf0]), Buffer.from('\nHero h;')]))
  await fs.writeFile(path.join(root, 'Wide.cs'), Buffer.from('\uFEFFHero h;', 'utf16le'))
  await fs.writeFile(path.join(root, 'Other.cs'), Buffer.from([0xcf, 0xf0]))
  const plan = await planRename(root, ['Hero.cs', 'Old.cs', 'Wide.cs', 'Other.cs', 'Gone.cs', 'Use.cs'], 'Hero')
  assert.deepEqual(plan.skipped, ['Old.cs', 'Wide.cs'])
  assert.deepEqual(plan.files.map(f => f.path), ['Hero.cs', 'Use.cs'])
}))
test('rename refuses stale previews and existing destination metadata before any writes', () => fixture(async root => {
  const plan = await planRename(root, ['Hero.cs', 'Use.cs'], 'Hero')
  const hero = path.join(root, 'Hero.cs')
  const original = await fs.readFile(hero, 'utf8')
  await fs.writeFile(path.join(root, 'Player.cs.meta'), 'keep')
  await rejected(applyRename(plan, 'Player', [0], true), 'Already exists')
  await fs.writeFile(path.join(root, 'Use.cs'), 'external')
  await rejected(applyRename(plan, 'Player', [0, 1], false), 'Preview expired')
  assert.equal(await fs.readFile(hero, 'utf8'), original)
  assert.equal(await fs.readFile(path.join(root, 'Player.cs.meta'), 'utf8'), 'keep')
}))
test('serialized rename adds a migration attribute and undo respects later edits', () => fixture(async root => {
  const plan = await planRename(root, ['Hero.cs'], 'speed')
  const result = await applyRename(plan, 'velocity', [0], false, true)
  const hero = path.join(root, 'Hero.cs')
  assert.equal((await fs.readFile(hero, 'utf8')).includes('FormerlySerializedAs("speed")]\r\n  private float velocity;'), true)
  await fs.writeFile(hero, 'another edit')
  await rejected(result.revert(), 'Changed since rename')
  assert.equal(await fs.readFile(hero, 'utf8'), 'another edit')
}))
