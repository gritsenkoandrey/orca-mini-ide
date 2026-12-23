// Text editing on an array of lines: carets, selections and edits. Pure, so tests need no DOM.
import type { Point } from './selection'

/** `anchor` stays put while Shift+arrows move `head`; equal points are a caret. */
export type Sel = { anchor: Point; head: Point }

/** The result of an edit: new lines and where the caret goes. */
export type Edited = { lines: string[]; caret: Point }

export const caretAt = (p: Point): Sel => ({ anchor: p, head: p })

export function isEmpty(s: Sel): boolean {
  return s.anchor.line === s.head.line && s.anchor.col === s.head.col
}

export function before(a: Point, b: Point): boolean {
  return a.line < b.line || (a.line === b.line && a.col < b.col)
}

/** Start and end of a selection, in document order. */
export function ordered(s: Sel): [Point, Point] {
  return before(s.head, s.anchor) ? [s.head, s.anchor] : [s.anchor, s.head]
}

/** A point moved inside the text: lines 1..n, columns 0..length. */
export function clamp(lines: readonly string[], p: Point): Point {
  const line = Math.max(1, Math.min(p.line, lines.length || 1))
  return { line, col: Math.max(0, Math.min(p.col, (lines[line - 1] ?? '').length)) }
}

export function textOf(lines: readonly string[], s: Sel): string {
  const [a, b] = ordered(s)
  if (a.line === b.line) return (lines[a.line - 1] ?? '').slice(a.col, b.col)
  const parts = [(lines[a.line - 1] ?? '').slice(a.col)]
  for (let n = a.line + 1; n < b.line; n++) parts.push(lines[n - 1])
  parts.push((lines[b.line - 1] ?? '').slice(0, b.col))
  return parts.join('\n')
}

/** Replaces the text between `from` and `to` (any order) with `text`; the caret ends after it. */
export function replace(lines: readonly string[], from: Point, to: Point, text: string): Edited {
  const [a, b] = before(to, from) ? [to, from] : [from, to]
  const head = (lines[a.line - 1] ?? '').slice(0, a.col)
  const tail = (lines[b.line - 1] ?? '').slice(b.col)
  const middle = text.replace(/\r\n?/g, '\n').split('\n')
  const last = middle.length - 1
  const caret = { line: a.line + last, col: (last ? 0 : head.length) + middle[last].length }
  middle[0] = head + middle[0]
  middle[last] += tail
  const next = [...lines]
  next.splice(a.line - 1, b.line - a.line + 1, ...middle)
  return { lines: next, caret }
}

const WORD = /[\p{L}\p{N}_]/u
const kindOf = (c: string | undefined) => (c === undefined ? 0 : /\s/.test(c) ? 1 : WORD.test(c) ? 2 : 3)

/** Ctrl+←: to the start of the word before the caret (whitespace skipped). */
export function wordLeft(lines: readonly string[], p: Point): Point {
  if (p.col === 0) return p.line > 1 ? { line: p.line - 1, col: lines[p.line - 2].length } : p
  const s = lines[p.line - 1]
  let i = p.col
  while (i > 0 && kindOf(s[i - 1]) === 1) i--
  const k = kindOf(s[i - 1])
  while (i > 0 && kindOf(s[i - 1]) === k) i--
  return { line: p.line, col: i }
}

/** Ctrl+→: to the end of the word after the caret (whitespace skipped). */
export function wordRight(lines: readonly string[], p: Point): Point {
  const s = lines[p.line - 1] ?? ''
  if (p.col >= s.length) return p.line < lines.length ? { line: p.line + 1, col: 0 } : p
  let i = p.col
  while (i < s.length && kindOf(s[i]) === 1) i++
  const k = kindOf(s[i])
  while (i < s.length && kindOf(s[i]) === k) i++
  return { line: p.line, col: i }
}

/** Home: to the first non-blank character, or to column 0 when already there. */
export function home(lines: readonly string[], p: Point): Point {
  const indent = /^[ \t]*/.exec(lines[p.line - 1] ?? '')![0].length
  return { line: p.line, col: p.col === indent ? 0 : indent }
}

export function left(lines: readonly string[], p: Point): Point {
  if (p.col > 0) return { line: p.line, col: p.col - 1 }
  return p.line > 1 ? { line: p.line - 1, col: lines[p.line - 2].length } : p
}

export function right(lines: readonly string[], p: Point): Point {
  if (p.col < (lines[p.line - 1] ?? '').length) return { line: p.line, col: p.col + 1 }
  return p.line < lines.length ? { line: p.line + 1, col: 0 } : p
}

/** Backspace: the selection, or the character (Ctrl: the word) before the caret. */
export function deleteBackward(lines: readonly string[], s: Sel, word = false, unit = '    '): Edited {
  if (!isEmpty(s)) return replace(lines, s.anchor, s.head, '')
  const p = s.head
  let from = word ? wordLeft(lines, p) : left(lines, p)
  // In the indentation, one Backspace takes a whole indent step.
  const text = lines[p.line - 1] ?? ''
  if (!word && p.col > 0 && unit !== '\t' && /^ +$/.test(text.slice(0, p.col))) {
    from = { line: p.line, col: p.col - (((p.col - 1) % unit.length) + 1) }
  }
  return replace(lines, from, p, '')
}

/** Delete: the selection, or the character (Ctrl: the word) after the caret. */
export function deleteForward(lines: readonly string[], s: Sel, word = false): Edited {
  if (!isEmpty(s)) return replace(lines, s.anchor, s.head, '')
  return replace(lines, s.head, word ? wordRight(lines, s.head) : right(lines, s.head), '')
}

/**
 * True when column `col` is inside a comment or a string. `code` is the line with those blanked
 * (codeOnly keeps the quotes of closed strings).
 */
export function insideText(line: string, code: string, col: number): boolean {
  const seen = code.slice(0, col)
  if (line.slice(seen.trimEnd().length, col).trim()) return true
  // Also when the character before the caret is blanked, or a string is open: `"|"`.
  if (col > 0 && line[col - 1] !== code[col - 1]) return true
  return (seen.match(/"/g)?.length ?? 0) % 2 === 1 || (seen.match(/'/g)?.length ?? 0) % 2 === 1
}

const CLOSER: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" }
const count = (s: string, c: string) => s.split(c).length - 1

/** A line's closing brackets of one kind all have their opening ones, and none is missing. */
const balanced = (code: string, open: string) => count(code, open) === count(code, CLOSER[open])

/** `if (…)`, `for (…)`, `else` and the like, with the body still to come on the next line. */
export function headsStatement(code: string): boolean {
  const text = code.trim()
  if (/^(\}\s*)?else$/.test(text) || text === 'do') return true
  if (!/^(\}\s*else\s+|else\s+)?(if|for|foreach|while|using|lock|fixed)\s*\(.*\)$/.test(text) || !balanced(text, '(')) return false
  // `if (a) Foo()` ends with a bracket too: the first one must close at the very end.
  let depth = 0
  for (let i = text.indexOf('('); i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return i === text.length - 1
  }
  return false
}

const leadOf = (s: string) => /^[ \t]*/.exec(s)![0]

/** The number of the last non-blank line before `line` (1-based), or 0. */
function lineAbove(code: readonly string[], line: number): number {
  let n = line - 1
  while (n > 0 && !code[n - 1].trim()) n--
  return n
}

/** The indent of the outermost brace-less `if`, `for`… whose body is `line`, or null. */
function headIndent(code: readonly string[], line: number): string | null {
  let found: string | null = null
  let lead = leadOf(code[line - 1])
  for (let n = lineAbove(code, line); n > 0 && headsStatement(code[n - 1]) && leadOf(code[n - 1]).length < lead.length; n = lineAbove(code, n)) {
    found = lead = leadOf(code[n - 1])
  }
  return found
}

/**
 * A typed character with an editor's help: `(` brings its `)`, a typed `)` steps over the one
 * already there, brackets and quotes go around a selection (`wrap`), `}` on a blank line goes one
 * step back and `{` under an `if (…)` lines up with it. `code` is the text with comments and
 * strings blanked, or null for a language without that help; `quotes` are the ones that pair up.
 */
export function typeChar(
  lines: readonly string[],
  s: Sel,
  ch: string,
  options: { code: readonly string[] | null; unit?: string; quotes?: string; wrap?: boolean }
): { lines: string[]; sel: Sel; moved?: boolean } {
  const { code, unit = '    ', quotes = '"\'', wrap = true } = options
  const plain = (text: string, back = 0) => {
    const r = replace(lines, s.anchor, s.head, text)
    return { lines: r.lines, sel: caretAt({ line: r.caret.line, col: r.caret.col - back }) }
  }
  const quote = ch === '"' || ch === "'"
  const opens = '([{'.includes(ch) || (quote && quotes.includes(ch))
  if (!isEmpty(s)) {
    if (!code || !opens) return plain(ch)
    if (!wrap) return plain(ch + CLOSER[ch], 1)
    const [a, b] = ordered(s)
    const r = replace(lines, a, b, ch + textOf(lines, s) + CLOSER[ch])
    const shift = (p: Point) => ({ line: p.line, col: p.line === a.line ? p.col + 1 : p.col })
    return { lines: r.lines, sel: { anchor: shift(s.anchor), head: shift(s.head) } }
  }
  const p = s.head
  const text = lines[p.line - 1] ?? ''
  const blankBefore = /^[ \t]*$/.test(text.slice(0, p.col))
  if (ch === '}' && p.col >= unit.length && blankBefore) {
    const r = replace(lines, { line: p.line, col: p.col - unit.length }, p, '}')
    return { lines: r.lines, sel: caretAt(r.caret) }
  }
  if (!code) return plain(ch)
  const mask = code[p.line - 1] ?? ''
  const next = text[p.col]
  const inside = insideText(text, mask, p.col)
  if (next === ch) {
    const over = quote ? quotes.includes(ch) && inside && mask[p.col] === ch && text[p.col - 1] !== '\\' : !inside && ')]}'.includes(ch) && balanced(mask, '([{'[')]}'.indexOf(ch)])
    if (over) return { lines: [...lines], sel: caretAt({ line: p.line, col: p.col + 1 }), moved: true }
  }
  if (!opens || inside) return plain(ch)
  // Before a word the person is wrapping it by hand; after one, a quote is an apostrophe.
  const room = next === undefined || /[\s)\]};,]/.test(next)
  if (!room || (quote && /[\p{L}\p{N}_"']/u.test(text[p.col - 1] ?? ''))) return plain(ch)
  if (ch === '{' && blankBefore && !text.slice(p.col).trim()) {
    const above = lineAbove(code, p.line)
    if (above && headsStatement(code[above - 1]) && leadOf(lines[above - 1]).length < p.col) {
      const lead = leadOf(lines[above - 1])
      const r = replace(lines, { line: p.line, col: 0 }, { line: p.line, col: text.length }, `${lead}{}`)
      return { lines: r.lines, sel: caretAt({ line: p.line, col: lead.length + 1 }) }
    }
  }
  return plain(ch + CLOSER[ch], 1)
}

/** The caret is in an empty pair, `(|)`: one Backspace takes both halves. */
export function inEmptyPair(lines: readonly string[], s: Sel, code: readonly string[]): boolean {
  if (!isEmpty(s) || !s.head.col) return false
  const text = lines[s.head.line - 1] ?? ''
  const mask = code[s.head.line - 1] ?? ''
  const open = text[s.head.col - 1]
  if (!(open in CLOSER) || text[s.head.col] !== CLOSER[open] || mask[s.head.col - 1] !== open || mask[s.head.col] !== CLOSER[open]) return false
  return open === '"' || open === "'" ? insideText(text, mask, s.head.col) : balanced(mask, open)
}

/**
 * Enter: a new line with the current indent, one step deeper after an opening bracket. Between
 * `{` and `}` the closing bracket goes one line further down. With `code` (the text with comments
 * and strings blanked) the line after `if (…)` goes one step deeper, and the one after its single
 * statement comes back.
 */
export function newline(lines: readonly string[], s: Sel, unit = '    ', code: readonly string[] | null = null): Edited {
  const [a] = ordered(s)
  const text = lines[a.line - 1] ?? ''
  const lead = /^[ \t]*/.exec(text)![0]
  const beforeCaret = text.slice(0, a.col)
  const afterCaret = isEmpty(s) ? text.slice(a.col) : ''
  const opens = /[{([]\s*$/.test(beforeCaret)
  let indent = lead.slice(0, Math.min(lead.length, a.col)) + (opens ? unit : '')
  if (code && !opens && a.col >= lead.length) {
    const mask = (code[a.line - 1] ?? '').slice(0, a.col)
    if (headsStatement(mask) && !/^\s*\{/.test(afterCaret)) indent = lead + unit
    else if (/;\s*$/.test(mask) && !afterCaret.trim()) indent = headIndent(code, a.line) ?? indent
  }
  if (opens && /^\s*[})\]]/.test(afterCaret)) {
    const r = replace(lines, s.anchor, s.head, `\n${indent}\n${lead}`)
    return { lines: r.lines, caret: { line: r.caret.line - 1, col: indent.length } }
  }
  return replace(lines, s.anchor, s.head, `\n${indent}`)
}

/** Tab with several lines selected, or Shift+Tab: shifts whole lines; the selection follows. */
export function shiftLines(lines: readonly string[], s: Sel, outdent: boolean, unit = '    '): { lines: string[]; sel: Sel } {
  const [a, b] = ordered(s)
  const last = b.line > a.line && b.col === 0 ? b.line - 1 : b.line
  const next = [...lines]
  const delta = new Map<number, number>()
  for (let n = a.line; n <= last; n++) {
    const text = next[n - 1]
    if (outdent) {
      const cut = /^(\t| {1,4})/.exec(text)?.[0].length ?? 0
      next[n - 1] = text.slice(cut)
      delta.set(n, -cut)
    } else if (text.trim()) {
      next[n - 1] = unit + text
      delta.set(n, unit.length)
    }
  }
  const move = (p: Point) => ({ line: p.line, col: Math.max(0, p.col + (p.col > 0 || outdent ? delta.get(p.line) ?? 0 : 0)) })
  return { lines: next, sel: { anchor: move(s.anchor), head: move(s.head) } }
}

/** The indent step of a file: a tab when its indented lines use tabs, else spaces of `size`. */
export function indentOf(lines: readonly string[], size = 4): string {
  let tabs = 0
  let spaces = 0
  for (const l of lines) {
    if (l.startsWith('\t')) tabs++
    else if (l.startsWith(' ')) spaces++
  }
  return tabs > spaces ? '\t' : ' '.repeat(size)
}

/** The line comment of a language (by Shiki id), or null when it has none. */
export function lineCommentOf(languageId: string): string | null {
  if (['csharp', 'shaderlab', 'hlsl', 'glsl', 'jsonc', 'javascript', 'typescript', 'css'].includes(languageId)) return languageId === 'css' ? null : '//'
  if (['python', 'yaml', 'shellscript', 'powershell'].includes(languageId)) return '#'
  if (languageId === 'ini') return ';'
  if (languageId === 'bat') return 'REM'
  return null
}

/** Lines a selection covers; one ending at column 0 of a later line leaves that line out. */
export function selectedLines(s: Sel): [number, number] {
  const [a, b] = ordered(s)
  return [a.line, b.line > a.line && b.col === 0 ? b.line - 1 : b.line]
}

/**
 * Ctrl+/: comments the selected lines at their common indent, or uncomments them when every
 * non-blank one is commented. The selection follows the text.
 */
export function toggleComment(lines: readonly string[], s: Sel, token: string): { lines: string[]; sel: Sel } {
  const [first, last] = selectedLines(s)
  const next = [...lines]
  const range = next.slice(first - 1, last)
  const filled = range.filter((l) => l.trim())
  const commented = filled.length > 0 && filled.every((l) => l.trimStart().startsWith(token))
  const indent = Math.min(...filled.map((l) => /^[ \t]*/.exec(l)![0].length), Infinity)
  const delta = new Map<number, [number, number]>()
  for (let n = first; n <= last; n++) {
    const text = next[n - 1]
    if (!text.trim()) continue
    if (commented) {
      const at = text.indexOf(token)
      const cut = token.length + (text[at + token.length] === ' ' ? 1 : 0)
      next[n - 1] = text.slice(0, at) + text.slice(at + cut)
      delta.set(n, [at, -cut])
    } else {
      const at = Number.isFinite(indent) ? indent : 0
      next[n - 1] = `${text.slice(0, at)}${token} ${text.slice(at)}`
      delta.set(n, [at, token.length + 1])
    }
  }
  const move = (p: Point): Point => {
    const d = delta.get(p.line)
    if (!d || p.col < d[0]) return p
    return { line: p.line, col: Math.max(d[0], p.col + d[1]) }
  }
  return { lines: next, sel: { anchor: move(s.anchor), head: move(s.head) } }
}

/** Alt+↑ / Alt+↓: the selected lines swap with the line above or below; null at the edge. */
export function moveLines(lines: readonly string[], s: Sel, down: boolean): { lines: string[]; sel: Sel } | null {
  const [first, last] = selectedLines(s)
  if (down ? last >= lines.length : first <= 1) return null
  const next = [...lines]
  const block = next.splice(first - 1, last - first + 1)
  next.splice(first - 1 + (down ? 1 : -1), 0, ...block)
  const shift = (p: Point): Point => ({ line: p.line + (down ? 1 : -1), col: p.col })
  return { lines: next, sel: { anchor: shift(s.anchor), head: shift(s.head) } }
}

/**
 * Line numbers after an edit that turned `before` lines into `after` ones: lines past the
 * changed part move by the difference; marks inside a removed part go.
 */
export function shiftMarks(marks: readonly number[], before: readonly string[], after: readonly string[]): number[] {
  let top = 0
  while (top < before.length && top < after.length && before[top] === after[top]) top++
  let bottom = 0
  while (bottom < before.length - top && bottom < after.length - top && before[before.length - 1 - bottom] === after[after.length - 1 - bottom]) bottom++
  const delta = after.length - before.length
  const out: number[] = []
  for (const m of marks) {
    if (m <= top) out.push(m)
    else if (m > before.length - bottom) out.push(m + delta)
    else if (delta >= 0 || m <= before.length - bottom + delta) out.push(m)
  }
  return [...new Set(out)].filter((m) => m >= 1 && m <= after.length).sort((a, b) => a - b)
}
