// A small C# reader for navigation: no compiler, just enough to list a file's types and members
// and to find where a name is declared. Shared by the reader frame and the worker.

/** Each line with comments, strings and char literals blanked to spaces, same length as before. */
export function codeOnly(lines: readonly string[]): string[] {
  const out: string[] = []
  let inBlock = false
  let inVerbatim = false
  for (const line of lines) {
    let s = ''
    let i = 0
    while (i < line.length) {
      const c = line[i]
      const next = line[i + 1]
      if (inBlock) {
        if (c === '*' && next === '/') {
          inBlock = false
          s += '  '
          i += 2
        } else {
          s += ' '
          i++
        }
        continue
      }
      if (inVerbatim) {
        if (c === '"' && next === '"') {
          s += '  '
          i += 2
        } else if (c === '"') {
          inVerbatim = false
          s += '"'
          i++
        } else {
          s += ' '
          i++
        }
        continue
      }
      if (c === '/' && next === '/') {
        s += ' '.repeat(line.length - i)
        break
      }
      if (c === '/' && next === '*') {
        inBlock = true
        s += '  '
        i += 2
        continue
      }
      // @"..." and $@"..." / @$"..." span lines; "" escapes a quote.
      const verbatim = /^(\$@|@\$|@)"/.exec(line.slice(i, i + 3))
      if (verbatim) {
        inVerbatim = true
        s += ' '.repeat(verbatim[0].length - 1) + '"'
        i += verbatim[0].length
        continue
      }
      if (c === '"' || c === "'") {
        let j = i + 1
        while (j < line.length && line[j] !== c) j += line[j] === '\\' ? 2 : 1
        const end = Math.min(j + 1, line.length)
        s += c + ' '.repeat(Math.max(0, end - i - 2)) + (end - i >= 2 ? c : '')
        i = end
        continue
      }
      s += c
      i++
    }
    out.push(s)
  }
  return out
}

/**
 * True when line `i` (0-based) of blanked code ends with a name whose `(` is on the next line, as in
 * `void Play` / `(`. Reading line by line, such a method looks like a field.
 */
export function parenBelow(code: readonly string[], i: number): boolean {
  return /[\w>]\s*$/.test(code[i] ?? '') && !/^\s*#/.test(code[i]) && /^\s*\(/.test(code[i + 1] ?? '')
}

export type SymbolKind = 'namespace' | 'class' | 'struct' | 'interface' | 'enum' | 'record' | 'method' | 'constructor' | 'property' | 'field' | 'event' | 'enumMember'

export type CsSymbol = {
  kind: SymbolKind
  name: string
  /** 1-based. */
  line: number
  /** 0-based column of the name. */
  col: number
  /** Nesting of braces the declaration sits in. */
  depth: number
}

const MODIFIER_WORDS = ['public', 'private', 'protected', 'internal', 'static', 'readonly', 'sealed', 'abstract', 'virtual', 'override', 'partial', 'async', 'extern', 'unsafe', 'new', 'const', 'volatile', 'required', 'file', 'ref']
const MODIFIERS = `(?:(?:${MODIFIER_WORDS.join('|')})\\s+)*`
const TYPE_RE = new RegExp(`^\\s*(?:\\[[^\\]]*\\]\\s*)*${MODIFIERS}(class|struct|interface|enum|record(?:\\s+(?:class|struct))?)\\s+([A-Za-z_]\\w*)`)
const NAMESPACE_RE = /^\s*namespace\s+([\w.]+)/
/** A type: words, dots, generics, arrays, nullable, tuples. */
const TYPE = '(?:[\\w.]+(?:<[^;{}=]*?>)?(?:\\[[,\\s]*\\])*\\??|\\([^;{}()]*\\))'
const METHOD_RE = new RegExp(`^\\s*(?:\\[[^\\]]*\\]\\s*)*${MODIFIERS}(${TYPE})\\s+(?:[\\w.]+\\.)?([A-Za-z_]\\w*)\\s*(?:<[^;{}()=]*>)?\\s*\\(`)
const CTOR_RE = new RegExp(`^\\s*(?:\\[[^\\]]*\\]\\s*)*${MODIFIERS}([A-Za-z_]\\w*)\\s*\\(`)
const PROPERTY_RE = new RegExp(`^\\s*(?:\\[[^\\]]*\\]\\s*)*${MODIFIERS}(${TYPE})\\s+([A-Za-z_]\\w*)\\s*(?:\\{|=>)`)
const FIELD_RE = new RegExp(`^\\s*(?:\\[[^\\]]*\\]\\s*)*${MODIFIERS}(event\\s+)?(${TYPE})\\s+([A-Za-z_]\\w*)\\s*(?:[=;,]|$)`)
const ENUM_MEMBER_RE = /^\s*(?:\[[^\]]*\]\s*)*([A-Za-z_]\w*)\s*(?:=[^,]*)?,?\s*$/

/** Words that start statements, never a member's type. */
const NOT_TYPES = new Set([
  'return', 'new', 'throw', 'await', 'yield', 'using', 'if', 'else', 'for', 'foreach', 'while', 'do', 'switch', 'case',
  'catch', 'lock', 'fixed', 'goto', 'break', 'continue', 'default', 'var', 'is', 'as', 'in', 'out', 'nameof', 'typeof',
  'sizeof', 'checked', 'unchecked', 'when', 'where', 'from', 'select', 'let', 'try', 'finally', 'else', 'namespace'
])
const NOT_TYPES_ALL = (word: string) => NOT_TYPES.has(word) || MODIFIER_WORDS.includes(word)
const NOT_NAMES = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'lock', 'using', 'fixed', 'return', 'nameof', 'typeof', 'sizeof', 'when', 'base', 'this'])

type Scope = 'top' | 'type' | 'enum' | 'body'

/** Types and members of a C# file, in order. Bodies of methods and accessors are skipped. */
export function outline(lines: readonly string[]): CsSymbol[] {
  const code = codeOnly(lines)
  const symbols: CsSymbol[] = []
  /** The kind of block each open brace started. */
  const stack: Scope[] = []
  let pending: Scope | null = null
  /** Names of the types the scanner is inside, innermost last, for telling constructors. */
  const typeNames: (string | null)[] = []
  let pendingType: string | null = null
  const scope = (): Scope => (stack.length ? stack[stack.length - 1] : 'top')
  /** `matched` is the declaration up to and including the name: the name is its last mention. */
  const add = (kind: SymbolKind, name: string, line: number, matched: string) =>
    symbols.push({ kind, name, line, col: Math.max(0, matched.lastIndexOf(name)), depth: stack.length })

  /** Open `(` of a declaration: its parameters on lines of their own are not fields. */
  let parens = 0

  code.forEach((raw, index) => {
    const line = index + 1
    const here = scope()
    const text = parenBelow(code, index) ? `${raw}(` : raw
    if (here !== 'body' && parens === 0 && text.trim()) {
      let m: RegExpExecArray | null
      if ((m = NAMESPACE_RE.exec(text))) {
        add('namespace', m[1], line, m[0])
        pending = 'top'
      } else if ((m = TYPE_RE.exec(text))) {
        const kind = m[1].startsWith('record') ? 'record' : (m[1] as SymbolKind)
        add(kind, m[2], line, m[0])
        pending = kind === 'enum' ? 'enum' : 'type'
        pendingType = m[2]
        const open = text.indexOf('{')
        if (kind === 'enum' && open !== -1) {
          const body = text.slice(open + 1, text.indexOf('}', open) === -1 ? undefined : text.indexOf('}', open))
          for (const part of body.split(',')) {
            const e = ENUM_MEMBER_RE.exec(part + ',')
            if (e && part.trim()) symbols.push({ kind: 'enumMember', name: e[1], line, col: open + 1 + body.indexOf(part) + part.indexOf(e[1]), depth: stack.length + 1 })
          }
        }
      } else if (here === 'enum') {
        for (const part of text.split(',')) {
          const e = ENUM_MEMBER_RE.exec(part + ',')
          if (e && part.trim()) add('enumMember', e[1], line, text.slice(0, text.indexOf(part) + part.indexOf(e[1]) + e[1].length))
        }
      } else if (here === 'type') {
        const ctor = CTOR_RE.exec(text)
        if (ctor && ctor[1] === typeNames[typeNames.length - 1]) {
          add('constructor', ctor[1], line, ctor[0])
          pending = 'body'
        } else if ((m = METHOD_RE.exec(text)) && !NOT_TYPES_ALL(m[1]) && !NOT_NAMES.has(m[2])) {
          add('method', m[2], line, m[0].slice(0, m[0].lastIndexOf('(')))
          pending = 'body'
        } else if ((m = PROPERTY_RE.exec(text)) && !NOT_TYPES_ALL(m[1])) {
          add('property', m[2], line, m[0])
          pending = 'body'
        } else if ((m = FIELD_RE.exec(text)) && !NOT_TYPES_ALL(m[2])) {
          add(m[1] ? 'event' : 'field', m[3], line, m[0])
        }
      }
    }
    for (const c of raw) {
      if (c === '(') parens++
      else if (c === ')') parens = Math.max(0, parens - 1)
      // Also after an unfinished `(`: the rest of the file is still read.
      else if (c === '{' || c === '}' || c === ';') parens = 0
      if (c === '{') {
        // A block nobody announced: inside a type it is a member body we skip.
        const opened = pending ?? (scope() === 'top' ? 'top' : 'body')
        stack.push(opened)
        typeNames.push(opened === 'type' || opened === 'enum' ? pendingType : (typeNames[typeNames.length - 1] ?? null))
        pending = null
        pendingType = null
      } else if (c === '}') {
        stack.pop()
        typeNames.pop()
      } else if (c === ';' && pending === 'body') {
        pending = null // an abstract or interface member, or an expression-bodied one
      }
    }
  })
  return symbols
}

/** The identifier around a column of a line, or null. */
export function wordAt(line: string, col: number): { word: string; start: number } | null {
  const isWord = (c: string | undefined) => c !== undefined && /\w/.test(c)
  let start = col
  if (!isWord(line[start]) && isWord(line[start - 1])) start--
  if (!isWord(line[start])) return null
  while (start > 0 && isWord(line[start - 1])) start--
  let end = start
  while (isWord(line[end])) end++
  const word = line.slice(start, end)
  return /^[A-Za-z_]/.test(word) ? { word, start } : null
}

/**
 * True when the name stands where a type does (`Health Health;`, `new Health(`, `List<Health>`),
 * so a field of the same name is not meant. `code` is the line with comments blanked.
 */
export function isTypePosition(code: string, start: number, name: string): boolean {
  const before = code.slice(0, start)
  const after = code.slice(start + name.length)
  if (/\bnew\s+$/.test(before) || (/\w<\s*$/.test(before) && /^\s*[>,]/.test(after))) return true
  return /^(?:<[\w\s,.<>[\]?]*>|\[[\s,]*\]|\?)*\s+(?!(?:is|as|in|and|or|when|switch|with)\b)[A-Za-z_]/.test(after)
}

/** Where declarations of `name` are, best first: types, then members. */
export function declarationsOf(name: string, symbols: readonly CsSymbol[]): CsSymbol[] {
  const rank = (s: CsSymbol) => (['class', 'struct', 'interface', 'enum', 'record'].includes(s.kind) ? 0 : s.kind === 'namespace' ? 2 : 1)
  return symbols.filter((s) => s.name === name && s.kind !== 'constructor').sort((a, b) => rank(a) - rank(b))
}

/** A block that can fold: line `start` stays visible, `start+1`..`end` hide. 1-based. */
export type Fold = { start: number; end: number; kind: 'type' | 'member' | 'region' | 'usings' | 'comment' | 'namespace' }

/** The line of the brace that closes the first `{` at or after `from`, or null. */
function closingLine(code: readonly string[], from: number, stopBefore: number): number | null {
  let depth = 0
  let opened = false
  for (let n = from; n <= code.length; n++) {
    if (!opened && n >= stopBefore) return null
    for (const c of code[n - 1]) {
      if (c === ';' && !opened && n > from) return null
      if (c === '{') {
        depth++
        opened = true
      } else if (c === '}' && opened) {
        depth--
        if (depth === 0) return n
      }
    }
  }
  return null
}

/**
 * What a declaration says before its name at `line`:`col`: attributes and modifiers, also on the
 * lines above. `code` has comments and strings blanked.
 */
export function declarationHead(code: readonly string[], line: number, col: number): string {
  const above = code.slice(Math.max(0, line - 6), line - 1)
  return [...above, (code[line - 1] ?? '').slice(0, col)].join('\n').split(/[;{}]/).pop() ?? ''
}

/**
 * The lines of the member around `line` when the name at `line`:`start` is one of its parameters
 * or local variables: nothing outside them can mean the same thing. `code` as above.
 */
export function localScope(code: readonly string[], symbols: readonly CsSymbol[], name: string, line: number, start: number): { start: number; end: number } | null {
  if (/\.\s*$/.test((code[line - 1] ?? '').slice(0, start))) return null
  if (symbols.some((s) => s.name === name && s.line === line && s.col === start)) return null
  const member = symbols.filter((s) => s.line <= line && (s.kind === 'method' || s.kind === 'constructor' || s.kind === 'property')).pop()
  if (!member) return null
  const next = symbols.find((s) => s.line > member.line)
  let end = closingLine(code, member.line, next ? next.line : code.length + 1)
  if (end === null) {
    // No braces: `=> …;` ends at its semicolon.
    end = member.line
    while (end < code.length && !code[end - 1].includes(';')) end++
  }
  if (line > end) return null
  const text = code.slice(member.line - 1, end).join('\n')
  const declared = new RegExp(`(?:^|[^\\w.])([A-Za-z_][\\w.]*)(?:<[^;{}()=]*>)?(?:\\[[,\\s]*\\])*\\??\\s+${name}\\s*(?=[=;,):]|in\\b|when\\b)`, 'g')
  for (const m of text.matchAll(declared)) if (m[1] === 'var' || (!NOT_TYPES_ALL(m[1]) && m[1] !== 'ref')) return { start: member.line, end }
  // Lambda parameters have no type: `x => …`, `(a, b) => …`.
  const lambda = new RegExp(`(?:^|[^\\w.])${name}\\s*=>|\\([^()]*\\b${name}\\b[^()]*\\)\\s*=>`)
  return !symbols.some((s) => s.name === name) && lambda.test(text) ? { start: member.line, end } : null
}

/** The lines of the declaration at `line` for a peek: docs and attributes above it, and its body. */
export function declarationBlock(lines: readonly string[], line: number, max = 400): { start: number; end: number } {
  const code = codeOnly(lines)
  let start = line
  while (start > 1 && /^\s*(\/\/\/|\[.*\]\s*$)/.test(lines[start - 2])) start--
  let end = line
  let depth = 0
  scan: for (let n = line; n <= code.length; n++) {
    end = n
    for (const c of code[n - 1]) {
      if (c === '{') depth++
      else if (c === '}' && --depth <= 0) break scan
      else if (c === ';' && depth === 0) break scan
    }
    // An enum member or a last parameter: no body follows.
    if (depth === 0 && /,\s*$/.test(code[n - 1])) break
  }
  return { start, end: Math.min(end, start + max - 1) }
}

/** Blocks a reader can fold: types, multi-line members, #region, a run of usings, /// docs. */
export function foldRanges(lines: readonly string[], symbols: readonly CsSymbol[] = outline(lines)): Fold[] {
  const code = codeOnly(lines)
  const folds: Fold[] = []
  // A run of `using` lines at the top.
  let first = 0
  let last = 0
  for (let n = 1; n <= lines.length; n++) {
    const t = lines[n - 1].trim()
    if (/^using\s+[\w.=\s]+;$/.test(t) || /^global\s+using\s/.test(t)) {
      if (!first) first = n
      last = n
    } else if (t && first) break
  }
  if (first && last > first) folds.push({ start: first, end: last, kind: 'usings' })
  // Members and types: from the declaration to its closing brace.
  symbols.forEach((s, i) => {
    if (s.kind === 'field' || s.kind === 'enumMember' || s.kind === 'event') return
    const next = symbols.slice(i + 1).find((o) => o.line > s.line)
    const end = closingLine(code, s.line, next ? next.line : lines.length + 1)
    if (end !== null && end > s.line) {
      const kind = s.kind === 'namespace' ? 'namespace' : ['class', 'struct', 'interface', 'enum', 'record'].includes(s.kind) ? 'type' : 'member'
      folds.push({ start: s.line, end, kind })
    }
  })
  // #region ... #endregion, nested.
  const regions: number[] = []
  lines.forEach((l, i) => {
    if (/^\s*#region\b/.test(l)) regions.push(i + 1)
    else if (/^\s*#endregion\b/.test(l) && regions.length) folds.push({ start: regions.pop()!, end: i + 1, kind: 'region' })
  })
  // Runs of /// documentation of three lines or more.
  let docStart = 0
  for (let n = 1; n <= lines.length + 1; n++) {
    const isDoc = n <= lines.length && /^\s*\/\/\//.test(lines[n - 1])
    if (isDoc && !docStart) docStart = n
    if (!isDoc && docStart) {
      if (n - 1 - docStart >= 2) folds.push({ start: docStart, end: n - 1, kind: 'comment' })
      docStart = 0
    }
  }
  return folds.sort((a, b) => a.start - b.start || b.end - a.end)
}

/** The declaration as written: from its line up to `{`, `;` or `=>`, joined: 4 lines, more while its parameters go on. */
export function signatureAt(lines: readonly string[], line: number): string {
  const parts: string[] = []
  let open = 0
  for (let n = line; n <= Math.min(lines.length, line + (open > 0 ? 20 : 3)); n++) {
    let text = lines[n - 1].trim()
    const stop = text.search(/\{|=>|;/)
    if (stop !== -1) text = text.slice(0, stop + (text[stop] === ';' ? 1 : 0)).trim()
    if (text) parts.push(text)
    if (stop !== -1) break
    open += text.split('(').length - text.split(')').length
  }
  return parts.join(' ').replace(/\s+/g, ' ').replace(/([\w>]) ?\( /g, '$1(').replace(/ \)/g, ')').slice(0, 300)
}

/** The `<summary>` (or the plain text) of the `///` comment right above a declaration and its attributes. */
export function docAbove(lines: readonly string[], line: number): string {
  let n = line - 1
  while (n >= 1 && /^\s*\[.*\]\s*$/.test(lines[n - 1])) n-- // attributes between doc and declaration
  const doc: string[] = []
  while (n >= 1 && /^\s*\/\/\//.test(lines[n - 1])) {
    doc.unshift(lines[n - 1].replace(/^\s*\/\/\/\s?/, ''))
    n--
  }
  if (!doc.length) return ''
  const xml = doc.join('\n')
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(xml)?.[1] ?? xml
  return summary
    .replace(/<(?:see|seealso|paramref|typeparamref)\s+(?:cref|name|langword)="([^"]*)"\s*\/>/g, (_, v: string) => v.replace(/^[A-Z]:/, ''))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

/**
 * Folds for languages without an outline: lines from an opening brace or bracket to its closing
 * one (`code` has comments and strings blanked), at least two lines apart.
 */
export function braceFolds(code: readonly string[]): Fold[] {
  const folds: Fold[] = []
  const stack: number[] = []
  code.forEach((line, i) => {
    for (const ch of line) {
      if (ch === '{' || ch === '[') stack.push(i + 1)
      else if ((ch === '}' || ch === ']') && stack.length) {
        const start = stack.pop()!
        if (i + 1 - start >= 2 && !folds.some((f) => f.start === start)) folds.push({ start, end: i + 1, kind: 'member' })
      }
    }
  })
  return folds.sort((a, b) => a.start - b.start)
}

/** Folds by indentation (YAML, Python, XML): a line and the deeper lines after it. */
export function indentFolds(lines: readonly string[]): Fold[] {
  const width = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, '    ').length
  const folds: Fold[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const base = width(lines[i])
    let end = i
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue
      if (width(lines[j]) <= base) break
      end = j
    }
    if (end - i >= 2) folds.push({ start: i + 1, end: end + 1, kind: 'member' })
  }
  return folds
}
