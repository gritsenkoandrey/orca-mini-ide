// `git status` for the "Changed" filter. Read-only: `--no-optional-locks` keeps git from even
// refreshing the index, and nothing here stages, resets or writes.
import { NO_MARKS, allAdded, parseUnifiedZero, type LineMarks } from './diff'
import type { Change, ChangeKind } from './changes'
import { isExcludedDir, isScript, type MiniIdeConfig } from './config'
import { run, type RunResult } from './exec'
import { readdir, readFile, stat } from 'node:fs/promises'
import * as nodePath from 'node:path'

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

/** Folders never searched for nested repositories: Unity's caches, builds and packages. */
const SKIP_DIRS = new Set(['library', 'temp', 'logs', 'obj', 'bin', 'build', 'builds', 'node_modules', 'packages', 'usersettings'])

const nestedCache = new Map<string, { at: number; repos: Promise<string[]> }>()

/**
 * Folders under `root` (relative, with `/`) that hold their own repository, up to `depth` levels
 * down: an opened folder may keep the Unity project and its `.git` one level deeper. Stops going
 * down at a repository. Cached for a minute.
 */
export function nestedRepos(root: string, depth = 3): Promise<string[]> {
  const cached = nestedCache.get(root)
  if (cached && Date.now() - cached.at < 60_000) return cached.repos
  const repos = (async () => {
    const found: string[] = []
    const visit = async (rel: string, level: number): Promise<void> => {
      if (found.length >= 20) return
      const entries = await readdir(nodePath.join(root, rel), { withFileTypes: true }).catch(() => [])
      if (rel && entries.some((e) => e.name === '.git')) {
        found.push(rel)
        return
      }
      if (level >= depth) return
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name.toLowerCase())) continue
        await visit(rel ? `${rel}/${e.name}` : e.name, level + 1)
      }
    }
    await visit('', 0)
    return found.sort()
  })()
  nestedCache.set(root, { at: Date.now(), repos })
  return repos
}

/**
 * Where to run git for a file of the project: the repository folder holding it (the project root,
 * or a nested repository), and the file's path from there.
 */
export async function repoOf(root: string, path: string): Promise<{ cwd: string; path: string }> {
  const nested = (await nestedRepos(root)).filter((r) => path.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0]
  return nested ? { cwd: nodePath.join(root, nested), path: path.slice(nested.length + 1) } : { cwd: root, path }
}

/**
 * Changes in the project. When the project folder is not in a repository, the repositories
 * inside it count instead, with paths from the project folder. Never rejects.
 */
export async function gitStatus(root: string, signal?: AbortSignal): Promise<GitStatus> {
  const own = await statusIn(root, signal)
  if (own.status !== 'not-repo') return own
  const repos = await nestedRepos(root)
  if (!repos.length) return own
  const changes: Change[] = []
  let ms = 0
  let failed: GitStatus | null = null
  for (const repo of repos) {
    const result = await statusIn(nodePath.join(root, repo), signal)
    if (result.status !== 'ok') {
      failed ??= result
      continue
    }
    ms += result.ms
    for (const c of result.changes) changes.push({ ...c, path: `${repo}/${c.path}`, ...(c.oldPath ? { oldPath: `${repo}/${c.oldPath}` } : {}) })
  }
  return failed && !changes.length && failed.status !== 'not-repo' ? failed : { status: 'ok', changes, ms }
}

/** Runs git in one folder. Never rejects; an abort comes back as an error. */
async function statusIn(root: string, signal?: AbortSignal): Promise<GitStatus> {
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

/** Parses `git diff --numstat -z`: counts by path, for a rename by its new path. Binary files are left out. */
export function parseNumstatZ(output: string): Map<string, { added: number; removed: number }> {
  const counts = new Map<string, { added: number; removed: number }>()
  const parts = output.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i])
    if (!m) continue
    // A rename: an empty path here, then the old and the new one.
    const path = m[3] || parts[(i += 2)]
    if (path && m[1] !== '-') counts.set(path, { added: Number(m[1]), removed: Number(m[2]) })
  }
  return counts
}

/** Above this many changed scripts the counts are left out: too slow, and nobody reads them. */
const COUNT_LIMIT = 300
const COUNT_BYTES = 2 * 1024 * 1024

async function linesOf(file: string): Promise<number | null> {
  try {
    if ((await stat(file)).size > COUNT_BYTES) return null
    const text = await readFile(file, 'utf8')
    if (text.includes('\0')) return null
    return text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  } catch {
    return null
  }
}

/** The same changes with the lines added and removed since the last commit. Read-only; never rejects. */
export async function withLineCounts(root: string, changes: readonly Change[], signal?: AbortSignal): Promise<Change[]> {
  if (!changes.length || changes.length > COUNT_LIMIT) return [...changes]
  const byRepo = new Map<string, { change: Change; path: string }[]>()
  for (const change of changes) {
    const { cwd, path } = await repoOf(root, change.path)
    byRepo.set(cwd, [...(byRepo.get(cwd) ?? []), { change, path }])
  }
  const counted = new Map<Change, { added: number; removed: number }>()
  for (const [cwd, list] of byRepo) {
    const paths = list.filter((e) => e.change.kind !== 'U').flatMap((e) => (e.change.oldPath ? [e.path, e.change.oldPath.slice(e.change.path.length - e.path.length)] : [e.path]))
    // Windows takes about 32,000 characters of arguments.
    const fits = paths.reduce((n, p) => n + p.length + 3, 0) < 24_000
    if (paths.length && fits) {
      const diff = await run(
        'git',
        ['--no-optional-locks', '--literal-pathspecs', 'diff', '--numstat', '-z', '-M', '--relative', '--no-ext-diff', '--no-textconv', 'HEAD', '--', ...paths],
        { cwd, signal, timeoutMs: 10_000 }
      )
      const counts = diff.code === 0 ? parseNumstatZ(diff.stdout) : null
      for (const e of list) {
        const n = counts?.get(e.path)
        if (n) counted.set(e.change, n)
      }
    }
    for (const e of list) {
      if (e.change.kind !== 'U' || signal?.aborted) continue
      const added = await linesOf(nodePath.join(cwd, e.path))
      if (added !== null) counted.set(e.change, { added, removed: 0 })
    }
  }
  return changes.map((c) => ({ ...c, ...counted.get(c) }))
}

/**
 * Changed lines of one saved file against HEAD, for the reader's gutter. Read-only, like
 * `gitStatus`. Untracked files are all new; ignored files, files outside a repository and a
 * missing Git give no marks.
 */
export async function lineMarks(project: string, file: string, lineCount: number, signal?: AbortSignal): Promise<LineMarks> {
  const { cwd: root, path } = await repoOf(project, file)
  const base = ['--no-optional-locks', '-c', 'core.quotepath=off']
  const tracked = await run('git', [...base, 'ls-files', '--error-unmatch', '--', path], { cwd: root, signal })
  if (tracked.code === 'ENOENT' || /not a git repository/i.test(tracked.stderr)) return NO_MARKS
  if (tracked.code !== 0) {
    const ignored = await run('git', [...base, 'check-ignore', '-q', '--', path], { cwd: root, signal })
    return ignored.code === 0 ? NO_MARKS : allAdded(lineCount)
  }
  const diff = await run('git', [...base, 'diff', '-U0', '--no-color', '--no-ext-diff', 'HEAD', '--', path], { cwd: root, signal })
  // No HEAD yet (a repository without commits): everything tracked is new.
  if (diff.code !== 0) return /HEAD|revision|ambiguous/i.test(diff.stderr) ? allAdded(lineCount) : NO_MARKS
  return parseUnifiedZero(diff.stdout)
}
