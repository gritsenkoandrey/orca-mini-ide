// Code templates for autocomplete, as Rider's live templates: `for` + Enter writes the whole loop
// and Tab goes through the parts to fill in. Pure, for tests.

export type Template = {
  receiver?: number
  name: string
  detail: string
  /** `${n:text}` is a part to fill in (visited 1, 2, …), `$0` where the caret ends. `\t` is an indent step. */
  body: string
  /** Declarations may follow modifiers (`public class`); statements only start a line. */
  scope: 'statement' | 'declaration'
}

const BLOCK = '\n{\n\t$0\n}'

export const TEMPLATES: readonly Template[] = [
  { name: 'for', detail: 'for (i++) { }', body: `for (int INDEX = 0; INDEX < \${1:length}; INDEX++)${BLOCK}`, scope: 'statement' },
  { name: 'forr', detail: 'for (i--) { }', body: `for (int INDEX = \${1:length} - 1; INDEX >= 0; INDEX--)${BLOCK}`, scope: 'statement' },
  { name: 'foreach', detail: 'foreach (in) { }', body: `foreach (var \${2:item} in \${1:collection})${BLOCK}`, scope: 'statement' },
  { name: 'while', detail: 'while () { }', body: `while (\${1:true})${BLOCK}`, scope: 'statement' },
  { name: 'do', detail: 'do { } while ()', body: 'do\n{\n\t$0\n} while (${1:true});', scope: 'statement' },
  { name: 'if', detail: 'if () { }', body: `if (\${1:true})${BLOCK}`, scope: 'statement' },
  { name: 'else', detail: 'else { }', body: `else${BLOCK}`, scope: 'statement' },
  { name: 'elif', detail: 'else if () { }', body: `else if (\${1:true})${BLOCK}`, scope: 'statement' },
  { name: 'switch', detail: 'switch () { }', body: 'switch (${1:value})\n{\n\tcase ${2:0}:\n\t\t$0\n\t\tbreak;\n\tdefault:\n\t\tbreak;\n}', scope: 'statement' },
  { name: 'try', detail: 'try { } catch { }', body: 'try\n{\n\t$0\n}\ncatch (${1:System.Exception} e)\n{\n\tDebug.LogException(e);\n}', scope: 'statement' },
  { name: 'tryf', detail: 'try { } finally { }', body: 'try\n{\n\t$0\n}\nfinally\n{\n\t${1}\n}', scope: 'statement' },
  { name: 'using', detail: 'using () { }', body: `using (\${1:resource})${BLOCK}`, scope: 'statement' },
  { name: 'lock', detail: 'lock () { }', body: `lock (\${1:sync})${BLOCK}`, scope: 'statement' },
  { name: 'log', detail: 'Debug.Log()', body: 'Debug.Log(${1:message});$0', scope: 'statement' },
  { name: 'prop', detail: 'property', body: 'PUBLIC${1:int} ${2:Value} { get; set; }$0', scope: 'declaration' },
  { name: 'propg', detail: 'property, private set', body: 'PUBLIC${1:int} ${2:Value} { get; private set; }$0', scope: 'declaration' },
  { name: 'sfield', detail: '[SerializeField] field', body: '[SerializeField] private ${1:int} ${2:value};$0', scope: 'statement' },
  { name: 'coroutine', detail: 'IEnumerator method', body: 'PRIVATEIEnumerator ${1:Routine}()\n{\n\t$0\n\tyield return null;\n}', scope: 'declaration' },
  { name: 'ctor', detail: 'constructor', body: `PUBLICTYPE(\${1})${BLOCK}`, scope: 'declaration' },
  { name: 'class', detail: 'class { }', body: `class \${1:Name}${BLOCK}`, scope: 'declaration' },
  { name: 'struct', detail: 'struct { }', body: `struct \${1:Name}${BLOCK}`, scope: 'declaration' },
  { name: 'interface', detail: 'interface { }', body: `interface \${1:IName}${BLOCK}`, scope: 'declaration' },
  { name: 'enum', detail: 'enum { }', body: `enum \${1:Name}${BLOCK}`, scope: 'declaration' }
]

const MODIFIERS = /^\s*((public|private|protected|internal|static|sealed|abstract|partial|readonly|override|virtual|new)\s+)+$/

/**
 * Templates that fit where a word starts, from the code before it on the line (comments and
 * strings blanked): `x = for` or `// for` gets none.
 */
export function templatesAt(codeBefore: string): Template[] {
  if (/^\s*$/.test(codeBefore) || /[{};]\s*$/.test(codeBefore)) return [...TEMPLATES]
  if (/(^|[\s}])else\s+$/.test(codeBefore)) return TEMPLATES.filter((t) => t.name === 'if')
  if (MODIFIERS.test(codeBefore)) return TEMPLATES.filter((t) => t.scope === 'declaration')
  return []
}

/** `i`, or the next of `j`, `k`… when a loop around `line` (1-based) already uses it. */
export function loopVariable(code: readonly string[], line: number): string {
  const indentOf = (s: string) => /^\s*/.exec(s)![0].replace(/\t/g, '    ').length
  const used = new Set<string>()
  let depth = indentOf(code[line - 1] ?? '')
  for (let n = line - 1; n >= 1 && depth > 0; n--) {
    const text = code[n - 1]
    if (!text.trim() || indentOf(text) >= depth) continue
    depth = indentOf(text)
    // `{` on its own line: the loop's header is above it, at the same depth.
    if (/^\s*\{\s*$/.test(text)) depth++
    for (const m of text.matchAll(/\bfor\s*\(\s*\w+\s+(\w+)/g)) used.add(m[1])
  }
  return ['i', 'j', 'k', 'm', 'n'].find((v) => !used.has(v)) ?? 'i'
}

export type Range = { from: number; to: number }
/** Text to insert, and the parts to visit as offsets in it; the last one is where the caret ends. */
export type Expanded = { text: string; stops: Range[] }

export function expandTemplate(t: Template, options: { indent: string; unit: string; index?: string; typeName?: string; modified?: boolean }): Expanded {
  const source = (t.receiver ? t.body : t.body
    .replace(/PUBLIC/g, options.modified ? '' : 'public ')
    .replace(/PRIVATE/g, options.modified ? '' : 'private ')
    .replace(/INDEX/g, options.index ?? 'i')
    .replace(/TYPE/g, options.typeName ?? 'ClassName'))
    .replace(/\t/g, () => options.unit)
    .replace(/\n/g, () => `\n${options.indent}`)
  const stops = new Map<number, Range>()
  let text = ''
  let at = 0
  for (const m of source.matchAll(/\$\{(\d)(?::([^}]*))?\}|\$0/g)) {
    text += source.slice(at, m.index)
    const value = m[2] ?? ''
    stops.set(m[1] ? Number(m[1]) : 10, { from: text.length, to: text.length + value.length })
    text += value
    at = m.index + m[0].length
  }
  text += source.slice(at)
  return { text, stops: [...stops.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r) }
}

/** Where ranges of `before` are in `after`, one edit later; a range the edit cut into is dropped (null). */
export function shiftRanges(ranges: readonly Range[], before: string, after: string): (Range | null)[] {
  const max = Math.min(before.length, after.length)
  let top = 0
  while (top < max && before[top] === after[top]) top++
  let bottom = 0
  while (bottom < max - top && before[before.length - 1 - bottom] === after[after.length - 1 - bottom]) bottom++
  const end = before.length - bottom
  const delta = after.length - before.length
  return ranges.map((r) => {
    if (r.from >= end) return { from: r.from + delta, to: r.to + delta }
    if (r.to <= top) return r
    // An edit inside a range makes it longer or shorter.
    return r.from <= top && r.to >= end ? { from: r.from, to: r.to + delta } : null
  })
}
