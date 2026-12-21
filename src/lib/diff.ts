// Changed lines of one file against HEAD, for the reader's gutter, from `git diff -U0`.

export type LineMarks = {
  /** 1-based lines that are new. */
  added: number[]
  /** 1-based lines that replaced old ones. */
  modified: number[]
  /** Lines after which old lines were removed (0: at the top). */
  deleted: number[]
}

export const NO_MARKS: LineMarks = { added: [], modified: [], deleted: [] }

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export function parseUnifiedZero(diff: string): LineMarks {
  const marks: LineMarks = { added: [], modified: [], deleted: [] }
  for (const line of diff.split('\n')) {
    const m = HUNK.exec(line)
    if (!m) continue
    const oldCount = m[2] === undefined ? 1 : Number(m[2])
    const start = Number(m[3])
    const newCount = m[4] === undefined ? 1 : Number(m[4])
    if (newCount === 0) {
      marks.deleted.push(start)
      continue
    }
    const into = oldCount === 0 ? marks.added : marks.modified
    for (let n = start; n < start + newCount; n++) into.push(n)
  }
  return marks
}

/** Every line new: a file Git does not track yet. */
export function allAdded(lineCount: number): LineMarks {
  return { added: Array.from({ length: lineCount }, (_, i) => i + 1), modified: [], deleted: [] }
}

/** One change of `git diff -U0`, with the old text it replaced. */
export type Hunk = {
  /** First new line (1-based); for a pure deletion, the line after which lines went. */
  newStart: number
  newCount: number
  oldStart: number
  /** The lines as they were in HEAD. */
  oldLines: string[]
  /** The lines as they are now. */
  newLines: string[]
}

export function parseHunks(diff: string): Hunk[] {
  const hunks: Hunk[] = []
  let current: Hunk | null = null
  for (const line of diff.split('\n')) {
    const m = HUNK.exec(line)
    if (m) {
      current = {
        oldStart: Number(m[1]),
        newStart: Number(m[3]),
        newCount: m[4] === undefined ? 1 : Number(m[4]),
        oldLines: [],
        newLines: []
      }
      hunks.push(current)
    } else if (current && line.startsWith('-') && !line.startsWith('---')) current.oldLines.push(line.slice(1).replace(/\r$/, ''))
    else if (current && line.startsWith('+') && !line.startsWith('+++')) current.newLines.push(line.slice(1).replace(/\r$/, ''))
  }
  return hunks
}

/** The change that covers `line`: its new lines, or the deletion mark right after `line`. */
export function hunkAt(hunks: readonly Hunk[], line: number): Hunk | null {
  return (
    hunks.find((h) => h.newCount > 0 && line >= h.newStart && line < h.newStart + h.newCount) ??
    hunks.find((h) => h.newCount === 0 && (h.newStart === line || (h.newStart === 0 && line === 1))) ??
    null
  )
}

/**
 * Line diff of `a` (old) and `b` (new) as `git diff -U0` hunks (Myers' algorithm, after trimming
 * the common start and end). `null` when the edit distance passes `maxCost`: too different to show.
 */
export function diffLines(a: readonly string[], b: readonly string[], maxCost = 20_000): Hunk[] | null {
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const A = a.slice(pre, a.length - suf)
  const B = b.slice(pre, b.length - suf)
  const n = A.length
  const m = B.length
  // Myers: furthest x on each diagonal k, one array per edit count d, for the backtrack.
  const max = n + m
  const offset = max + 1
  let v: Int32Array = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let done = n === 0 && m === 0
  for (let d = 0; d <= max && !done; d++) {
    if (d > maxCost) return null
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && A[x] === B[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        done = true
        break
      }
    }
  }
  trace.push(v.slice())
  // Walk back to an edit script of deleted old indexes and inserted new indexes.
  const deleted = new Set<number>()
  const inserted = new Set<number>()
  let x = n
  let y = m
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d--) {
    v = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? k + 1 : k - 1
    const prevX = v[offset + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x--
      y--
    }
    if (d === 0) break
    if (x === prevX) inserted.add(prevY)
    else deleted.add(prevX)
    x = prevX
    y = prevY
  }
  // Group into hunks: runs of deleted old lines and inserted new lines between equal lines.
  const hunks: Hunk[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && !deleted.has(i) && !inserted.has(j)) {
      i++
      j++
      continue
    }
    const oldLines: string[] = []
    const newLines: string[] = []
    const oldStart = i
    const newStart = j
    while (i < n && deleted.has(i)) oldLines.push(A[i++])
    while (j < m && inserted.has(j)) newLines.push(B[j++])
    while (i < n && deleted.has(i)) oldLines.push(A[i++])
    hunks.push({
      oldStart: pre + oldStart + (oldLines.length ? 1 : 0),
      newStart: pre + newStart + (newLines.length ? 1 : 0),
      newCount: newLines.length,
      oldLines,
      newLines
    })
  }
  return hunks
}

/** Gutter marks from hunks, as parseUnifiedZero gives them. */
export function marksOf(hunks: readonly Hunk[]): LineMarks {
  const marks: LineMarks = { added: [], modified: [], deleted: [] }
  for (const h of hunks) {
    if (h.newCount === 0) {
      marks.deleted.push(h.newStart)
      continue
    }
    const into = h.oldLines.length === 0 ? marks.added : marks.modified
    for (let n = h.newStart; n < h.newStart + h.newCount; n++) into.push(n)
  }
  return marks
}
