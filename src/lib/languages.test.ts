import { assert, test } from 'orca/testing'
import { LANGUAGES, languageOfPath, READER_DEFAULT_EXTENSIONS, READER_EXTENSIONS, sniffLanguage } from './languages'

test('language by extension, any case; unknown is plain text', () => {
  assert.equal(languageOfPath('Assets/Player.cs').id, 'csharp')
  assert.equal(languageOfPath('Assets/Water.SHADER').id, 'shaderlab')
  assert.equal(languageOfPath('Assets/Lib.cginc').id, 'hlsl')
  assert.equal(languageOfPath('Assets/Game.asmdef').id, 'json')
  assert.equal(languageOfPath('Assets/Level.prefab').id, 'yaml')
  assert.equal(languageOfPath('Assets/UI/Menu.uss').id, 'css')
  assert.equal(languageOfPath('README').id, 'text')
  assert.equal(languageOfPath('a.unknown').id, 'text')
  assert.ok(READER_DEFAULT_EXTENSIONS.every((e) => READER_EXTENSIONS.includes(e)))
})

test('a guess from the text', () => {
  assert.equal(sniffLanguage('using UnityEngine;\npublic class A {}').id, 'csharp')
  assert.equal(sniffLanguage('Shader "Custom/Water" {').id, 'shaderlab')
  assert.equal(sniffLanguage('%YAML 1.1\n--- !u!1 &1').id, 'yaml')
  assert.equal(sniffLanguage('<?xml version="1.0"?>').id, 'xml')
  assert.equal(sniffLanguage('{ "name": "Game" }').id, 'json')
  assert.equal(sniffLanguage('#pragma kernel CSMain\nfloat4 x;').id, 'hlsl')
  assert.equal(sniffLanguage('# Title').id, 'markdown')
  assert.equal(sniffLanguage('hello').id, 'text')
  assert.equal(LANGUAGES.text.fence, '')
})

test('the manifest lists every reader extension, at most 32 per editor', async () => {
  const fs = await import('node:fs/promises')
  const manifest = JSON.parse(await fs.readFile(new URL('../../orca-plugin.json', import.meta.url), 'utf8')) as {
    contributes: { customEditors: { id: string; extensions: string[]; priority: string }[] }
  }
  const editors = manifest.contributes.customEditors
  for (const e of editors) assert.ok(e.extensions.length <= 32, e.id)
  // A catalog lists each editor's extensions as one line; a long one makes the release uninstallable.
  for (const e of editors) assert.ok(e.extensions.join(', ').length <= 150, `${e.id}: extension list too long for a catalog`)
  const listed = editors.flatMap((e) => e.extensions)
  assert.deepEqual([...listed].sort(), [...new Set(READER_EXTENSIONS.map((e) => e.toLowerCase()))].sort())
  assert.deepEqual(editors.filter((e) => e.priority === 'default').flatMap((e) => e.extensions), READER_DEFAULT_EXTENSIONS)
})
