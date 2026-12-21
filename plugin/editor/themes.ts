// Reader color themes: VS Code's own (bundled through Shiki) and a dark one in Rider's colors.
import {
  themeDarkPlus,
  themeGithubDark,
  themeGithubLight,
  themeLightPlus,
  themeMonokai,
  themeOneDarkPro,
  type ThemeInput
} from './vendor/shiki.js'
import type { TypeKind } from '../src/lib/typekinds'

/**
 * The C# grammar calls whatever stands before a dot an object (`AssetDatabase.FindAssets`,
 * `_body.velocity`). A theme that sets these two colors paints such words in OBJECT_MARK, and the
 * reader then gives capitalized ones STATIC_TYPE (a type or static class, as Rider shows it) and
 * the rest the plain text color.
 */
export const OBJECT_MARK = 'miniIde.objectMark'
export const STATIC_TYPE = 'miniIde.staticType'
/** The color the theme gives type names (`entity.name.type`), so the reader can spot them. */
export const TYPE_COLOR = 'miniIde.typeColor'
/** Colors by kind of type (`miniIde.kind.struct`, ...); a theme without them keeps one color. */
export const KIND_COLOR = (kind: TypeKind) => `miniIde.kind.${kind}`

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/**
 * The color a token should get. Words the theme painted as a type or with the object mark are
 * recolored by what they are: an interface, struct or enum (`kind`), a capitalized object that is
 * really a type or static class, or a plain variable.
 */
export function tokenColor(
  color: string | undefined,
  content: string,
  colors: Record<string, string> | undefined,
  fg: string,
  kind: (name: string) => TypeKind | null = () => null
): string | undefined {
  const isMark = same(color, colors?.[OBJECT_MARK])
  const isType = same(color, colors?.[TYPE_COLOR])
  if (!isMark && !isType) return color
  const word = content.trim()
  if (!/^[A-Z]\w*$/.test(word)) return isMark ? fg : color
  const k = kind(word)
  const byKind = k ? colors?.[KIND_COLOR(k)] : undefined
  if (byKind) return byKind
  return isMark ? colors?.[STATIC_TYPE] ?? color : color
}

/** Rider's default dark editor colors, mapped onto the TextMate scopes of VS Code's C# grammar. */
export const themeRiderDark: ThemeInput = {
  name: 'rider-dark',
  type: 'dark',
  colors: {
    'editor.background': '#1E1F22',
    'editor.foreground': '#BCBEC4',
    'editor.selectionBackground': '#214283',
    'editor.lineHighlightBackground': '#26282E',
    'editorLineNumber.foreground': '#4B5059',
    'editorLineNumber.activeForeground': '#A1A3AB',
    [OBJECT_MARK]: '#BCBEC5',
    [STATIC_TYPE]: '#C191FF',
    [TYPE_COLOR]: '#C191FF'
  },
  tokenColors: [
    { settings: { foreground: '#BCBEC4' } },
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#7A7E85', fontStyle: 'italic' } },
    { scope: ['comment.block.documentation', 'comment.documentation'], settings: { foreground: '#5F826B', fontStyle: 'italic' } },
    {
      scope: ['keyword', 'storage.type', 'storage.modifier', 'constant.language', 'keyword.operator.new', 'keyword.operator.expression', 'variable.language'],
      settings: { foreground: '#CF8E6D' }
    },
    { scope: ['keyword.operator', 'punctuation'], settings: { foreground: '#BCBEC4' } },
    { scope: ['string', 'punctuation.definition.string'], settings: { foreground: '#6AAB73' } },
    { scope: ['constant.character.escape', 'string.regexp'], settings: { foreground: '#CF8E6D' } },
    { scope: ['constant.numeric'], settings: { foreground: '#2AACB8' } },
    {
      scope: ['entity.name.type', 'entity.name.type.class', 'entity.name.type.struct', 'entity.name.type.enum', 'storage.type.cs', 'support.type', 'entity.name.type.namespace'],
      settings: { foreground: '#C191FF' }
    },
    { scope: ['entity.name.type.interface'], settings: { foreground: '#C191FF' } },
    { scope: ['entity.name.type.namespace'], settings: { foreground: '#BCBEC4' } },
    { scope: ['entity.name.function', 'support.function'], settings: { foreground: '#56A8F5' } },
    {
      scope: ['entity.name.variable.field', 'variable.other.object.property', 'entity.name.variable.property', 'entity.name.variable.enum-member', 'variable.other.constant'],
      settings: { foreground: '#C77DBB' }
    },
    { scope: ['entity.name.variable.parameter', 'variable.parameter'], settings: { foreground: '#BCBEC4' } },
    { scope: ['entity.name.variable.local', 'variable.other.readwrite'], settings: { foreground: '#BCBEC4' } },
    { scope: ['entity.name.type.type-parameter'], settings: { foreground: '#16BAAC' } },
    { scope: ['meta.preprocessor', 'keyword.preprocessor', 'entity.name.variable.preprocessor.symbol'], settings: { foreground: '#B3AE60' } },
    { scope: ['entity.name.label'], settings: { foreground: '#BCBEC4' } },
    { scope: ['variable.other.object'], settings: { foreground: '#BCBEC5' } }
  ]
}

/** Visual Studio's Dark scheme (as in Rider's "Visual Studio Dark"): bold type declarations,
 *  teal types, salmon strings, light-blue locals. */
export const themeVsDark: ThemeInput = {
  name: 'vs-dark',
  type: 'dark',
  colors: {
    'editor.background': '#1E1E1E',
    'editor.foreground': '#DCDCDC',
    'editor.selectionBackground': '#264F78',
    'editor.lineHighlightBackground': '#0F0F0F',
    'editorLineNumber.foreground': '#2B91AF',
    'editorLineNumber.activeForeground': '#5FB8D6',
    'editorWidget.background': '#252526',
    'editorGroup.border': '#3F3F46',
    focusBorder: '#007ACC',
    [OBJECT_MARK]: '#DCDCDB',
    [STATIC_TYPE]: '#4EC9B0',
    [TYPE_COLOR]: '#4EC9B0',
    'miniIde.kind.class': '#4EC9B0',
    'miniIde.kind.struct': '#86C691',
    'miniIde.kind.interface': '#B8D7A3',
    'miniIde.kind.enum': '#B8D7A3'
  },
  tokenColors: [
    { settings: { foreground: '#DCDCDC' } },
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#57A64A' } },
    { scope: ['comment.block.documentation', 'comment.documentation'], settings: { foreground: '#608B4E' } },
    {
      scope: ['keyword', 'storage.type', 'storage.modifier', 'constant.language', 'keyword.operator.new', 'keyword.operator.expression', 'variable.language', 'keyword.type'],
      settings: { foreground: '#569CD6' }
    },
    { scope: ['keyword.operator', 'punctuation'], settings: { foreground: '#B4B4B4' } },
    { scope: ['punctuation.curlybrace', 'punctuation.parenthesis', 'punctuation.squarebracket'], settings: { foreground: '#DCDCDC' } },
    { scope: ['string', 'punctuation.definition.string'], settings: { foreground: '#D69D85' } },
    { scope: ['constant.character.escape'], settings: { foreground: '#FFD68F' } },
    { scope: ['string.regexp'], settings: { foreground: '#D69D85' } },
    { scope: ['constant.numeric'], settings: { foreground: '#B5CEA8' } },
    { scope: ['entity.name.type', 'storage.type.cs', 'support.type', 'support.class'], settings: { foreground: '#4EC9B0' } },
    { scope: ['entity.name.type.class', 'entity.name.type.record'], settings: { foreground: '#4EC9B0', fontStyle: 'bold' } },
    { scope: ['entity.name.type.struct'], settings: { foreground: '#86C691' } },
    { scope: ['entity.name.type.interface', 'entity.name.type.enum'], settings: { foreground: '#B8D7A3' } },
    { scope: ['entity.name.type.type-parameter'], settings: { foreground: '#B8D7A3' } },
    { scope: ['entity.name.type.namespace'], settings: { foreground: '#DCDCDC' } },
    { scope: ['entity.name.function', 'support.function'], settings: { foreground: '#DCDCAA' } },
    {
      scope: ['entity.name.variable.field', 'variable.other.object.property', 'entity.name.variable.property', 'variable.other.constant'],
      settings: { foreground: '#DCDCDC' }
    },
    { scope: ['entity.name.variable.enum-member'], settings: { foreground: '#B8D7A3' } },
    { scope: ['entity.name.variable.parameter', 'variable.parameter', 'entity.name.variable.local', 'variable.other.readwrite'], settings: { foreground: '#9CDCFE' } },
    { scope: ['meta.preprocessor', 'keyword.preprocessor', 'entity.name.variable.preprocessor.symbol'], settings: { foreground: '#9B9B9B' } },
    { scope: ['entity.name.label'], settings: { foreground: '#C8C8C8' } },
    { scope: ['variable.other.object'], settings: { foreground: '#DCDCDB' } }
  ]
}

/** Visual Studio's Light scheme (Rider's "Visual Studio Light"). */
export const themeVsLight: ThemeInput = {
  name: 'vs-light',
  type: 'light',
  colors: {
    'editor.background': '#FFFFFF',
    'editor.foreground': '#000000',
    'editor.selectionBackground': '#ADD6FF',
    'editor.lineHighlightBackground': '#EEF3FA',
    'editorLineNumber.foreground': '#2B91AF',
    'editorLineNumber.activeForeground': '#1A5F78',
    'editorWidget.background': '#F3F3F3',
    'editorGroup.border': '#CCCEDB',
    focusBorder: '#007ACC',
    [OBJECT_MARK]: '#000001',
    [STATIC_TYPE]: '#2B91AF',
    [TYPE_COLOR]: '#2B91AF'
  },
  tokenColors: [
    { settings: { foreground: '#000000' } },
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#008000' } },
    { scope: ['comment.block.documentation', 'comment.documentation'], settings: { foreground: '#808080' } },
    {
      scope: ['keyword', 'storage.type', 'storage.modifier', 'constant.language', 'keyword.operator.new', 'keyword.operator.expression', 'variable.language', 'keyword.type'],
      settings: { foreground: '#0000FF' }
    },
    { scope: ['keyword.operator', 'punctuation'], settings: { foreground: '#000000' } },
    { scope: ['string', 'punctuation.definition.string'], settings: { foreground: '#A31515' } },
    { scope: ['constant.character.escape'], settings: { foreground: '#FF007F' } },
    { scope: ['constant.numeric'], settings: { foreground: '#000000' } },
    { scope: ['entity.name.type', 'storage.type.cs', 'support.type', 'support.class'], settings: { foreground: '#2B91AF' } },
    { scope: ['entity.name.type.class', 'entity.name.type.record'], settings: { foreground: '#2B91AF', fontStyle: 'bold' } },
    { scope: ['entity.name.type.struct', 'entity.name.type.interface', 'entity.name.type.enum', 'entity.name.type.type-parameter'], settings: { foreground: '#2B91AF' } },
    { scope: ['entity.name.type.namespace'], settings: { foreground: '#000000' } },
    { scope: ['entity.name.function', 'support.function'], settings: { foreground: '#74531F' } },
    {
      scope: ['entity.name.variable.field', 'variable.other.object.property', 'entity.name.variable.property', 'variable.other.constant', 'entity.name.variable.enum-member'],
      settings: { foreground: '#000000' }
    },
    { scope: ['entity.name.variable.parameter', 'variable.parameter', 'entity.name.variable.local', 'variable.other.readwrite'], settings: { foreground: '#1F377F' } },
    { scope: ['meta.preprocessor', 'keyword.preprocessor', 'entity.name.variable.preprocessor.symbol'], settings: { foreground: '#808080' } },
    { scope: ['variable.other.object'], settings: { foreground: '#000001' } }
  ]
}

export type ThemeChoice = 'auto' | 'rider-dark' | 'vs-dark' | 'vs-light' | 'dark-plus' | 'one-dark-pro' | 'github-dark-default' | 'monokai' | 'light-plus' | 'github-light-default'

export const THEME_CHOICES: { id: ThemeChoice; label: string }[] = [
  { id: 'auto', label: 'Match Orca' },
  { id: 'rider-dark', label: 'Rider Dark' },
  { id: 'vs-dark', label: 'Visual Studio Dark' },
  { id: 'dark-plus', label: 'VS Code Dark+' },
  { id: 'one-dark-pro', label: 'One Dark Pro' },
  { id: 'github-dark-default', label: 'GitHub Dark' },
  { id: 'monokai', label: 'Monokai' },
  { id: 'vs-light', label: 'Visual Studio Light' },
  { id: 'light-plus', label: 'VS Code Light+' },
  { id: 'github-light-default', label: 'GitHub Light' }
]

export const ALL_THEMES: ThemeInput[] = [
  themeRiderDark,
  themeVsDark,
  themeDarkPlus,
  themeOneDarkPro,
  themeGithubDark,
  themeMonokai,
  themeVsLight,
  themeLightPlus,
  themeGithubLight
]

/** The Shiki theme to draw with: `auto` follows Orca's light or dark look. */
export function themeFor(choice: unknown, scheme: 'light' | 'dark'): Exclude<ThemeChoice, 'auto'> {
  const known = THEME_CHOICES.some((t) => t.id === choice && t.id !== 'auto')
  if (known) return choice as Exclude<ThemeChoice, 'auto'>
  return scheme === 'light' ? 'light-plus' : 'rider-dark'
}
