// Finding text in the reader's lines. Pure, so tests need no DOM.

export type Hit = { line: number; col: number; length: number }

export type FindOptions = { caseSensitive?: boolean; wholeWord?: boolean; limit?: number }

const isWord = (c: string | undefined) => c !== undefined && /\w/.test(c)

/** Every occurrence of `query` (literal) in `lines`, in order; at most `limit` (default 5000). */
export function findAll(lines: readonly string[], query: string, options: FindOptions = {}): Hit[] {
  const hits: Hit[] = []
  if (!query) return hits
  const limit = options.limit ?? 5000
  const needle = options.caseSensitive ? query : query.toLowerCase()
  for (let i = 0; i < lines.length && hits.length < limit; i++) {
    const hay = options.caseSensitive ? lines[i] : lines[i].toLowerCase()
    let at = hay.indexOf(needle)
    while (at !== -1 && hits.length < limit) {
      const whole = !options.wholeWord || (!isWord(hay[at - 1]) && !isWord(hay[at + needle.length]))
      if (whole) hits.push({ line: i + 1, col: at, length: needle.length })
      at = hay.indexOf(needle, at + Math.max(1, needle.length))
    }
  }
  return hits
}

/** The hit to jump to from a line: the first at or after it, wrapping around (`back`: before it). */
export function nearest(hits: readonly Hit[], line: number, back = false): number {
  if (!hits.length) return -1
  if (back) {
    for (let i = hits.length - 1; i >= 0; i--) if (hits[i].line < line) return i
    return hits.length - 1
  }
  const index = hits.findIndex((h) => h.line >= line)
  return index === -1 ? 0 : index
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', ')': '(', ']': '[', '}': '{' }
const OPENERS = '([{'

/**
 * The bracket at (`line`, `col`) or just before it, and its partner, in code with comments and
 * strings blanked (see codeOnly). Null when there is no bracket there or it has no partner.
 */
export function matchBracket(code: readonly string[], line: number, col: number): { a: Hit; b: Hit } | null {
  const text = code[line - 1] ?? ''
  let at = PAIRS[text[col]] ? col : PAIRS[text[col - 1]] ? col - 1 : -1
  if (at === -1) return null
  const open = text[at]
  const close = PAIRS[open]
  const forward = OPENERS.includes(open)
  let depth = 0
  let l = line
  let c = at
  for (let steps = 0; steps < 200_000; steps++) {
    const row = code[l - 1]
    if (row === undefined) return null
    const ch = row[c]
    if (ch === open) depth++
    else if (ch === close && --depth === 0) return { a: { line, col: at, length: 1 }, b: { line: l, col: c, length: 1 } }
    if (forward) {
      c++
      while (code[l - 1] !== undefined && c >= code[l - 1].length) {
        l++
        c = 0
      }
    } else {
      c--
      while (c < 0) {
        l--
        if (l < 1) return null
        c = code[l - 1].length - 1
      }
    }
  }
  return null
}

/** The file's indent width: 2 when the shallowest space indent is 2 columns, else 4. */
export function indentUnit(lines: readonly string[]): number {
  let smallest = Infinity
  for (const l of lines) {
    const m = /^( +)\S/.exec(l)
    if (m) smallest = Math.min(smallest, m[1].length)
  }
  return smallest === 2 ? 2 : 4
}

/** Indent levels per line for guides (`unit` columns a level; a tab is 4). Blank lines take the smaller of their neighbours. */
export function indentLevels(lines: readonly string[], unit = 4): number[] {
  const raw = lines.map((l) => {
    if (!l.trim()) return -1
    let cols = 0
    for (const ch of l) {
      if (ch === ' ') cols++
      else if (ch === '\t') cols += 4 - (cols % 4)
      else break
    }
    return Math.floor(cols / unit)
  })
  const out = raw.slice()
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== -1) continue
    let prev = i - 1
    while (prev >= 0 && raw[prev] === -1) prev--
    let next = i + 1
    while (next < raw.length && raw[next] === -1) next++
    out[i] = Math.min(prev >= 0 ? raw[prev] : 0, next < raw.length ? raw[next] : 0)
  }
  return out
}

/** Lines with `hits` (on the same lines and not overlapping) replaced by `replacement`. */
export function replaceHits(lines: readonly string[], hits: readonly Hit[], replacement: string): string[] {
  const next = [...lines]
  const sorted = [...hits].sort((a, b) => b.line - a.line || b.col - a.col)
  for (const h of sorted) {
    const text = next[h.line - 1]
    if (text === undefined) continue
    next[h.line - 1] = text.slice(0, h.col) + replacement + text.slice(h.col + h.length)
  }
  return next
}
