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
 * Enter: a new line with the current indent, one step deeper after an opening bracket. Between
 * `{` and `}` the closing bracket goes one line further down.
 */
export function newline(lines: readonly string[], s: Sel, unit = '    '): Edited {
  const [a] = ordered(s)
  const text = lines[a.line - 1] ?? ''
  const lead = /^[ \t]*/.exec(text)![0]
  const beforeCaret = text.slice(0, a.col)
  const afterCaret = isEmpty(s) ? text.slice(a.col) : ''
  const opens = /[{([]\s*$/.test(beforeCaret)
  const indent = lead.slice(0, Math.min(lead.length, a.col)) + (opens ? unit : '')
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
