import { assert, test } from 'orca/testing'
import { FILE_TYPE_GROUPS, isExcludedDir, isScript, parseConfig } from './config'
import { READER_EXTENSIONS } from './languages'
import manifest from '../../orca-plugin.json' with { type: 'json' }

test('defaults when settings are empty', () => {
  const config = parseConfig({})
  assert.deepEqual(config.extensions, ['.cs'])
  assert.ok(config.excludedDirs.includes('Library'))
  assert.ok(config.excludedDirs.includes('node_modules'))
})

test('extensions accept several spellings', () => {
  const config = parseConfig({ scriptExtensions: 'cs, .Shader;*.hlsl  .cs', excludedDirs: 'Library/, Temp' })
  assert.deepEqual(config.extensions, ['.cs', '.shader', '.hlsl'])
  assert.deepEqual(config.excludedDirs, ['Library', 'Temp'])
})

test('scripts and excluded directories', () => {
  const config = parseConfig({})
  assert.equal(isScript('Player.cs', config), true)
  assert.equal(isScript('PLAYER.CS', config), true)
  assert.equal(isScript('Player.cs.meta', config), false)
  assert.equal(isScript('Scene.unity', config), false)
  assert.equal(isExcludedDir('library', config), true)
  assert.equal(isExcludedDir('Scripts', config), false)
})

test('presets add their extensions to the typed ones', () => {
  const config = parseConfig({ filesShaders: true, scriptExtensions: '.lua' })
  assert.ok(config.extensions.includes('.cs'))
  assert.ok(config.extensions.includes('.shader'))
  assert.ok(config.extensions.includes('.hlsl'))
  assert.ok(config.extensions.includes('.lua'))
  assert.equal(config.extensions.includes('.json'), false)
})

test('C# stays when nothing at all is chosen', () => {
  assert.deepEqual(parseConfig({ filesCSharp: false, scriptExtensions: '' }).extensions, ['.cs'])
  assert.deepEqual(parseConfig({ filesCSharp: false, filesUi: true }).extensions, ['.uxml', '.uss', '.tss'])
})

test('every preset extension opens in the Reader and the manifest declares every preset', () => {
  const reader = new Set(READER_EXTENSIONS.map((e) => e.toLowerCase()))
  for (const group of FILE_TYPE_GROUPS) for (const ext of group.extensions) assert.ok(reader.has(ext), ext)
  const settings = (manifest as { contributes: { settings: { key: string; type: string; default: unknown }[] } }).contributes.settings
  for (const group of FILE_TYPE_GROUPS) {
    const declared = settings.find((s) => s.key === group.key)
    assert.ok(declared, group.key)
    assert.equal(declared!.type, 'boolean')
    assert.equal(declared!.default, group.default)
  }
})
