import { assert, test } from 'orca/testing'
import { codeOnly } from '../src/lib/csharp'
import { KEYWORD_SAMPLE, keywordStyles, pullParens, putParensBack, repairKeywords } from './keywords'
import { ALL_THEMES } from './themes'
import { createHighlighterCore, createJavaScriptRegexEngine, langCsharp } from './vendor/shiki.js'

const highlighter = await createHighlighterCore({ themes: ALL_THEMES, langs: [langCsharp], engine: createJavaScriptRegexEngine({ forgiving: true }) })

function colorsOf(lines: string[], theme: string): Map<string, string | undefined>[] {
  const styles = keywordStyles(highlighter.codeToTokens(KEYWORD_SAMPLE, { lang: 'csharp', theme }).tokens)
  const code = codeOnly(lines)
  return highlighter.codeToTokens(lines.join('\n'), { lang: 'csharp', theme }).tokens.map((line, i) => {
    const fixed = repairKeywords(line, code[i], styles)
    assert.equal(fixed.map((t) => t.content).join(''), lines[i])
    return new Map(fixed.map((t) => [t.content.trim(), t.color]))
  })
}

test('keywords after unfinished code keep their color, in every theme', () => {
  const inMethod = (first: string) => ['class A', '{', '    void M()', '    {', `        ${first}`, '        for (int i = 0; i < 3; i++) { }', '    }', '    private void N() { while (true) { } }', '}']
  for (const { name } of ALL_THEMES) {
    const good = colorsOf(inMethod(''), name)
    for (const first of ['for', 'for (', 'for (int i = 0;', 'int x =', 'foreach', 'if (a']) {
      const bad = colorsOf(inMethod(first), name)
      assert.equal(bad[5].get('for'), good[5].get('for'), `${name}: for after "${first}"`)
      assert.equal(bad[7].get('private'), good[7].get('private'), `${name}: private after "${first}"`)
      assert.equal(bad[7].get('while'), good[7].get('while'), `${name}: while after "${first}"`)
    }
  }
})

test('words in comments, strings, @names and preprocessor lines are left alone', () => {
  const styles = new Map([['for', { color: '#1' }], ['public', { color: '#1' }], ['if', { color: '#1' }]])
  for (const line of ['// wait for it', '"for"', '@for = 1', '#if X', 'x.for', 'forest']) {
    assert.deepEqual(repairKeywords([{ content: line, color: '#2' }], codeOnly([line])[0], styles), [{ content: line, color: '#2' }])
  }
  assert.deepEqual(repairKeywords([{ content: 'a for (b', color: '#2' }], 'a for (b', styles).map((t) => `${t.content}|${t.color}`), ['a |#2', 'for|#1', ' (b|#2'])
})

test('a method with its bracket on the next line is colored as with it on the same line', () => {
  const lines = ['class A', '{', '    private void Play', '    (', '        TabData next = null,', '        Action callback = null', '    )', '    {', '        Kill();', '        var x = new Foo', '        (a);', '    }', '    int Next() { return 1; }', '}']
  for (const { name } of ALL_THEMES) {
    const run = (source: string[]) => {
      const pulled = pullParens(source, codeOnly(source))
      return putParensBack(highlighter.codeToTokens(pulled.lines.join('\n'), { lang: 'csharp', theme: name }).tokens, pulled.moved, source)
    }
    const found = run(lines)
    assert.deepEqual(found.map((l) => l.map((t) => t.content).join('')), lines)
    const color = (n: number, word: string) => found[n].find((t) => t.content.includes(word))?.color
    const usual = highlighter.codeToTokens('class A\n{\n    void Next(Foo a) { }\n}', { lang: 'csharp', theme: name }).tokens[2]
    const want = (word: string) => usual.find((t) => t.content.includes(word))?.color
    assert.equal(color(2, 'Play'), want('Next'), name)
    assert.equal(color(4, 'TabData'), want('Foo'), name)
    assert.equal(color(5, 'Action'), want('Foo'), name)
    assert.equal(color(12, 'Next'), want('Next'), name)
  }
  const commented = ['void Play // why', '(int a)']
  assert.deepEqual(pullParens(commented, codeOnly(commented)).moved, [])
})
