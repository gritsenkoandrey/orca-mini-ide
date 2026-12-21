// The Git view of the Scripts panel: status with the branch, staging, commit, pull and push, and
// the history. Unlike git.ts this module writes, but only on a request the person made by pressing
// a button; nothing here runs on its own. Parsers are pure, the rest runs git in one repository.
import { readFile, rm } from 'node:fs/promises'
import * as nodePath from 'node:path'
import { classify, parsePorcelainZ } from './git'
import { run, type RunResult } from './exec'

export type FileKind = 'M' | 'A' | 'D' | 'R' | 'U' | '!'

/** One side of a changed file: staged (index) or unstaged (working tree). Paths from the repository. */
export type GitFile = { path: string; from?: string; kind: FileKind }

export type BranchInfo = {
  /** Null when HEAD is detached. */
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  /** A repository without commits yet. */
  initial: boolean
  /** The upstream branch was deleted on the remote. */
  gone: boolean
}

export type RepoStatus = BranchInfo & { staged: GitFile[]; unstaged: GitFile[] }

export type Commit = { sha: string; short: string; author: string; at: number; refs: string[]; subject: string }

const NO_BRANCH: BranchInfo = { branch: null, upstream: null, ahead: 0, behind: 0, initial: false, gone: false }

/** Parses the `## …` line of `git status --branch`. */
export function parseBranchHeader(line: string): BranchInfo {
  const text = line.replace(/^## /, '')
  const initial = /^(No commits yet on|Initial commit on) /.exec(text)
  if (initial) return { ...NO_BRANCH, branch: text.slice(initial[0].length).trim(), initial: true }
  if (/^HEAD \(no branch\)/.test(text)) return { ...NO_BRANCH }
  const m = /^(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(text)
  if (!m) return { ...NO_BRANCH }
  const info: BranchInfo = { ...NO_BRANCH, branch: m[1], upstream: m[2] ?? null }
  for (const part of (m[3] ?? '').split(',').map((s) => s.trim())) {
    const n = /^(ahead|behind) (\d+)$/.exec(part)
    if (n) info[n[1] as 'ahead' | 'behind'] = Number(n[2])
    if (part === 'gone') info.gone = true
  }
  return info
}

const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/** Parses `git status --porcelain=v1 -z --branch` into the branch and both sides of the changes. */
export function parseStatus(output: string): RepoStatus {
  let rest = output
  let branch = { ...NO_BRANCH }
  if (rest.startsWith('## ')) {
    const end = rest.indexOf('\0')
    branch = parseBranchHeader(end < 0 ? rest : rest.slice(0, end))
    rest = end < 0 ? '' : rest.slice(end + 1)
  }
  const staged: GitFile[] = []
  const unstaged: GitFile[] = []
  for (const e of parsePorcelainZ(rest)) {
    const from = e.from ? { from: e.from } : {}
    if (UNMERGED.has(e.x + e.y)) {
      unstaged.push({ path: e.path, kind: '!' })
      continue
    }
    if (e.x === '?' && e.y === '?') {
      unstaged.push({ path: e.path, kind: 'U' })
      continue
    }
    if (e.x !== ' ' && e.x !== '?' && e.x !== '!') staged.push({ path: e.path, ...from, kind: classify(e.x, ' ') as FileKind })
    if (e.y !== ' ' && e.y !== '?' && e.y !== '!') unstaged.push({ path: e.path, kind: e.y === 'D' ? 'D' : 'M' })
  }
  return { ...branch, staged, unstaged }
}

const UNIT = '\x1f'
const RECORD = '\x1e'
export const LOG_FORMAT = `%H${UNIT}%h${UNIT}%an${UNIT}%at${UNIT}%D${UNIT}%s${RECORD}`

/** Parses `git log --format=LOG_FORMAT`. */
export function parseLog(output: string): Commit[] {
  return output
    .split(RECORD)
    .map((r) => r.replace(/^\s+/, ''))
    .filter((r) => r.includes(UNIT))
    .map((r) => {
      const [sha, short, author, at, refs, subject] = r.split(UNIT)
      return {
        sha,
        short,
        author,
        at: Number(at) * 1000,
        refs: refs
          ? refs
              .split(',')
              .map((s) => s.trim().replace(/^HEAD -> /, ''))
              .filter((s) => s && s !== 'HEAD')
          : [],
        subject: subject ?? ''
      }
    })
}

/** Parses `git show --name-status -z --format=`: `M\0path\0`, `R100\0old\0new\0`. */
export function parseNameStatus(output: string): GitFile[] {
  const parts = output.replace(/^\s+/, '').split('\0')
  const files: GitFile[] = []
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i]
    if (!/^[MADRCTU]\d*$/.test(code)) continue
    if (code[0] === 'R' || code[0] === 'C') {
      const from = parts[++i]
      const path = parts[++i]
      if (path) files.push({ path, from, kind: code[0] === 'R' ? 'R' : 'A' })
    } else {
      const path = parts[++i]
      if (path) files.push({ path, kind: code[0] === 'A' ? 'A' : code[0] === 'D' ? 'D' : 'M' })
    }
  }
  return files
}

/** The first useful line of a failed git run, for the panel. */
export function gitFailure(result: RunResult): string {
  if (result.code === 'ENOENT') return 'Git is not installed or not on PATH'
  if (result.code === 'ETIMEDOUT') return 'Git took too long'
  if (result.code === 'ABORT_ERR') return 'Cancelled'
  const lines = `${result.stderr}\n${result.stdout}`
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^hint:/i.test(l))
  const line = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[0] ?? `git exited with ${result.code}`
  return line.replace(/^(fatal|error):\s*/i, '').slice(0, 300)
}

/** A repository-relative path that stays inside the repository. */
export function safePath(path: string): boolean {
  if (!path || path.includes('\0') || nodePath.isAbsolute(path) || /^[a-zA-Z]:/.test(path)) return false
  return !path.split(/[\\/]/).includes('..')
}

const BASE = ['--no-optional-locks', '-c', 'core.quotepath=off']
/** Network commands must never wait for a password typed into a terminal nobody sees. */
const QUIET = { GIT_TERMINAL_PROMPT: '0' }

function git(cwd: string, args: string[], signal?: AbortSignal, timeoutMs = 30_000): Promise<RunResult> {
  return run('git', [...BASE, ...args], { cwd, signal, timeoutMs, env: QUIET })
}

type Done = { ok: true } | { ok: false; reason: string }
const done = (r: RunResult): Done => (r.code === 0 ? { ok: true } : { ok: false, reason: gitFailure(r) })

export async function repoStatus(cwd: string, signal?: AbortSignal): Promise<RepoStatus | { error: string }> {
  const r = await git(cwd, ['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all'], signal)
  return r.code === 0 ? parseStatus(r.stdout) : { error: gitFailure(r) }
}

function check(paths: readonly string[]): Done | null {
  return paths.length && paths.every(safePath) ? null : { ok: false, reason: 'Bad file path' }
}

export async function stage(cwd: string, paths: readonly string[], signal?: AbortSignal): Promise<Done> {
  return check(paths) ?? done(await git(cwd, ['add', '-A', '--', ...paths], signal))
}

export async function unstage(cwd: string, paths: readonly string[], signal?: AbortSignal): Promise<Done> {
  const bad = check(paths)
  if (bad) return bad
  const head = await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], signal)
  // Before the first commit there is nothing to reset to: take the files out of the index.
  if (head.code !== 0) return done(await git(cwd, ['rm', '--cached', '-r', '-q', '--', ...paths], signal))
  return done(await git(cwd, ['reset', '-q', 'HEAD', '--', ...paths], signal))
}

/**
 * Throws away unstaged changes: tracked files go back to their staged (or committed) state,
 * untracked files are deleted. Staged changes stay.
 */
export async function discard(cwd: string, files: readonly GitFile[], signal?: AbortSignal): Promise<Done> {
  const bad = check(files.map((f) => f.path))
  if (bad) return bad
  const tracked = files.filter((f) => f.kind !== 'U').map((f) => f.path)
  if (tracked.length) {
    const r = await git(cwd, ['checkout', '-q', '--', ...tracked], signal)
    if (r.code !== 0) return done(r)
  }
  for (const f of files.filter((x) => x.kind === 'U')) {
    const full = nodePath.resolve(cwd, f.path)
    if (!full.startsWith(nodePath.resolve(cwd) + nodePath.sep)) return { ok: false, reason: 'Bad file path' }
    await rm(full, { force: true })
  }
  return { ok: true }
}

export async function commit(cwd: string, message: string, all: boolean, signal?: AbortSignal): Promise<Done & { short?: string }> {
  const text = message.replace(/\r\n/g, '\n').trim()
  if (!text) return { ok: false, reason: 'Write a commit message first' }
  if (all) {
    const added = await git(cwd, ['add', '-A'], signal)
    if (added.code !== 0) return done(added)
  }
  const r = await git(cwd, ['commit', '-q', '-m', text], signal, 60_000)
  if (r.code !== 0) {
    if (/nothing (added )?to commit|no changes added/i.test(r.stdout + r.stderr)) return { ok: false, reason: 'Nothing to commit' }
    if (/tell me who you are|user\.email|user\.name/i.test(r.stderr)) return { ok: false, reason: 'Git does not know your name and email: set user.name and user.email in git config' }
    return done(r)
  }
  const head = await git(cwd, ['rev-parse', '--short', 'HEAD'], signal)
  return { ok: true, short: head.stdout.trim() }
}

export type SyncAction = 'fetch' | 'pull' | 'push'

/** Fetch, pull (fast-forward only, so it never makes a merge commit) or push. */
export async function sync(cwd: string, action: SyncAction, signal?: AbortSignal): Promise<Done> {
  const remotes = (await git(cwd, ['remote'], signal)).stdout.split('\n').map((s) => s.trim()).filter(Boolean)
  if (!remotes.length) return { ok: false, reason: 'This repository has no remote' }
  if (action === 'fetch') return done(await git(cwd, ['fetch', '--quiet', '--prune'], signal, 110_000))
  const status = await repoStatus(cwd, signal)
  if ('error' in status) return { ok: false, reason: status.error }
  if (!status.branch) return { ok: false, reason: 'HEAD is detached: check out a branch first' }
  if (action === 'pull') {
    if (!status.upstream) return { ok: false, reason: `Branch ${status.branch} has no upstream on the remote yet` }
    const r = await git(cwd, ['pull', '--ff-only', '--quiet'], signal, 110_000)
    if (r.code !== 0 && /not possible to fast-forward|diverg/i.test(r.stderr)) {
      return { ok: false, reason: 'The branch and the remote have both moved on: merge or rebase in a terminal' }
    }
    return done(r)
  }
  if (status.upstream) return done(await git(cwd, ['push', '--quiet'], signal, 110_000))
  const remote = remotes.includes('origin') ? 'origin' : remotes[0]
  return done(await git(cwd, ['push', '--quiet', '-u', remote, 'HEAD'], signal, 110_000))
}

export async function log(cwd: string, skip: number, limit: number, signal?: AbortSignal): Promise<Commit[] | { error: string }> {
  const r = await git(cwd, ['log', `--format=${LOG_FORMAT}`, `--skip=${Math.max(0, skip)}`, `-n`, String(Math.min(200, Math.max(1, limit)))], signal)
  if (r.code !== 0) return /does not have any commits|bad default revision|unknown revision/i.test(r.stderr) ? [] : { error: gitFailure(r) }
  return parseLog(r.stdout)
}

const SHA = /^[0-9a-f]{4,64}$/i

export async function commitFiles(cwd: string, sha: string, signal?: AbortSignal): Promise<GitFile[] | { error: string }> {
  if (!SHA.test(sha)) return { error: 'Bad commit' }
  const r = await git(cwd, ['show', '--name-status', '-z', '--format=', '-M', sha], signal)
  return r.code === 0 ? parseNameStatus(r.stdout) : { error: gitFailure(r) }
}

/** Longest diff the panel shows; the rest is cut with a note. */
export const DIFF_LINES = 600

function cut(text: string): { text: string; truncated: boolean } {
  const lines = text.split('\n')
  return lines.length > DIFF_LINES ? { text: lines.slice(0, DIFF_LINES).join('\n'), truncated: true } : { text, truncated: false }
}

/** One file's diff in one commit (against its first parent). */
export async function commitDiff(cwd: string, sha: string, path: string, signal?: AbortSignal): Promise<{ text: string; truncated: boolean } | { error: string }> {
  if (!SHA.test(sha) || !safePath(path)) return { error: 'Bad commit or path' }
  const r = await git(cwd, ['show', '--format=', '--no-color', '--no-ext-diff', '-M', sha, '--', path], signal)
  return r.code === 0 ? cut(r.stdout) : { error: gitFailure(r) }
}

/** A changed file's diff: staged against HEAD, or the working tree against the index. */
export async function workDiff(cwd: string, file: GitFile, staged: boolean, signal?: AbortSignal): Promise<{ text: string; truncated: boolean } | { error: string }> {
  if (!safePath(file.path)) return { error: 'Bad path' }
  if (file.kind === 'U' && !staged) {
    const full = nodePath.resolve(cwd, file.path)
    const text = await readFile(full, 'utf8').catch(() => null)
    return text === null ? { error: 'Cannot read the file' } : cut(newFileDiff(file.path, text))
  }
  const r = await git(cwd, ['diff', '--no-color', '--no-ext-diff', ...(staged ? ['--cached'] : []), '--', file.path], signal)
  return r.code === 0 ? cut(r.stdout) : { error: gitFailure(r) }
}

/** A new file as a diff: every line added. */
export function newFileDiff(path: string, text: string): string {
  if (text.includes('\0')) return `Binary file ${path}`
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  return [`--- /dev/null`, `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n')
}
