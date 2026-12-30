// Checkpoints: every file of a repository as it is now, kept as a commit no branch knows about
// (refs/worktree/…, so each worktree has its own and `git push` leaves them alone). The person's
// index, branch and stash are never touched: all of this works on a copy of the index.
import { copyFile, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import * as os from 'node:os'
import * as nodePath from 'node:path'
import { run, type RunResult } from './exec'
import { gitFailure, safePath } from './gitops'
import { resolveInside } from './paths'

const REFS = 'refs/worktree/mini-ide'
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
/** New files above this size stay out of checkpoints: they would swell the repository. */
export const MAX_NEW_FILE = 20 * 1024 * 1024
const KEEP = { own: 30, auto: 10 }

export type Checkpoint = { id: string; at: number; label: string; auto: boolean }
export type ReviewFile = { path: string; kind: 'M' | 'A' | 'D'; added: number; removed: number; binary: boolean; /** Changes when the file does. */ stamp: string }
type Failed = { error: string }
type Git = (args: string[], input?: string) => Promise<RunResult>

class GitError extends Error {}

/**
 * Runs `work` with git on a copy of the index. Failures of git come back as `{ error }`. Unless
 * `store`, new objects go to the temporary folder too: looking at changes leaves nothing behind.
 */
async function onCopy<T>(cwd: string, signal: AbortSignal | undefined, store: boolean, work: (git: Git, dir: string) => Promise<T>): Promise<T | Failed> {
  const dir = await mkdtemp(nodePath.join(os.tmpdir(), 'mini-ide-index-'))
  try {
    const index = nodePath.join(dir, 'index')
    const env: Record<string, string> = {
      GIT_INDEX_FILE: index,
      GIT_LITERAL_PATHSPECS: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Mini IDE',
      GIT_AUTHOR_EMAIL: 'mini-ide@localhost',
      GIT_COMMITTER_NAME: 'Mini IDE',
      GIT_COMMITTER_EMAIL: 'mini-ide@localhost'
    }
    const git: Git = async (args, input) => {
      const r = await run('git', ['-c', 'core.quotepath=off', '-c', 'core.safecrlf=false', ...args], { cwd, signal, timeoutMs: 120_000, env, input })
      if (r.code !== 0) throw new GitError(gitFailure(r))
      return r
    }
    const real = nodePath.resolve(cwd, (await git(['rev-parse', '--git-path', 'index'])).stdout.trim())
    try {
      const { atime, mtime } = await stat(real)
      await copyFile(real, index)
      // Git rechecks files written as late as the index: the copy must not look newer.
      await utimes(index, atime, mtime)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e // no index yet: an empty repository
    }
    if (!store) {
      const objects = nodePath.resolve(cwd, (await git(['rev-parse', '--git-path', 'objects'])).stdout.trim())
      await mkdir(nodePath.join(dir, 'objects'))
      env.GIT_OBJECT_DIRECTORY = nodePath.join(dir, 'objects')
      env.GIT_ALTERNATE_OBJECT_DIRECTORIES = objects
    }
    return await work(git, dir)
  } catch (e) {
    if (e instanceof GitError) return { error: e.message }
    throw e
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Adds the new files to the copied index. */
async function addNew(git: Git, cwd: string): Promise<number> {
  // A repository inside this one is listed as `folder/`.
  const paths = (await git(['ls-files', '-o', '--exclude-standard', '-z'])).stdout.split('\0').filter((p) => p && !p.endsWith('/'))
  const add: string[] = []
  let skipped = 0
  for (let i = 0; i < paths.length; i += 64) {
    await Promise.all(paths.slice(i, i + 64).map(async (p) => {
      const size = await stat(nodePath.join(cwd, p)).then((s) => s.size, () => null)
      if (size === null) return
      if (size > MAX_NEW_FILE) skipped++
      else add.push(p)
    }))
  }
  // Not `git add`: it compares every path with every file, seconds in a large project.
  if (add.length) await git(['update-index', '--add', '--remove', '-z', '--stdin'], `${add.join('\0')}\0`)
  return skipped
}

export async function listCheckpoints(cwd: string, signal?: AbortSignal): Promise<Checkpoint[] | Failed> {
  const r = await run('git', ['--no-optional-locks', 'for-each-ref', '--sort=-refname', '--format=%(refname)%1f%(subject)%1f%(body)%1e', REFS], { cwd, signal })
  if (r.code !== 0) return { error: gitFailure(r) }
  return r.stdout.split('\x1e').map((s) => s.trim()).filter(Boolean).map((row) => {
    const [ref, label, body] = row.split('\x1f')
    const id = ref.slice(REFS.length + 1)
    return { id, at: Number(id), label, auto: body?.trim() === 'auto' }
  }).filter((c) => /^\d+$/.test(c.id))
}

const refOf = (id: string) => {
  if (!/^\d{1,16}$/.test(id)) throw new GitError('Unknown checkpoint')
  return `${REFS}/${id}`
}

/** Keeps everything as it is now. An automatic one is skipped when the newest already holds it. */
export async function createCheckpoint(cwd: string, label: string, auto = false, signal?: AbortSignal): Promise<{ id: string; skipped: number } | Failed> {
  const before = await listCheckpoints(cwd, signal)
  if ('error' in before) return before
  return onCopy(cwd, signal, true, async (git) => {
    await git(['add', '-u'])
    const skipped = await addNew(git, cwd)
    const tree = (await git(['write-tree'])).stdout.trim()
    if (auto && before[0]) {
      const last = (await git(['rev-parse', `${refOf(before[0].id)}^{tree}`])).stdout.trim()
      if (last === tree) return { id: before[0].id, skipped }
    }
    const head = await git(['rev-parse', '--verify', '-q', 'HEAD']).then((r) => ['-p', r.stdout.trim()], () => [])
    const title = label.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Checkpoint'
    const sha = (await git(['commit-tree', tree, ...head, '-m', title, ...(auto ? ['-m', 'auto'] : [])])).stdout.trim()
    const id = String(Math.max(Date.now(), Number(before[0]?.id ?? 0) + 1))
    await git(['update-ref', refOf(id), sha])
    for (const kind of [true, false]) {
      const same = before.filter((c) => c.auto === kind)
      const room = (kind ? KEEP.auto : KEEP.own) - (kind === auto ? 1 : 0)
      for (const old of same.slice(room)) await git(['update-ref', '-d', refOf(old.id)])
    }
    return { id, skipped }
  })
}

export async function deleteCheckpoint(cwd: string, id: string, signal?: AbortSignal): Promise<{ ok: true } | Failed> {
  return onCopy(cwd, signal, true, async (git) => {
    await git(['update-ref', '-d', refOf(id)])
    return { ok: true as const }
  })
}

/** What to compare with: a checkpoint, or for null the last commit (nothing before the first one). */
async function baseOf(git: Git, id: string | null): Promise<string> {
  if (id !== null) return (await git(['rev-parse', '--verify', '-q', `${refOf(id)}^{commit}`]).catch(() => { throw new GitError('This checkpoint no longer exists') })).stdout.trim()
  return git(['rev-parse', '--verify', '-q', 'HEAD']).then((r) => r.stdout.trim(), () => EMPTY_TREE)
}

/** Parses `git diff --raw --numstat -z --no-renames`. */
export function parseCompare(output: string): Omit<ReviewFile, 'stamp'>[] {
  const files = new Map<string, Omit<ReviewFile, 'stamp'>>()
  const parts = output.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const raw = /^:\d+ \d+ \S+ \S+ ([A-Z])\d*$/.exec(parts[i])
    if (raw) {
      const path = parts[++i]
      files.set(path, { path, kind: raw[1] === 'A' ? 'A' : raw[1] === 'D' ? 'D' : 'M', added: 0, removed: 0, binary: false })
      continue
    }
    const count = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(parts[i])
    const file = count && files.get(count[3])
    if (count && file) Object.assign(file, { added: Number(count[1]) || 0, removed: Number(count[2]) || 0, binary: count[1] === '-' })
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path))
}

const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-renames', '--ignore-submodules']

async function changesSince(git: Git, cwd: string, base: string) {
  const skipped = await addNew(git, cwd)
  return { files: parseCompare((await git([...DIFF, '--raw', '--numstat', '-z', base, '--'])).stdout), skipped }
}

/** Files that differ from the base, new and deleted ones too. */
export async function compare(cwd: string, id: string | null, signal?: AbortSignal): Promise<{ files: ReviewFile[]; skipped: number } | Failed> {
  return onCopy(cwd, signal, false, async (git) => {
    const { files, skipped } = await changesSince(git, cwd, await baseOf(git, id))
    const stamped = await Promise.all(files.map(async (f) => {
      const s = await stat(nodePath.join(cwd, f.path)).catch(() => null)
      return { ...f, stamp: s ? `${Math.round(s.mtimeMs)}:${s.size}` : 'gone' }
    }))
    return { files: stamped, skipped }
  })
}

/** A diff as its header and hunks, each ending with a line break. */
export function splitHunks(diff: string): { header: string; hunks: string[] } {
  const parts = diff.split(/^(?=@@ )/m)
  return { header: parts[0] ?? '', hunks: parts.slice(1) }
}

async function diffOf(git: Git, cwd: string, base: string, path: string): Promise<string> {
  if (!safePath(path)) throw new GitError('Bad file path')
  const known = (await git(['ls-files', '-z', '--', path])).stdout
  if (!known && await stat(nodePath.join(cwd, path)).then(() => true, () => false)) await git(['add', '-N', '--', path])
  return (await git([...DIFF, base, '--', path])).stdout
}

/** One file against the base. */
export async function compareFile(cwd: string, id: string | null, path: string, signal?: AbortSignal): Promise<{ hunks: string[]; binary: boolean } | Failed> {
  return onCopy(cwd, signal, false, async (git) => {
    const { header, hunks } = splitHunks(await diffOf(git, cwd, await baseOf(git, id), path))
    return { hunks, binary: !hunks.length && /^Binary files /m.test(header) }
  })
}

/**
 * Puts files back as they were in the base; files made since are deleted. Everything as it is now
 * is kept in an automatic checkpoint first, so this can be taken back too.
 */
export async function restoreFiles(cwd: string, id: string | null, paths: readonly string[], signal?: AbortSignal): Promise<{ restored: number; deleted: number } | Failed> {
  const safety = await createCheckpoint(cwd, 'Before restoring files', true, signal)
  if ('error' in safety) return safety
  return onCopy(cwd, signal, false, async (git) => {
    const base = await baseOf(git, id)
    const wanted = new Set(paths)
    const { files } = await changesSince(git, cwd, base)
    const chosen = files.filter((f) => wanted.has(f.path) && safePath(f.path))
    const back = chosen.filter((f) => f.kind !== 'A').map((f) => f.path)
    if (back.length) {
      await git(['read-tree', base])
      await git(['checkout-index', '-f', '-z', '--stdin'], `${back.join('\0')}\0`)
    }
    let deleted = 0
    for (const f of chosen.filter((c) => c.kind === 'A')) {
      await rm(await resolveInside(cwd, f.path), { force: true })
      deleted++
    }
    return { restored: back.length, deleted }
  })
}

/** Takes one hunk of a file's diff back. `hunk` is its text as shown: a file changed since is refused. */
export async function undoHunk(cwd: string, id: string | null, path: string, hunk: string, signal?: AbortSignal): Promise<{ ok: true } | Failed> {
  const safety = await createCheckpoint(cwd, `Before undoing a change in ${nodePath.posix.basename(path)}`, true, signal)
  if ('error' in safety) return safety
  return onCopy(cwd, signal, false, async (git, dir) => {
    const { header, hunks } = splitHunks(await diffOf(git, cwd, await baseOf(git, id), path))
    if (!hunks.includes(hunk)) throw new GitError('The file changed since: look at the new diff')
    if (hunk.includes('\uFFFD')) throw new GitError('This file is not UTF-8: restore the whole file instead')
    const patch = nodePath.join(dir, 'patch')
    await writeFile(patch, header + hunk)
    await git(['apply', '-R', '--whitespace=nowarn', patch])
    return { ok: true as const }
  })
}
