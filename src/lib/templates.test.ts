import { assert, test } from 'orca/testing'
import { complete, type Completion } from './completion'
import { expandTemplate, loopVariable, shiftRanges, TEMPLATES, templatesAt } from './templates'

const get = (name: string) => TEMPLATES.find((t) => t.name === name)!
const names = (before: string) => templatesAt(before).map((t) => t.name)
const pick = (word: string): Completion => complete(word, { words: ['forest', 'format'], types: [], templates: TEMPLATES })[0]

test('templates expand with the indent, and visit their parts in order', () => {
  const f = expandTemplate(get('for'), { indent: '    ', unit: '    ' })
  assert.equal(f.text, 'for (int i = 0; i < length; i++)\n    {\n        \n    }')
  assert.deepEqual(f.stops.map((r) => f.text.slice(r.from, r.to)), ['length', ''])
  assert.ok(f.text.slice(0, f.stops[1].from).endsWith('{\n        '))
  const each = expandTemplate(get('foreach'), { indent: '', unit: '\t' })
  assert.equal(each.text, 'foreach (var item in collection)\n{\n\t\n}')
  assert.deepEqual(each.stops.map((r) => each.text.slice(r.from, r.to)), ['collection', 'item', ''])
  assert.equal(expandTemplate(get('ctor'), { indent: '', unit: '  ', typeName: 'Player' }).text, 'public Player()\n{\n  \n}')
  assert.equal(expandTemplate(get('prop'), { indent: '', unit: '  ', modified: true }).text, 'int Value { get; set; }')
  for (const t of TEMPLATES) {
    const r = expandTemplate(t, { indent: '', unit: '    ' })
    assert.ok(r.stops.length > 0, t.name)
    assert.ok(!/\$|INDEX|TYPE|PUBLIC|PRIVATE/.test(r.text), t.name)
  }
})

test('templates only where a construct can start', () => {
  assert.ok(names('        ').includes('for'))
  assert.ok(names('    { ').includes('for'))
  assert.deepEqual(names('    } else '), ['if'])
  assert.deepEqual(names('var x = '), [])
  assert.deepEqual(names('foo.'), [])
  assert.ok(names('    public ').includes('class') && !names('    public ').includes('for'))
})

test('a template stands in for its keyword and comes first; other words keep their order', () => {
  assert.equal(pick('for').label, 'for')
  assert.equal(pick('for').kind, 'template')
  assert.equal(pick('fo').kind, 'template')
  assert.equal(pick('forr').label, 'forr')
  assert.equal(pick('whi').label, 'while')
  assert.equal(pick('pr').label, 'private')
  assert.equal(complete('for', { words: [], types: [] }).some((c) => c.label === 'for'), false)
})

test('nested loops take the next variable', () => {
  const code = ['void M()', '{', '    for (int i = 0; i < 3; i++)', '    {', '        for (int j = 0; j < 3; j++)', '        {', '            ', '        }', '        ', '    }', '    ', '}']
  assert.equal(loopVariable(code, 7), 'k')
  assert.equal(loopVariable(code, 9), 'j')
  assert.equal(loopVariable(code, 11), 'i')
})

test('parts follow the typing', () => {
  const before = 'for (var item in collection) { }'
  const parts = [{ from: 9, to: 13 }, { from: 17, to: 27 }, { from: 31, to: 31 }]
  const after = 'for (var item in trees) { }'
  assert.deepEqual(shiftRanges(parts, before, after), [{ from: 9, to: 13 }, { from: 17, to: 22 }, { from: 26, to: 26 }])
  assert.equal(shiftRanges([{ from: 9, to: 13 }], before, 'for (collection) { }')[0], null)
})
