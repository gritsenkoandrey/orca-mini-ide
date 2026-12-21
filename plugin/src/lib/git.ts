// `git status` for the «Изменённые» filter. Read-only: `--no-optional-locks` keeps git from even
// refreshing the index, and nothing here stages, resets or writes.
import type { Change, ChangeKind } from './changes'
import { isExcludedDir, isScript, type MiniIdeConfig } from './config'
import { run, type RunResult } from './exec'

/** A raw porcelain v1 entry: XY, the path and, for renames and copies, the source path. */
export type RawEntry = { x: string; y: string; path: string; from?: string }

/** Parses `git status --porcelain=v1 -z`. Renames and copies carry `to\0from\0`. */
export function parsePorcelainZ(output: string): RawEntry[] {
  const parts = output.split('\0')
  const entries: RawEntry[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (part.length < 4 || part[2] !== ' ') continue
    const x = part[0]
    const y = part[1]
    const entry: RawEntry = { x, y, path: part.slice(3) }
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') entry.from = parts[++i]
    entries.push(entry)
  }
  return entries
}

const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/** The one letter for an XY pair. */
export function classify(x: string, y: string): ChangeKind {
  const xy = x + y
  if (UNMERGED.has(xy)) return '!'
  if (xy === '??') return 'U'
  if (y === 'D' || (x === 'D' && y === ' ')) return 'D'
  if (x === 'R' || y === 'R') return 'R'
  if (x === 'A' || x === 'C' || y === 'A') return 'A'
  return 'M'
}

/** When one path shows up twice (`D ` in the index and `??` on disk), the stronger one wins. */
const STRENGTH: Record<ChangeKind, number> = { '!': 6, U: 5, A: 4, R: 3, M: 2, D: 1 }

/**
 * Turns raw entries into one change per path inside the project. `prefix` is the project's
 * folder inside the repository (`git rev-parse --show-prefix`, with a trailing `/` or empty):
 * porcelain paths are always relative to the repository root.
 */
export function toChanges(entries: readonly RawEntry[], prefix: string): Change[] {
  const local = (p: string | undefined): string | null => {
    if (p === undefined) return null
    if (!prefix) return p
    return p.startsWith(prefix) ? p.slice(prefix.length) : null
  }
  const byPath = new Map<string, Change>()
  for (const entry of entries) {
    const path = local(entry.path)
    if (path === null || path === '' || path.endsWith('/')) continue
    const kind = classify(entry.x, entry.y)
    const change: Change = { path, kind, deleted: kind === 'D' }
    if (entry.from !== undefined && kind === 'R') change.oldPath = local(entry.from)
    const previous = byPath.get(path)
    if (!previous || STRENGTH[kind] > STRENGTH[previous.kind]) byPath.set(path, change)
  }
  return [...byPath.values()]
}

/** Changes to scripts only, outside excluded folders. A rename counts if either side is a script. */
export function scriptChanges(changes: readonly Change[], config: MiniIdeConfig): Change[] {
  const wanted = (p: string): boolean => {
    const parts = p.split('/')
    const name = parts[parts.length - 1]
    return isScript(name, config) && !parts.slice(0, -1).some((d) => isExcludedDir(d, config))
  }
  return changes.filter((c) => wanted(c.path) || (c.oldPath ? wanted(c.oldPath) : false))
}

export type GitStatus =
  | { status: 'ok'; changes: Change[]; ms: number }
  | { status: 'no-git' }
  | { status: 'not-repo' }
  | { status: 'error'; message: string }

function failure(result: RunResult): string {
  return (result.stderr.trim() || String(result.code)).split('\n')[0].slice(0, 300)
}

/** Runs git in the project root. Never rejects; an abort comes back as an error. */
export async function gitStatus(root: string, signal?: AbortSignal): Promise<GitStatus> {
  const base = ['--no-optional-locks', '-c', 'core.quotepath=off']
  const prefix = await run('git', [...base, 'rev-parse', '--show-prefix'], { cwd: root, signal })
  if (prefix.code === 'ENOENT') return { status: 'no-git' }
  if (prefix.code !== 0) {
    return /not a git repository/i.test(prefix.stderr) ? { status: 'not-repo' } : { status: 'error', message: failure(prefix) }
  }
  const status = await run(
    'git',
    [...base, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'],
    { cwd: root, signal, timeoutMs: 30_000 }
  )
  if (status.code !== 0) return { status: 'error', message: failure(status) }
  return { status: 'ok', changes: toChanges(parsePorcelainZ(status.stdout), prefix.stdout.trim()), ms: prefix.ms + status.ms }
}
