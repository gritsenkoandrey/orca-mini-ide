// Literal text search over saved files, in Node. Reads files a few at a time, counts every match
// for the totals, and keeps the first `limit` for display.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { CancelledError } from './cancel'

export type TextQuery = {
  text: string
  caseSensitive: boolean
  wholeWord: boolean
}

export type TextMatch = {
  /** Project-relative path with `/`. */
  path: string
  /** 1-based. */
  line: number
  /** 1-based, in UTF-16 code units of the line. */
  column: number
  /** The line around the match, trimmed and shortened. */
  preview: string
}

export type SearchResult = {
  matches: TextMatch[]
  /** Every match, shown or not. */
  matchCount: number
  /** Files with at least one match. */
  fileCount: number
  /** Files searched. */
  searched: number
  /** Files skipped: unreadable or larger than `maxFileBytes`. */
  skipped: number
  ms: number
}

export type SearchOptions = {
  limit: number
  signal?: AbortSignal
  /** Files read at once. */
  concurrency?: number
  maxFileBytes?: number
}

const WORD_CHAR = /[\p{L}\p{N}_]/u
export const PREVIEW_MAX = 160
const DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch)
}

/** Columns (0-based) of every match of the query in `line`. */
export function findInLine(line: string, query: TextQuery): number[] {
  const needle = query.caseSensitive ? query.text : query.text.toLowerCase()
  if (!needle) return []
  const hay = query.caseSensitive ? line : line.toLowerCase()
  // Lower-casing can change length for a few characters; then positions would drift, so fall back.
  const sameLength = hay.length === line.length
  const found: number[] = []
  let from = 0
  for (;;) {
    const at = hay.indexOf(needle, from)
    if (at < 0) break
    const end = at + needle.length
    const ok =
      !query.wholeWord ||
      !sameLength ||
      ((!isWordChar(needle[0]) || !isWordChar(line[at - 1])) && (!isWordChar(needle[needle.length - 1]) || !isWordChar(line[end])))
    if (ok) found.push(at)
    from = at + Math.max(1, needle.length)
  }
  return found
}

/** The line shortened around a match so the match stays visible. */
export function previewOf(line: string, column: number): string {
  const trimmedStart = line.length - line.trimStart().length
  let start = Math.max(trimmedStart, 0)
  let text = line.slice(start).trimEnd()
  const matchAt = column - start
  if (text.length <= PREVIEW_MAX) return text
  // Keep some context before the match, then cut the end.
  const before = Math.max(0, matchAt - 40)
  text = text.slice(before)
  start += before
  const shortened = text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1)}…` : text
  return before > 0 ? `…${shortened}` : shortened
}

/** Searches `files` (project-relative) under `root`, in order. */
export async function searchFiles(
  root: string,
  files: readonly string[],
  query: TextQuery,
  options: SearchOptions
): Promise<SearchResult> {
  const started = Date.now()
  const concurrency = options.concurrency ?? 16
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  // Results per file index, so the output keeps the files' order whatever finishes first.
  const perFile: (TextMatch[] | null)[] = new Array(files.length).fill(null)
  const counts = new Array<number>(files.length).fill(0)
  let skipped = 0
  let next = 0

  async function worker(): Promise<void> {
    while (next < files.length) {
      if (options.signal?.aborted) throw new CancelledError()
      const i = next++
      const rel = files[i]
      let text: string
      try {
        const full = path.join(root, ...rel.split('/'))
        const stat = await fs.stat(full)
        if (!stat.isFile() || stat.size > maxBytes) {
          skipped++
          continue
        }
        text = await fs.readFile(full, 'utf8')
      } catch {
        skipped++
        continue
      }
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
      const lines = text.split(/\r?\n/)
      const found: TextMatch[] = []
      for (let l = 0; l < lines.length; l++) {
        for (const at of findInLine(lines[l], query)) {
          counts[i]++
          // Keep at most `limit` per file; the global cut happens below.
          if (found.length < options.limit) {
            found.push({ path: rel, line: l + 1, column: at + 1, preview: previewOf(lines[l], at) })
          }
        }
      }
      perFile[i] = found
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, () => worker()))
  if (options.signal?.aborted) throw new CancelledError()

  const matches: TextMatch[] = []
  let matchCount = 0
  let fileCount = 0
  for (let i = 0; i < files.length; i++) {
    matchCount += counts[i]
    if (counts[i] > 0) fileCount++
    for (const m of perFile[i] ?? []) {
      if (matches.length >= options.limit) break
      matches.push(m)
    }
  }
  return { matches, matchCount, fileCount, searched: files.length - skipped, skipped, ms: Date.now() - started }
}
