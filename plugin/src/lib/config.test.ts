import { assert, test } from 'orca/testing'
import { isExcludedDir, isScript, parseConfig } from './config'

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
