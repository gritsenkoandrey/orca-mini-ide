// Smart selection (Shift+Alt+→): each step takes the next larger piece of code around the
// selection: a word, a call chain, an argument, what brackets hold, the lines, a member, a type.
import type { Fold } from '../src/lib/csharp'
import type { Point } from './selection'
import { ordered, type Sel } from './textedit'

type Span = [number, number]
const CLOSE: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

/**
 * The next larger selection, or null when everything is selected. `code` is the text with comments
 * and strings blanked, column for column.
 */
export function expandSelection(lines: readonly string[], code: readonly string[], folds: readonly Fold[], sel: Sel): Sel | null {
  const starts: number[] = []
  let length = 0
  for (const line of lines) {
    starts.push(length)
    length += line.length + 1
  }
  const text = lines.join('\n')
  const mask = code.join('\n')
  const offset = (p: Point) => starts[p.line - 1] + p.col
  const [from, to] = ordered(sel)
  const a = offset(from)
  const b = offset(to)
  const spans: Span[] = [[0, text.length]]
  const trimmed = (x: number, y: number): Span => {
    while (x < y && /\s/.test(text[x])) x++
    while (y > x && /\s/.test(text[y - 1])) y--
    return [x, y]
  }

  // Words, also inside strings and comments.
  let x = a
  let y = b
  while (x > 0 && /\w/.test(text[x - 1])) x--
  while (y < text.length && /\w/.test(text[y])) y++
  if (/^\w+$/.test(text.slice(x, y))) spans.push([x, y])

  // Strings on the line: first what is between the quotes.
  if (from.line === to.line) {
    const at = starts[from.line - 1]
    for (const m of lines[from.line - 1].matchAll(/[$@]*"(?:[^"\\]|\\.)*"/g)) {
      const open = at + m.index + m[0].indexOf('"')
      spans.push([open + 1, at + m.index + m[0].length - 1], [at + m.index, at + m.index + m[0].length])
    }
  }

  // Bracket pairs around the selection, and the argument it is in.
  const pairs = new Map<number, number>()
  const stack: { at: number; char: string; commas: number[] }[] = []
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i]
    if (c === '(' || c === '[' || c === '{') stack.push({ at: i, char: c, commas: [] })
    else if (c === ',') stack[stack.length - 1]?.commas.push(i)
    else if (CLOSE[c] && stack[stack.length - 1]?.char === CLOSE[c]) {
      const open = stack.pop()!
      pairs.set(open.at, i)
      if (open.at > a || i + 1 < b) continue
      spans.push([open.at, i + 1])
      if (open.at + 1 > a || i < b) continue
      spans.push(trimmed(open.at + 1, i))
      if (open.char === '{' || !open.commas.length) continue
      const edges = [open.at, ...open.commas, i]
      for (let n = 1; n < edges.length; n++) spans.push(trimmed(edges[n - 1] + 1, edges[n]))
    }
  }

  // A chain around the word: `transform.position`, `list.Find(…).name`.
  x = a
  y = b
  while (x > 0 && /[\w.]/.test(mask[x - 1])) x--
  for (;;) {
    while (y < mask.length && /[\w.]/.test(mask[y])) y++
    const end = pairs.get(y)
    if ((mask[y] !== '(' && mask[y] !== '[') || end === undefined || y === x) break
    spans.push([x, y])
    y = end + 1
  }
  if (/^[A-Za-z_]/.test(mask.slice(x, y))) spans.push([x, y])

  // The lines, then the blocks that hold them, with the attributes and docs above.
  spans.push(trimmed(starts[from.line - 1], starts[to.line - 1] + lines[to.line - 1].length))
  for (const f of folds) {
    if (f.start > from.line || f.end < to.line) continue
    let top = f.start
    while (top > 1 && /^\s*(\/\/\/|\[.*\]\s*$)/.test(lines[top - 2])) top--
    const end = starts[f.end - 1] + lines[f.end - 1].length
    spans.push(trimmed(starts[f.start - 1], end), trimmed(starts[top - 1], end))
  }

  let best: Span | null = null
  for (const s of spans) {
    if (s[0] > a || s[1] < b || s[1] - s[0] <= b - a) continue
    if (!best || s[1] - s[0] < best[1] - best[0]) best = s
  }
  if (!best) return null
  const point = (at: number): Point => {
    let line = starts.findIndex((s) => s > at)
    if (line === -1) line = starts.length
    return { line, col: at - starts[line - 1] }
  }
  return { anchor: point(best[0]), head: point(best[1]) }
}
