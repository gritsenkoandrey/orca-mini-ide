import { assert, test } from 'orca/testing'
import { MAX_SNIPPET_CHARS, sameSnippet, snippetMessage, snippetsMessage } from './snippet'

const base = { path: 'Assets/Player.cs', startLine: 37, endLine: 39, code: 'void Stop()\n{\n}\n', language: 'csharp' }

test('question first, then path:lines and the fenced code', () => {
  assert.equal(
    snippetMessage(base, ' What does it do? '),
    'What does it do?\n\n`Assets/Player.cs:37-39`\n```csharp\nvoid Stop()\n{\n}\n```'
  )
})

test('one line, no question, no path', () => {
  const text = snippetMessage({ ...base, path: null, endLine: 37, code: 'x' }, '')
  assert.equal(text, '`lines 37`\n```csharp\nx\n```')
})

test('backticks in the code get a longer fence; long code is cut', () => {
  assert.match(snippetMessage({ ...base, code: 'a ``` b' }, ''), /\n````csharp\na ``` b\n````$/)
  const long = snippetMessage({ ...base, code: 'x'.repeat(MAX_SNIPPET_CHARS + 10) }, '')
  assert.match(long, /\(truncated\)$/)
})

test('several snippets: question once, then each block with its path', () => {
  const two = snippetsMessage(
    [base, { ...base, path: 'Assets/Enemy.cs', startLine: 5, endLine: 5, code: 'int hp;' }],
    'Compare'
  )
  assert.equal(two, 'Compare\n\n`Assets/Player.cs:37-39`\n```csharp\nvoid Stop()\n{\n}\n```\n\n`Assets/Enemy.cs:5`\n```csharp\nint hp;\n```')
  assert.equal(snippetsMessage([base], 'Q'), snippetMessage(base, 'Q'))
  assert.ok(sameSnippet(base, { path: base.path, startLine: 37, endLine: 39 }))
  assert.ok(!sameSnippet(base, { ...base, endLine: 40 }))
})
