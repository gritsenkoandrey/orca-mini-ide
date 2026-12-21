// Turning a selection in the reader into lines of the source. Pure, so tests need no DOM.

/** A place in the text: 1-based line, 0-based column in UTF-16 units. */
export type Point = { line: number; col: number }

export type Picked = { startLine: number; endLine: number; code: string }

/**
 * The source text between two points, in either order. A selection that ends at the very start
 * of a line (a triple click, or dragging to the next line) does not count that line.
 */
export function pick(lines: readonly string[], a: Point, b: Point): Picked | null {
  let [start, end] = a.line < b.line || (a.line === b.line && a.col <= b.col) ? [a, b] : [b, a]
  if (end.line > start.line && end.col === 0) {
    end = { line: end.line - 1, col: lines[end.line - 2]?.length ?? 0 }
  }
  if (start.line < 1 || end.line > lines.length) return null
  if (start.line === end.line) {
    const code = lines[start.line - 1].slice(start.col, end.col)
    return code.trim() ? { startLine: start.line, endLine: end.line, code } : null
  }
  const parts = [lines[start.line - 1].slice(start.col)]
  for (let n = start.line + 1; n < end.line; n++) parts.push(lines[n - 1])
  parts.push(lines[end.line - 1].slice(0, end.col))
  const code = parts.join('\n')
  return code.trim() ? { startLine: start.line, endLine: end.line, code } : null
}

/**
 * The selected lines' common indentation goes. A first line without indentation (the selection
 * began mid-line) does not count.
 */
export function dedent(code: string): string {
  const lines = code.split('\n')
  let common: string | null = null
  const counted = /^[ \t]/.test(lines[0]) ? lines : lines.slice(1)
  for (const line of counted) {
    if (!line.trim()) continue
    const indent = /^[ \t]*/.exec(line)![0]
    if (common === null || indent.length < common.length) common = indent
  }
  if (!common) return code
  const strip = (l: string) => (l.startsWith(common!) ? l.slice(common!.length) : l.trimStart())
  return lines.map((l, i) => (i === 0 && counted !== lines ? l : strip(l))).join('\n')
}

/** Whole lines `from`..`to` (1-based, inclusive): what "send these lines" means. */
export function wholeLines(lines: readonly string[], from: number, to: number): Picked {
  const startLine = Math.max(1, Math.min(from, to))
  const endLine = Math.min(lines.length, Math.max(from, to))
  return { startLine, endLine, code: lines.slice(startLine - 1, endLine).join('\n') }
}
