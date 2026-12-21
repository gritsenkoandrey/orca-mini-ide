import { assert, test } from 'orca/testing'
import { kindOf } from '../src/lib/typekinds'
import { OBJECT_MARK, STATIC_TYPE, themeFor, themeVsDark, tokenColor, TYPE_COLOR } from './themes'

const colors = themeVsDark.colors!
const kind = (name: string) => kindOf(name, new Map([['SpeedComponent', 'struct' as const]]))

test('object-marked words: capitalized ones are types, others plain text', () => {
  assert.equal(tokenColor(colors[OBJECT_MARK].toLowerCase(), 'AssetDatabase', colors, '#DCDCDC', kind), colors[STATIC_TYPE])
  assert.equal(tokenColor(colors[OBJECT_MARK], '_body', colors, '#DCDCDC', kind), '#DCDCDC')
  assert.equal(tokenColor('#569CD6', 'Foo', colors, '#DCDCDC', kind), '#569CD6')
  assert.equal(tokenColor('#DCDCDB', 'Foo', undefined, '#fff'), '#DCDCDB')
})

test('types are colored by kind: interfaces, structs and enums as in Visual Studio', () => {
  assert.equal(tokenColor(colors[TYPE_COLOR], 'IComponent', colors, '#DCDCDC', kind), '#B8D7A3')
  assert.equal(tokenColor(colors[TYPE_COLOR], 'SpeedComponent', colors, '#DCDCDC', kind), '#86C691')
  assert.equal(tokenColor(colors[OBJECT_MARK], 'Option', colors, '#DCDCDC', kind), '#B8D7A3')
  assert.equal(tokenColor(colors[TYPE_COLOR], 'MonoBehaviour', colors, '#DCDCDC', kind), colors[TYPE_COLOR])
})

test('auto follows Orca; unknown choices fall back', () => {
  assert.equal(themeFor('auto', 'dark'), 'rider-dark')
  assert.equal(themeFor('auto', 'light'), 'light-plus')
  assert.equal(themeFor('vs-light', 'dark'), 'vs-light')
  assert.equal(themeFor('nope', 'dark'), 'rider-dark')
})
