// Mini IDE worker: resolves the project, walks it, runs git and search, never sends code anywhere.
// Orca starts it on the panel's first request and transpiles this file when it loads.
import type { OrcaWorkerApi } from 'orca/worker'
import { CancelScope } from './lib/cancel'
import { encodeChanges } from './lib/changes'
import { parseConfig } from './lib/config'
import { forgetLocated, locate, run as runProgram, runFile, type RunOptions } from './lib/exec'
import { actionArgs, cliFailure, editorState, instanceFor, parseConsole, parseInstances, type UnityAction, type UnityInstance } from './lib/unitycli'
import { gitStatus, lineMarks, nestedRepos, repoOf, scriptChanges, withLineCounts } from './lib/git'
import * as gitops from './lib/gitops'
import { declarationBlock, declarationsOf, docAbove, outline, signatureAt } from './lib/csharp'
import { previewOf } from './lib/search'
import { authorship, countMentions, parseBlame } from './lib/vision'
import { scanTypes, scanTypesAt, type TypeKind } from './lib/typekinds'
import { READER_EXTENSIONS } from './lib/languages'
import { editorLogPath, logProject, metaGuid, parseEditorLog, projectFolder, scriptRefs, UNITY_ASSET_EXTENSIONS, useKind, type Problem, type UnityUse } from './lib/unity'
import * as nodeOs from 'node:os'
import { open as openFile, readdir, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { remember as addSnapshot, trimHistory, type Snapshot } from './lib/history'
import { bindings, type Binding } from './lib/inspector'
import { planRename, applyRename, type RenamePlan } from './lib/renamePlan'
import { validName } from './lib/rename'
import * as checkpoints from './lib/checkpoints'
import { commonNamespace, nameProblem, SCRIPT_KINDS, scriptText } from './lib/newscript'
import { Trail } from './lib/trail'
import { findAll, replaceHits } from '../editor/find'
import { hunkAt, parseHunks } from './lib/diff'
import { isExcludedDir, isScript, type MiniIdeConfig } from './lib/config'
import { watch, type FSWatcher } from 'node:fs'
import { run as runGit } from './lib/exec'
import { normalizeRoot, resolveInside } from './lib/paths'
import { walkScripts } from './lib/walk'
import { resolveWorkspace, type WorkspaceHost } from './lib/workspace'
import { openAtLine } from './lib/open'
import { searchFiles } from './lib/search'
import { findByFingerprint, nodeDeps } from './lib/locate'
import { launchArgs, parseChatList, parseInstalled, sendArgs, sendFailure } from './lib/agents'
import { Hierarchy, typesOfFile, type HierType } from './lib/hierarchy'
import type { Declaration, GitAnswer, ReaderReveal, TextSearchAnswer, ToolsInfo, TreeAnswer, WorkspaceInfo } from './protocol'
import * as nodePath from 'node:path'

/** How long a line the panel asked for still applies to a reader tab that opens. */
export const REVEAL_FRESH_MS = 20_000
/** How long a project's script list is reused to find a reader's file. */
const SCRIPT_LIST_MS = 30_000

/** Matches one answer may carry: about 200 bytes each keeps it far under the 1 MiB limit. */
export const MAX_TEXT_MATCHES = 2000

type Host = WorkspaceHost & {
  call(method: 'editor.open', params: { workspaceId: string; path: string }): Promise<{ opened: true }>
}

/** An error the panel shows by its `code`. */
function hostError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

/** Runs the orca CLI. Replaced in tests, so they never open tabs in a real Orca. */
let runCli = (args: string[], options: RunOptions) => runProgram('orca', args, options)

export function setRunCliForTests(fake: typeof runCli): void {
  runCli = fake
}

/** True once the manifest lists the Unity commands and status bar item. */
const UNITY_COMMANDS = true

/** Closed by `deactivate` so a reloaded worker leaves no OS watches behind. */
const openWatchers = new Set<{ close(): void }>()

export function deactivate(): void {
  for (const w of openWatchers) w.close()
  openWatchers.clear()
}

export default function activate(orca: OrcaWorkerApi): void {
  // Orca refuses a whole answer that holds an `undefined` anywhere ("a non-JSON value"), such as
  // an optional field that is not there. Through JSON those fields are left out.
  const handle = ((name: string, handler: (input: unknown, context: unknown) => unknown) =>
    (orca.panels.handle as (name: string, handler: (input: unknown, context: unknown) => unknown) => unknown)(name, async (input, context) => {
      const answer = await handler(input, context)
      return answer === undefined ? null : JSON.parse(JSON.stringify(answer))
    })) as unknown as OrcaWorkerApi['panels']['handle']
  const host = orca.host as unknown as Host
  const scope = new CancelScope()
  /** Roots of the workspaces seen so far, by id. */
  const known = new Map<string, WorkspaceInfo>()
  let currentId: string | null = null

  // ---- watching projects: caches stay right and panels refresh when files change on disk

  const watchers = new Map<string, FSWatcher>()
  /** The last settings read, for filtering watch events without awaiting. */
  let lastConfig: MiniIdeConfig | null = null
  const pendingChanges = new Map<string, { paths: Set<string>; structure: boolean; git: boolean; code: boolean; timer: ReturnType<typeof setTimeout> }>()

  function addKnown(workspaceId: string, workspace: WorkspaceInfo): void {
    known.set(workspaceId, workspace)
    if (!watchers.has(workspaceId)) startWatching(workspace)
  }

  /** Drops what was learned from the project's files. */
  function forgetFiles(workspaceId: string, structure: boolean): void {
    if (structure) {
      scriptLists.delete(workspaceId)
      readerLists.delete(workspaceId)
    }
    typeIndexes.delete(workspaceId)
    goIndexes.delete(workspaceId)
    hierarchies.delete(workspaceId)
    for (const key of Array.from(declarationCache.keys())) if (key.startsWith(`${workspaceId}\n`)) declarationCache.delete(key)
  }

  function startWatching(workspace: WorkspaceInfo): void {
    // Watch a handful of projects at most: each is a recursive OS watch.
    if (watchers.size >= 6) {
      const [oldest, watcher] = watchers.entries().next().value as [string, FSWatcher]
      watcher.close()
      watchers.delete(oldest)
    }
    try {
      const watcher = watch(workspace.root, { recursive: true }, (event, name) => {
        if (!name) return
        const rel = String(name).replace(/\\/g, '/')
        const parts = rel.split('/')
        const id = workspace.workspaceId
        // The project's repository, or one nested in it (the Unity project a folder deeper).
        const gitAt = parts.indexOf('.git')
        if (gitAt >= 0) {
          if (/^(index|HEAD|refs\/)/.test(parts.slice(gitAt + 1).join('/'))) queueChange(id, null, false, true)
          return
        }
        const config = lastConfig
        if (rel.endsWith('.meta')) assetNames.delete(id)
        if (config && (UNITY_ASSET_EXTENSIONS.some(e => rel.toLowerCase().endsWith(e)) || rel.endsWith('.cs.meta'))) {
          if (parts.slice(0, -1).some(dir => isExcludedDir(dir, config))) return
          unityIndexes.delete(id)
          unityBuilding.delete(id)
          // Scenes and prefabs hold no code: what was learned from the scripts stays.
          queueChange(id, rel, event === 'rename' && isScript(parts[parts.length - 1], config), false, true)
          return
        }
        if (!config || !isScript(parts[parts.length - 1], config)) return
        if (parts.slice(0, -1).some((dir) => isExcludedDir(dir, config))) return
        queueChange(id, rel, event === 'rename', false)
      })
      watcher.on('error', () => {
        watcher.close()
        watchers.delete(workspace.workspaceId)
      })
      watchers.set(workspace.workspaceId, watcher)
      openWatchers.add(watcher)
      watcher.on('close', () => openWatchers.delete(watcher))
    } catch (error) {
      orca.log(`watch failed for ${workspace.root}: ${(error as Error).message}`)
    }
  }

  function queueChange(workspaceId: string, path: string | null, structure: boolean, git: boolean, asset = false): void {
    let pending = pendingChanges.get(workspaceId)
    if (!pending) {
      pending = {
        paths: new Set(),
        structure: false,
        git: false,
        code: false,
        timer: setTimeout(() => {
          const done = pendingChanges.get(workspaceId)!
          pendingChanges.delete(workspaceId)
          const assets = !done.code && !done.structure
          if (!assets) forgetFiles(workspaceId, done.structure)
          for (const p of done.paths) {
            const workspace = known.get(workspaceId)
            if (workspace && tracked.has(historyKey(workspace, p))) void capture(workspace, p).catch(historyFailed)
          }
          const paths = [...done.paths].slice(0, 50)
          orca.log(`changed: ${done.paths.size} ${assets ? 'asset' : 'script'}(s)${done.structure ? ', structure' : ''}${done.git ? ', git' : ''}`)
          orca.panels.post('project.changed', { workspaceId, paths, structure: done.structure, git: done.git, assets })
        }, 400)
      }
      pendingChanges.set(workspaceId, pending)
    }
    if (path) pending.paths.add(path)
    pending.structure ||= structure
    pending.git ||= git
    pending.code ||= !asset
  }

  async function workspaceFor(workspaceId: string): Promise<WorkspaceInfo> {
    const cached = known.get(workspaceId)
    if (cached) return cached
    const answer = await resolveWorkspace(host, workspaceId)
    if (answer.status !== 'ok') {
      throw hostError('unavailable', answer.status === 'unsupported' ? answer.reason : 'Project not found')
    }
    addKnown(workspaceId, answer.workspace)
    return answer.workspace
  }

  /** Files the panel opened, newest first: the reader's likeliest documents. */
  type Opened = { workspaceId: string; path: string; reveal: ReaderReveal | null; at: number }
  const opened: Opened[] = []
  /** Files seen in the panel or a reader, newest first, by workspace: Ctrl+E. */
  const visits = new Map<string, string[]>()
  function visit(workspaceId: string, path: string): void {
    const list = (visits.get(workspaceId) ?? []).filter((p) => p !== path)
    list.unshift(path)
    visits.set(workspaceId, list.slice(0, 40))
  }

  /** Where the person has been, by workspace: back, forward and the recent places. */
  const trails = new Map<string, Trail>()
  function trailOf(workspaceId: string): Trail {
    let trail = trails.get(workspaceId)
    if (!trail) trails.set(workspaceId, (trail = new Trail()))
    return trail
  }

  function remember(entry: Opened): void {
    visit(entry.workspaceId, entry.path)
    trailOf(entry.workspaceId).visit({ path: entry.path, line: entry.reveal?.line ?? 1 })
    const same = opened.findIndex((o) => o.workspaceId === entry.workspaceId && o.path === entry.path)
    if (same !== -1) opened.splice(same, 1)
    opened.unshift(entry)
    opened.length = Math.min(opened.length, 20)
  }

  const scriptLists = new Map<string, { at: number; files: string[] }>()
  /** The project's scripts; `fresh` walks again even when a recent list is kept. */
  async function scriptsOf(workspace: WorkspaceInfo, signal?: AbortSignal, fresh = false): Promise<{ files: string[]; cached: boolean }> {
    const cached = scriptLists.get(workspace.workspaceId)
    if (!fresh && cached && Date.now() - cached.at < SCRIPT_LIST_MS) return { files: cached.files, cached: true }
    const result = await walkScripts(workspace.root, await readConfig(), { signal })
    scriptLists.set(workspace.workspaceId, { at: Date.now(), files: result.files })
    return { files: result.files, cached: false }
  }

  /** Every file the reader can show (scripts, shaders, JSON, YAML…), for finding a reader's file. */
  const readerLists = new Map<string, { at: number; files: string[] }>()
  async function readerFilesOf(workspace: WorkspaceInfo, signal?: AbortSignal, fresh = false): Promise<{ files: string[]; cached: boolean }> {
    const cached = readerLists.get(workspace.workspaceId)
    if (!fresh && cached && Date.now() - cached.at < SCRIPT_LIST_MS) return { files: cached.files, cached: true }
    const config = await readConfig()
    const extensions = [...new Set([...config.extensions, ...READER_EXTENSIONS.map((e) => e.toLowerCase())])]
    const result = await walkScripts(workspace.root, { ...config, extensions }, { signal })
    readerLists.set(workspace.workspaceId, { at: Date.now(), files: result.files })
    return { files: result.files, cached: false }
  }

  async function readConfig() {
    const settings = (await orca.settings.get()) as Record<string, unknown>
    lastConfig = parseConfig(settings ?? {})
    return lastConfig
  }
  void readConfig().catch(() => undefined)
  orca.settings.onDidChange(() => {
    void readConfig().catch(() => undefined)
    for (const id of known.keys()) forgetFiles(id, true)
  })

  handle('workspace.resolve', async ({ workspaceId }) => {
    const answer = await resolveWorkspace(host, workspaceId)
    const id =
      answer.status === 'ok' ? answer.workspace.workspaceId : answer.status === 'unsupported' ? answer.workspaceId : null
    if (id !== currentId) {
      // A project switch: whatever still runs for the old one must not answer.
      scope.abortAll()
      currentId = id
    }
    if (answer.status === 'ok') addKnown(answer.workspace.workspaceId, answer.workspace)
    orca.log(`workspace: ${answer.status}${answer.status === 'ok' ? ` ${answer.workspace.root}` : ''}`)
    return answer
  })

  handle('env.tools', async ({ refresh }): Promise<ToolsInfo> => {
    if (refresh) forgetLocated()
    const [git, rg, cli] = await Promise.all([locate('git'), locate('rg'), locate('orca')])
    return { git, rg, orca: cli }
  })

  handle('tree.list', async ({ workspaceId }, { signal }): Promise<TreeAnswer> => {
    const run = scope.begin('tree', signal)
    try {
      let workspace: WorkspaceInfo
      try {
        workspace = await workspaceFor(workspaceId)
      } catch (error) {
        return { status: 'unavailable', workspaceId, reason: (error as Error).message }
      }
      const config = await readConfig()
      const result = await walkScripts(workspace.root, config, { signal: run })
      orca.log(`tree: ${result.files.length} scripts in ${result.ms} ms${result.truncated ? ' (truncated)' : ''}`)
      return {
        status: 'ok',
        workspaceId,
        files: result.files.join('\n'),
        count: result.files.length,
        truncated: result.truncated,
        ms: result.ms,
        extensions: config.extensions
      }
    } finally {
      scope.end('tree', run)
    }
  })

  handle('git.status', async ({ workspaceId }, { signal }): Promise<GitAnswer> => {
    const run = scope.begin('git', signal)
    try {
      let workspace: WorkspaceInfo
      try {
        workspace = await workspaceFor(workspaceId)
      } catch (error) {
        return { status: 'error', workspaceId, message: (error as Error).message }
      }
      const [config, result] = await Promise.all([readConfig(), gitStatus(workspace.root, run)])
      if (result.status !== 'ok') {
        orca.log(`git: ${result.status}${result.status === 'error' ? ` ${result.message}` : ''}`)
        return result.status === 'error' ? { status: 'error', workspaceId, message: result.message } : { status: result.status, workspaceId }
      }
      const scripts = await withLineCounts(workspace.root, scriptChanges(result.changes, config), run)
      orca.log(`git: ${scripts.length} of ${result.changes.length} changes are scripts, ${result.ms} ms`)
      return {
        status: 'ok',
        workspaceId,
        changes: encodeChanges(scripts),
        count: scripts.length,
        total: result.changes.length,
        ms: result.ms
      }
    } finally {
      scope.end('git', run)
    }
  })

  const previews = new Map<string, RenamePlan>()
  let lastRename: { root: string; token: string; old: string; next: string; moved: string | null; revert: () => Promise<string | null> } | undefined
  let applying = false
  handle('rename.latest', async ({ workspaceId }) => {
    const workspace = await workspaceFor(workspaceId)
    if (!lastRename || lastRename.root !== workspace.root) return null
    const { token, old, next, moved } = lastRename
    return { token, old, next, moved }
  })
  handle('rename.undo', async ({ workspaceId, token }) => {
    const workspace = await workspaceFor(workspaceId)
    if (applying || !lastRename || lastRename.root !== workspace.root || lastRename.token !== token)
      throw Error('Only the latest rename in this session can be undone')
    applying = true
    try {
      const restored = await lastRename.revert()
      lastRename = undefined
      return { restored }
    } finally { applying = false; forgetFiles(workspaceId, true) }
  })
  handle('rename.preview', async ({ workspaceId, name }, { signal }) => {
    if (!validName(name)) throw hostError('invalid_params', 'Not a C# name')
    const workspace = await workspaceFor(workspaceId)
    const walk = await walkScripts(workspace.root, await readConfig(), { signal })
    if (walk.truncated) throw Error('Too many files for a safe preview')
    const plan = await planRename(workspace.root, walk.files.filter(p => /\.cs$/i.test(p)), name, signal)
    if (previews.size >= 6) previews.delete(previews.keys().next().value!)
    previews.set(plan.token, plan)
    const { token, files, skipped, total, file } = plan
    return { token, files, skipped, total, file }
  })

  handle('rename.apply', async ({ workspaceId, name, newName, renameFile, token, selected, preserve }) => {
    const workspace = await workspaceFor(workspaceId)
    const plan = previews.get(token)
    if (!plan || plan.root !== workspace.root || plan.name !== name) throw Error('Reopen the rename preview')
    if (applying) throw Error('Rename already in progress')
    applying = true
    try {
      const { revert, ...result } = await applyRename(plan, newName, selected, renameFile, preserve)
      lastRename = { root: workspace.root, token, old: name, next: newName, moved: result.renamed, revert }
      previews.delete(token)
      return result
    } finally {
      applying = false
      forgetFiles(workspaceId, renameFile)
    }
  })

  handle('search.replace', async (input, { signal }) => {
    const workspace = await workspaceFor(input.workspaceId)
    if (!input.query) return { files: 0, matches: 0, failed: [] }
    const config = await readConfig()
    let files: string[]
    if (input.changedOnly) {
      const status = await gitStatus(workspace.root, signal)
      if (status.status !== 'ok') throw hostError('unavailable', 'Git is unavailable: cannot find the changed files')
      files = scriptChanges(status.changes, config)
        .filter((c) => !c.deleted)
        .map((c) => c.path)
    } else files = (await walkScripts(workspace.root, config, { signal })).files
    let changedFiles = 0
    let matches = 0
    const failed: string[] = []
    for (const path of files) {
      if (signal?.aborted) break
      const full = nodePath.join(workspace.root, path)
      const text = await nodeDeps.read(full)
      if (text === null) continue
      // Lines keep their \r, so line endings stay as they were.
      const lines = text.split('\n')
      const hits = findAll(lines, input.query, { caseSensitive: input.caseSensitive, wholeWord: input.wholeWord, limit: 100_000 })
      if (!hits.length) continue
      try {
        await writeFile(full, replaceHits(lines, hits, input.replacement).join('\n'), 'utf8')
        changedFiles++
        matches += hits.length
      } catch {
        failed.push(path)
      }
    }
    orca.log(`replace: ${matches} matches in ${changedFiles} files${failed.length ? `, ${failed.length} failed` : ''}`)
    return { files: changedFiles, matches, failed: failed.slice(0, 20) }
  })

  handle('search.text', async (input, { signal }): Promise<TextSearchAnswer> => {
    const { workspaceId } = input
    const run = scope.begin('search', signal)
    try {
      let workspace: WorkspaceInfo
      try {
        workspace = await workspaceFor(workspaceId)
      } catch (error) {
        return { status: 'unavailable', workspaceId, reason: (error as Error).message }
      }
      const config = await readConfig()
      let files: string[]
      if (input.changedOnly) {
        const status = await gitStatus(workspace.root, run)
        if (status.status !== 'ok') {
          return { status: 'unavailable', workspaceId, reason: 'Git is unavailable: cannot search changed files.' }
        }
        files = scriptChanges(status.changes, config)
          .filter((c) => !c.deleted)
          .map((c) => c.path)
      } else {
        files = (await walkScripts(workspace.root, config, { signal: run })).files
      }
      files.sort()
      const limit = Math.max(1, Math.min(input.limit, MAX_TEXT_MATCHES))
      const result = await searchFiles(
        workspace.root,
        files,
        { text: input.query, caseSensitive: input.caseSensitive, wholeWord: input.wholeWord },
        { limit, signal: run }
      )
      orca.log(`search: ${result.matchCount} matches in ${result.fileCount}/${result.searched} files, ${result.ms} ms`)
      return { status: 'ok', workspaceId, query: input.query, ...result }
    } finally {
      scope.end('search', run)
    }
  })

  /** The project of a file to open, after checking the file exists inside it. */
  async function openable(workspaceId: string, path: string): Promise<WorkspaceInfo> {
    const workspace = await workspaceFor(workspaceId)
    try {
      await resolveInside(workspace.root, path)
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'outside_root') throw hostError('outside_root', `File is outside the project: ${path}`)
      throw hostError('not_found', `File not found: ${path}`)
    }
    return workspace
  }

  async function editorOpen(workspaceId: string, path: string): Promise<boolean> {
    const answer = await host.call('editor.open', { workspaceId, path })
    return answer.opened === true
  }

  handle('editor.active', async ({ workspaceId }) => {
    // Host API 1.10 has no way to read the active tab (docs/Orca-API-research.md). If a later
    // Orca adds `editor.getActiveFile` as proposed there, use it; its exact shape is not settled,
    // so read it defensively and fall back on anything unexpected.
    const raw = orca.host as unknown as { has(method: string): boolean; call(method: string, params?: unknown): Promise<unknown> }
    if (!raw.has('editor.getActiveFile')) return { supported: false, path: null }
    try {
      const answer = (await raw.call('editor.getActiveFile')) as { file?: { workspaceId?: string; path?: string } | null } | null
      const file = answer?.file
      if (!file || file.workspaceId !== workspaceId || typeof file.path !== 'string') return { supported: true, path: null }
      return { supported: true, path: file.path.replace(/\\/g, '/') }
    } catch {
      return { supported: false, path: null }
    }
  })

  handle('file.open', async ({ workspaceId, path }) => {
    await openable(workspaceId, path)
    remember({ workspaceId, path, reveal: null, at: Date.now() })
    return { opened: await editorOpen(workspaceId, path) }
  })

  handle('file.openAt', async ({ workspaceId, path, line, column }, { signal }) => {
    const workspace = await openable(workspaceId, path)
    const run = scope.begin('open', signal)
    remember({ workspaceId, path, reveal: { line, column }, at: Date.now() })
    // A reader tab already showing the file gets no new document, so tell it where to go.
    orca.panels.post('reader.reveal', { workspaceId, path, line, column })
    try {
      const result = await openAtLine(
        { workspaceId, root: workspace.root, path, line, column },
        { runCli: (args, s) => runCli(args, { signal: s, timeoutMs: 15_000 }), editorOpen },
        run
      )
      if (!result.positioned) orca.log(`open at line: ${result.reason}`)
      return result
    } finally {
      scope.end('open', run)
    }
  })

  handle('reader.locate', async ({ hash, length, workspaceId }, { signal }) => {
    const started = Date.now()
    // The reader's own workspace, else the focused one, may be one the panel never showed.
    const hinted = workspaceId ?? (known.size === 0 ? null : undefined)
    if (hinted !== undefined && !(hinted && known.has(hinted))) {
      const answer = await resolveWorkspace(host, hinted)
      if (answer.status === 'ok') addKnown(answer.workspace.workspaceId, answer.workspace)
    }
    const preferred = workspaceId && known.has(workspaceId) ? workspaceId : currentId
    // Likeliest first: what the panel opened, then the current project, then the others.
    const owners = new Map<string, { workspace: WorkspaceInfo; path: string }>()
    const order: string[] = []
    const add = (workspace: WorkspaceInfo, path: string) => {
      const abs = nodePath.join(workspace.root, path)
      if (owners.has(abs)) return
      owners.set(abs, { workspace, path })
      order.push(abs)
    }
    for (const o of opened) {
      const workspace = known.get(o.workspaceId)
      if (workspace) add(workspace, o.path)
    }
    const firstPass = await findByFingerprint({ hash, length }, order, nodeDeps, { signal })
    let found = firstPass
    if (!found) {
      const projects = [...known.values()].sort((a, b) => Number(b.workspaceId === preferred) - Number(a.workspaceId === preferred))
      for (const workspace of projects) {
        let list = await readerFilesOf(workspace, signal)
        let before = order.length
        for (const path of list.files) add(workspace, path)
        found = await findByFingerprint({ hash, length }, order.slice(before), nodeDeps, { signal })
        if (!found && list.cached) {
          // A file created since the list was made: walk again once.
          list = await readerFilesOf(workspace, signal, true)
          before = order.length
          for (const path of list.files) add(workspace, path)
          found = await findByFingerprint({ hash, length }, order.slice(before), nodeDeps, { signal })
        }
        if (found) break
      }
    }
    const ms = Date.now() - started
    if (!found) {
      orca.log(`reader: no project file matches (${ms} ms)`)
      return { location: null, reveal: null, ms }
    }
    const { workspace, path } = owners.get(found)!
    const latest = opened.find((o) => o.workspaceId === workspace.workspaceId && o.path === path)
    const reveal = latest && Date.now() - latest.at < REVEAL_FRESH_MS ? latest.reveal : null
    orca.log(`reader: ${path} (${ms} ms)`)
    visit(workspace.workspaceId, path)
    if (/\.cs$/i.test(path)) {
      if (tracked.size >= 100) tracked.delete(tracked.values().next().value!)
      tracked.add(historyKey(workspace, path))
      void capture(workspace, path).catch(historyFailed)
    }
    return {
      location: { workspaceId: workspace.workspaceId, root: workspace.root, path, workspaceName: workspace.name },
      reveal,
      ms
    }
  })

  const tracked = new Set<string>()
  /** Every version kept, by storage key; read once, then only written. */
  let histories: Promise<Map<string, Snapshot[]>> | null = null
  /** One write at a time: making room for one file changes the others. */
  let historyQueue: Promise<unknown> = Promise.resolve()
  function historyFailed(error: unknown): void {
    orca.log(`history: not saved: ${(error as Error)?.message ?? error}`)
  }
  async function readHistories(): Promise<Map<string, Snapshot[]>> {
    const store = new Map<string, Snapshot[]>()
    for (const key of await orca.storage.keys()) {
      if (key.startsWith('history.')) store.set(key, ((await orca.storage.get(key)) ?? []) as Snapshot[])
    }
    return store
  }
  function historyKey(w: WorkspaceInfo, path: string) {
    return 'history.' + createHash('sha256').update(JSON.stringify([w.root, path])).digest('hex')
  }
  function capture(w: WorkspaceInfo, path: string, label = '', clear = false) {
    const key = historyKey(w, path)
    const task = historyQueue.then(async () => {
      const enabled = (await orca.settings.get())?.readerLocalHistory !== false
      histories ??= readHistories()
      const store = await histories.catch((error) => {
        histories = null
        throw error
      })
      if (clear) {
        await orca.storage.delete(key)
        store.delete(key)
        return { enabled, snapshots: [], tooLarge: false }
      }
      const snapshots = store.get(key) ?? []
      if (!enabled) return { enabled, snapshots, tooLarge: false }
      const full = await resolveInside(w.root, path)
      if ((await stat(full)).size > 500000) return { enabled, snapshots, tooLarge: true }
      const text = await nodeDeps.read(full)
      if (text === null) throw Error('Cannot read version')
      const next = addSnapshot(snapshots, text, label)
      if (next === snapshots) return { enabled, snapshots, tooLarge: next[0]?.text !== text }
      const planned = new Map(store).set(key, next)
      // Room first, so that the new version fits.
      for (const other of trimHistory(planned, key)) {
        if (other === key) continue
        const left = planned.get(other)!
        if (left.length) await orca.storage.set(other, left)
        else await orca.storage.delete(other)
        if (left.length) store.set(other, left)
        else store.delete(other)
      }
      const kept = planned.get(key)!
      await orca.storage.set(key, kept)
      store.set(key, kept)
      return { enabled, snapshots: kept, tooLarge: false }
    })
    historyQueue = task.catch(() => undefined)
    return task
  }
  handle('history.list', async ({ workspaceId, path, label, clear }) => {
    if (!/\.cs$/i.test(path)) throw Error('History is available for C# scripts')
    return capture(await openable(workspaceId, path), path, label, clear)
  })

  handle('reader.marks', async ({ workspaceId, path }, { signal }) => {
    const workspace = await openable(workspaceId, path)
    const text = await nodeDeps.read(nodePath.join(workspace.root, path))
    const lineCount = text === null ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    return lineMarks(workspace.root, path, lineCount, signal)
  })

  /** Recent answers by workspace and name: hovering asks for the same names over and over. */
  const declarationCache = new Map<string, { at: number; answer: { declarations: Declaration[]; searched: number; ms: number } }>()
  handle('reader.declarations', async ({ workspaceId, name }, { signal }) => {
    const started = Date.now()
    if (!/^[A-Za-z_]\w{0,127}$/.test(name)) throw hostError('invalid_params', 'Not a name')
    const cacheKey = `${workspaceId}\n${name}`
    const cached = declarationCache.get(cacheKey)
    if (cached && Date.now() - cached.at < 60_000) return cached.answer
    const workspace = await workspaceFor(workspaceId)
    const { files } = await scriptsOf(workspace, signal)
    const found: (Declaration & { rank: number })[] = []
    const wordRe = new RegExp(`\\b${name}\\b`)
    for (let start = 0; start < files.length && !signal?.aborted; start += 16) {
      await Promise.all(
        files.slice(start, start + 16).map(async (path) => {
          const text = await nodeDeps.read(nodePath.join(workspace.root, path))
          if (text === null || !wordRe.test(text)) return
          const lines = text.replace(/\r\n?/g, '\n').split('\n')
          for (const symbol of declarationsOf(name, outline(lines))) {
            const isType = ['class', 'struct', 'interface', 'enum', 'record'].includes(symbol.kind)
            // A type in a file of its own name is almost always the one meant.
            const ownFile = path.split('/').pop() === `${name}.cs`
            found.push({
              path,
              line: symbol.line,
              column: symbol.col + 1,
              kind: symbol.kind,
              preview: previewOf(lines[symbol.line - 1], symbol.col),
              signature: signatureAt(lines, symbol.line),
              doc: docAbove(lines, symbol.line) || undefined,
              rank: (isType ? 0 : 2) + (ownFile ? 0 : 1)
            })
          }
        })
      )
    }
    found.sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path) || a.line - b.line)
    const ms = Date.now() - started
    orca.log(`declarations of ${name}: ${found.length} in ${files.length} files, ${ms} ms`)
    const answer = { declarations: found.slice(0, 50).map(({ rank: _rank, ...d }) => d), searched: files.length, ms }
    if (!signal?.aborted) {
      if (declarationCache.size > 500) declarationCache.clear()
      declarationCache.set(cacheKey, { at: Date.now(), answer })
    }
    return answer
  })

  handle('reader.vision', async ({ workspaceId, path, members }, { signal }) => {
    const started = Date.now()
    const workspace = await openable(workspaceId, path)
    const list = members.slice(0, 1000)
    const names = [...new Set(list.map((m) => m.name).filter((n) => /^[A-Za-z_]\w{0,127}$/.test(n)))]
    const counts = new Map<string, number>()
    const { files } = await scriptsOf(workspace, signal)
    for (let start = 0; start < files.length && !signal?.aborted; start += 16) {
      const texts = await Promise.all(files.slice(start, start + 16).map((p) => nodeDeps.read(nodePath.join(workspace.root, p))))
      for (const text of texts) if (text !== null) countMentions(text, names, counts)
    }
    let authors: ({ author: string | null; others: number; uncommitted: boolean } | null)[] | null = null
    const repo = await repoOf(workspace.root, path)
    const blame = await runGit('git', ['--no-optional-locks', '-c', 'core.quotepath=off', 'blame', '--line-porcelain', '--', repo.path], {
      cwd: repo.cwd,
      signal,
      timeoutMs: 20_000
    })
    if (blame.code === 0) {
      const parsed = parseBlame(blame.stdout)
      authors = list.map((m) => authorship(parsed, m.from, m.to))
    }
    const ms = Date.now() - started
    orca.log(`vision: ${names.length} names in ${files.length} files${authors ? ' + blame' : ''}, ${ms} ms`)
    return { mentions: Object.fromEntries(counts), authors, ms }
  })

  const typeIndexes = new Map<string, { at: number; types: Record<string, TypeKind> }>()
  handle('reader.types', async ({ workspaceId }, { signal }) => {
    const started = Date.now()
    const cached = typeIndexes.get(workspaceId)
    if (cached && Date.now() - cached.at < 60_000) return { types: cached.types, ms: 0 }
    const workspace = await workspaceFor(workspaceId)
    const { files } = await scriptsOf(workspace, signal)
    const types: Record<string, TypeKind> = {}
    for (let start = 0; start < files.length && !signal?.aborted; start += 16) {
      const texts = await Promise.all(files.slice(start, start + 16).map((p) => nodeDeps.read(nodePath.join(workspace.root, p))))
      for (const text of texts) if (text !== null) for (const [name, kind] of scanTypes(text)) types[name] ??= kind
    }
    typeIndexes.set(workspaceId, { at: Date.now(), types })
    const ms = Date.now() - started
    orca.log(`types: ${Object.keys(types).length} in ${files.length} files, ${ms} ms`)
    return { types, ms }
  })

  const goIndexes = new Map<string, { files: string; types: string }>()
  const hierarchies = new Map<string, Hierarchy>()
  handle('project.items', async ({ workspaceId }, { signal }) => {
    const started = Date.now()
    const cached = goIndexes.get(workspaceId)
    if (cached) return { ...cached, ms: 0 }
    const workspace = await workspaceFor(workspaceId)
    const { files } = await scriptsOf(workspace, signal)
    const rows: string[] = []
    for (let start = 0; start < files.length && !signal?.aborted; start += 16) {
      const batch = files.slice(start, start + 16)
      const texts = await Promise.all(batch.map((p) => nodeDeps.read(nodePath.join(workspace.root, p))))
      texts.forEach((text, i) => {
        if (text !== null) for (const [name, kind, line] of scanTypesAt(text)) rows.push(`${name}\t${kind}\t${batch[i]}\t${line}`)
      })
    }
    const index = { files: files.join('\n'), types: rows.join('\n') }
    if (!signal?.aborted) goIndexes.set(workspaceId, index)
    const ms = Date.now() - started
    orca.log(`go-to index: ${files.length} files, ${rows.length} types, ${ms} ms`)
    return { ...index, ms }
  })

  handle('nav.visit', async ({ workspaceId, places, edit }) => {
    const trail = trailOf(workspaceId)
    for (const { path, line } of places) edit ? trail.touch({ path, line }) : trail.visit({ path, line })
    return { ok: true }
  })
  handle('nav.go', async ({ workspaceId, delta, now }) => ({ place: trailOf(workspaceId).go(delta, now) }))
  handle('nav.places', async ({ workspaceId }) => {
    const workspace = await workspaceFor(workspaceId)
    const texts = new Map<string, string[] | null>()
    const places: { path: string; line: number; text: string }[] = []
    for (const p of trailOf(workspaceId).recent) {
      if (!texts.has(p.path)) {
        const full = await resolveInside(workspace.root, p.path).catch(() => null)
        const text = full ? await nodeDeps.read(full) : null
        texts.set(p.path, text === null ? null : text.split(/\r?\n/))
      }
      const lines = texts.get(p.path)
      if (!lines) continue // deleted or renamed
      const line = Math.min(p.line, lines.length)
      places.push({ path: p.path, line, text: lines[line - 1].trim().slice(0, 200) })
    }
    return { places }
  })

  handle('reader.code', async ({ workspaceId, path, line }) => {
    const workspace = await openable(workspaceId, path)
    const text = await nodeDeps.read(nodePath.join(workspace.root, path))
    if (text === null) throw hostError('not_found', 'Cannot read the file')
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
    const { start, end } = declarationBlock(lines, Math.max(1, Math.min(line, lines.length)))
    return { start, lines: lines.slice(start - 1, end) }
  })

  handle('script.create', async ({ workspaceId, folder, name, kind }) => {
    const bad = nameProblem(name) ?? (SCRIPT_KINDS.some((k) => k.value === kind) ? null : 'Unknown kind of script')
    if (bad) throw hostError('invalid_params', bad)
    const workspace = await workspaceFor(workspaceId)
    const clean = folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const dir = await resolveInside(workspace.root, clean || '.').catch(() => null)
    const entries = dir ? await readdir(dir).catch(() => null) : null
    if (!dir || !entries) throw hostError('not_found', `No such folder: ${clean}`)
    const file = `${name}.cs`
    if (entries.some((e) => e.toLowerCase() === file.toLowerCase())) throw hostError('invalid_params', `${file} already exists here`)
    const beside = (await Promise.all(entries.filter((e) => /\.cs$/i.test(e)).slice(0, 20).map((e) => nodeDeps.read(nodePath.join(dir, e))))).filter((t): t is string => t !== null)
    const windows = beside.filter((t) => t.includes('\r\n')).length * 2 > beside.length
    await writeFile(nodePath.join(dir, file), scriptText(kind, name, commonNamespace(beside), windows ? '\r\n' : '\n'), { flag: 'wx' })
    forgetFiles(workspaceId, true)
    return { path: clean ? `${clean}/${file}` : file }
  })

  handle('project.recent', async ({ workspaceId }) => ({ paths: visits.get(workspaceId) ?? [] }))

  handle('reader.hunk', async ({ workspaceId, path, line }, { signal }) => {
    const workspace = await openable(workspaceId, path)
    const repo = await repoOf(workspace.root, path)
    const diff = await runGit('git', ['--no-optional-locks', '-c', 'core.quotepath=off', 'diff', '-U0', '--no-color', '--no-ext-diff', 'HEAD', '--', repo.path], {
      cwd: repo.cwd,
      signal
    })
    if (diff.code !== 0) return { hunk: null }
    return { hunk: hunkAt(parseHunks(diff.stdout), line) }
  })

  handle('reader.usages', async ({ workspaceId, name }, { signal }) => {
    if (!/^[A-Za-z_]\w{0,127}$/.test(name)) throw hostError('invalid_params', 'Not a name')
    const workspace = await workspaceFor(workspaceId)
    const { files } = await scriptsOf(workspace, signal)
    const result = await searchFiles(workspace.root, files, { text: name, caseSensitive: true, wholeWord: true }, { limit: 300, signal })
    return { matches: result.matches, matchCount: result.matchCount, ms: result.ms }
  })

  handle('chat.list', async () => {
    const result = await runCli(['agent', 'list', '--json'], { timeoutMs: 15_000 })
    if (result.code !== 0) return { chats: [], error: sendFailure(result.code, result.stdout, result.stderr) ?? 'orca agent list failed' }
    try {
      return { chats: parseChatList(result.stdout) }
    } catch (error) {
      return { chats: [], error: (error as Error).message.slice(0, 200) }
    }
  })

  handle('chat.send', async ({ id, text }) => {
    if (!/^orca_session_id:[\w-]+$/.test(id)) throw hostError('invalid_params', 'Unknown chat')
    if (!text.trim()) throw hostError('invalid_params', 'Empty message')
    const result = await runCli(sendArgs(id, text), { timeoutMs: 20_000 })
    const reason = sendFailure(result.code, result.stdout, result.stderr)
    if (reason) orca.log(`chat send failed: ${reason}`)
    return reason ? { sent: false, reason } : { sent: true }
  })

  handle('reader.branch', async ({ workspaceId }, { signal }) => {
    const workspace = await workspaceFor(workspaceId)
    const branchIn = (cwd: string) => runGit('git', ['--no-optional-locks', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd, signal, timeoutMs: 5_000 })
    let result = await branchIn(workspace.root)
    // Not a repository itself: the first one inside it (the Unity project a folder deeper).
    if (result.code !== 0) {
      const [nested] = await nestedRepos(workspace.root)
      if (nested) result = await branchIn(nodePath.join(workspace.root, nested))
    }
    const branch = result.code === 0 ? result.stdout.trim() : ''
    return { branch: branch && branch !== 'HEAD' ? branch : null }
  })

  handle('chat.agents', async () => {
    const result = await runCli(['agent', 'installed', '--json'], { timeoutMs: 15_000 })
    if (result.code !== 0) return { agents: [], error: sendFailure(result.code, result.stdout, result.stderr) ?? 'orca agent installed failed' }
    try {
      return { agents: parseInstalled(result.stdout) }
    } catch (error) {
      return { agents: [], error: (error as Error).message.slice(0, 200) }
    }
  })

  handle('chat.launch', async ({ workspaceId, agent, prompt }) => {
    if (!/^[\w.-]{1,64}$/.test(agent)) throw hostError('invalid_params', 'Unknown agent')
    if (!prompt.trim()) throw hostError('invalid_params', 'Empty message')
    const workspace = await workspaceFor(workspaceId)
    const result = await runCli(launchArgs(agent, workspace.root, prompt), { timeoutMs: 60_000 })
    const reason = sendFailure(result.code, result.stdout, result.stderr)
    if (reason) orca.log(`chat launch failed: ${reason}`)
    return reason ? { launched: false, reason } : { launched: true }
  })

  async function hierarchyOf(workspaceId: string, signal?: AbortSignal): Promise<Hierarchy> {
    const cached = hierarchies.get(workspaceId)
    if (cached) return cached
    const started = Date.now()
    const workspace = await workspaceFor(workspaceId)
    const { files } = await scriptsOf(workspace, signal)
    const types: HierType[] = []
    for (let start = 0; start < files.length && !signal?.aborted; start += 16) {
      const batch = files.slice(start, start + 16)
      const texts = await Promise.all(batch.map((p) => nodeDeps.read(nodePath.join(workspace.root, p))))
      texts.forEach((text, i) => {
        // Only files with a base list or an interface can add to the hierarchy.
        if (text !== null && /\b(class|struct|interface|record)\b[^{;]*:|\binterface\b/.test(text)) types.push(...typesOfFile(batch[i], text))
      })
    }
    const hierarchy = new Hierarchy(types)
    if (!signal?.aborted) hierarchies.set(workspaceId, hierarchy)
    orca.log(`hierarchy: ${types.length} types in ${files.length} files, ${Date.now() - started} ms`)
    return hierarchy
  }

  handle('reader.hierarchy', async ({ workspaceId, path }, { signal }) => {
    const started = Date.now()
    await openable(workspaceId, path)
    const hierarchy = await hierarchyOf(workspaceId, signal)
    return { marks: hierarchy.marks(path), ms: Date.now() - started }
  })

  handle('reader.inheritors', async ({ workspaceId, name }, { signal }) => {
    const started = Date.now()
    if (!/^[A-Za-z_]\w{0,127}$/.test(name)) throw hostError('invalid_params', 'Not a name')
    const hierarchy = await hierarchyOf(workspaceId, signal)
    const targets = hierarchy.inheritors(name).map((t) => ({ label: t.name, path: t.path, line: t.line, kind: t.kind, detail: t.bases.length ? `: ${t.bases.join(', ')}` : '' }))
    return { targets, ms: Date.now() - started }
  })

  // ---------------------------------------------------------------- Unity: where a script is used

  /** Script GUID → files that use it, per workspace. Dropped when a prefab, scene or asset changes. */
  const unityIndexes = new Map<string, { at: number; refs: Map<string, Map<string, number>> }>()
  const unityBuilding = new Map<string, Promise<Map<string, Map<string, number>>>>()

  async function unityIndexOf(workspace: WorkspaceInfo, signal?: AbortSignal): Promise<Map<string, Map<string, number>>> {
    const cached = unityIndexes.get(workspace.workspaceId)
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.refs
    const running = unityBuilding.get(workspace.workspaceId)
    if (running) return running
    const build: Promise<Map<string, Map<string, number>>> = (async () => {
      const started = Date.now()
      const config = await readConfig()
      const { files } = await walkScripts(workspace.root, { ...config, extensions: UNITY_ASSET_EXTENSIONS }, { signal, limit: 100_000 })
      const refs = new Map<string, Map<string, number>>()
      for (let start = 0; start < files.length && !signal?.aborted; start += 8) {
        const batch = files.slice(start, start + 8)
        const texts = await Promise.all(batch.map((p) => nodeDeps.read(nodePath.join(workspace.root, p))))
        texts.forEach((text, i) => {
          if (text === null || !text.includes('m_Script')) return
          for (const [guid, count] of scriptRefs(text)) {
            let users = refs.get(guid)
            if (!users) refs.set(guid, (users = new Map()))
            users.set(batch[i], count)
          }
        })
      }
      orca.log(`unity index: ${files.length} assets, ${refs.size} scripts used, ${Date.now() - started} ms`)
      return refs
    })()
    unityBuilding.set(workspace.workspaceId, build)
    try {
      const refs = await build
      if (!signal?.aborted && unityBuilding.get(workspace.workspaceId) === build) unityIndexes.set(workspace.workspaceId, { at: Date.now(), refs })
      return refs
    } finally {
      if (unityBuilding.get(workspace.workspaceId) === build) unityBuilding.delete(workspace.workspaceId)
    }
  }

  handle('unity.uses', async ({ workspaceId, path }, { signal }) => {
    const started = Date.now()
    const workspace = await openable(workspaceId, path)
    const metadata = await resolveInside(workspace.root, path + '.meta').catch(() => null)
    const meta = metadata ? await nodeDeps.read(metadata) : null
    const guid = meta === null ? null : metaGuid(meta)
    if (!guid) return { guid: null, uses: [], details: [], partial: false, ms: Date.now() - started }
    // Not tied to the reader's signal: the index serves every later file too.
    const refs = await unityIndexOf(workspace)
    const uses: UnityUse[] = [...(refs.get(guid) ?? new Map<string, number>())].map(([p, count]) => ({ path: p, count, kind: useKind(p) }))
    uses.sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path))
    const details: Binding[] = []
    let size = 0, partial = false
    assets: for (const use of uses) {
      signal.throwIfAborted()
      const full = await resolveInside(workspace.root, use.path).catch(() => null)
      const yaml = full ? await nodeDeps.read(full) : null
      if (yaml === null) { partial = true; continue }
      for (const row of bindings(yaml, guid, use.path)) {
        size += Buffer.byteLength(JSON.stringify(row)) + 1
        if (size > 600000) { partial = true; break assets }
        details.push(row)
      }
    }
    return { guid, uses, details, partial, ms: Date.now() - started }
  })

  /** Asset GUID → file name, per workspace. Dropped when a .meta changes. */
  const assetNames = new Map<string, { at: number; names: Promise<Map<string, string>> }>()
  function assetNamesOf(workspace: WorkspaceInfo): Promise<Map<string, string>> {
    const id = workspace.workspaceId
    const cached = assetNames.get(id)
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.names
    const names = (async () => {
      const started = Date.now()
      const found = new Map<string, string>()
      // '' takes every file but the .meta files themselves.
      const { files } = await walkScripts(workspace.root, { ...(await readConfig()), extensions: [''] }, { limit: 100_000 })
      const assets = files.filter((p) => /(^|\/)(Assets|Packages)\//i.test(p))
      for (let start = 0; start < assets.length; start += 32) {
        await Promise.all(assets.slice(start, start + 32).map(async (p) => {
          const meta = await nodeDeps.read(nodePath.join(workspace.root, p + '.meta'))
          const guid = meta === null ? null : metaGuid(meta)
          if (guid) found.set(guid, nodePath.posix.basename(p).replace(/(?!^)\.[^.]+$/, ''))
        }))
      }
      orca.log(`asset names: ${found.size} in ${Date.now() - started} ms`)
      return found
    })()
    const entry = { at: Date.now(), names }
    assetNames.set(id, entry)
    names.catch(() => {
      if (assetNames.get(id) === entry) assetNames.delete(id)
    })
    return names
  }

  handle('unity.names', async ({ workspaceId, guids }) => {
    const known = await assetNamesOf(await workspaceFor(workspaceId))
    const names: Record<string, string> = {}
    for (const guid of guids.slice(0, 5000)) if (known.has(guid)) names[guid] = known.get(guid)!
    return { names }
  })

  // ---------------------------------------------------------------- Unity: errors from the Editor.log

  const logPath = editorLogPath(process.env, process.platform, nodeOs.homedir())
  /** The log's last 4 MiB: compiles and recent exceptions are at its end. */
  /** The first bytes of the log, where Unity writes the project path. */
  async function readLogHead(bytes: number): Promise<string> {
    try {
      const handle = await openFile(logPath, 'r')
      try {
        const buffer = Buffer.alloc(bytes)
        const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
        return buffer.subarray(0, bytesRead).toString('utf8')
      } finally {
        await handle.close()
      }
    } catch {
      return ''
    }
  }

  async function readLogTail(): Promise<{ text: string; mtime: number } | null> {
    try {
      const info = await stat(logPath)
      const size = Math.min(info.size, 4 * 1024 * 1024)
      const handle = await openFile(logPath, 'r')
      try {
        const buffer = Buffer.alloc(size)
        await handle.read(buffer, 0, size, info.size - size)
        return { text: buffer.toString('utf8'), mtime: info.mtimeMs }
      } finally {
        await handle.close()
      }
    } catch {
      return null
    }
  }

  let logWatcher: FSWatcher | null = null
  let logTimer: ReturnType<typeof setTimeout> | undefined
  function watchLog(): void {
    if (logWatcher) return
    try {
      // The folder, not the file: Unity recreates the log when it starts.
      logWatcher = watch(nodePath.dirname(logPath), (_event, name) => {
        if (name && String(name).toLowerCase() !== 'editor.log') return
        clearTimeout(logTimer)
        logTimer = setTimeout(() => orca.panels.post('unity.changed', {}), 700)
      })
      logWatcher.on('error', () => {
        logWatcher?.close()
        logWatcher = null
      })
      openWatchers.add(logWatcher)
    } catch {
      logWatcher = null
    }
  }

  let problemsCache: { key: string; answer: { log: string | null; project: string | null; matches: boolean; problems: Problem[]; ms: number } } | null = null
  handle('unity.problems', async ({ workspaceId }) => {
    const started = Date.now()
    const workspace = await workspaceFor(workspaceId)
    watchLog()
    // Several readers ask after one change: the log is parsed once per size and time.
    const info = await stat(logPath).catch(() => null)
    const key = info ? `${info.size}:${info.mtimeMs}:${workspace.root}` : ''
    if (key && problemsCache?.key === key) return { ...problemsCache.answer, ms: Date.now() - started }
    const tail = await readLogTail()
    if (!tail) return { log: null, project: null, matches: false, problems: [], ms: Date.now() - started }
    // The project path is near the log's start: read it from there when the tail is cut.
    let project = logProject(tail.text)
    if (!project) {
      project = logProject(await readLogHead(64 * 1024))
    }
    // The Unity project is the opened folder or a folder inside it; paths become the folder's.
    const folder = project === null ? '' : projectFolder(project, workspace.root)
    const matches = folder !== null
    const problems = matches
      ? parseEditorLog(tail.text, project ?? workspace.root)
          .slice(0, 500)
          .map((p) => (folder ? { ...p, path: `${folder}/${p.path}` } : p))
      : []
    const answer = { log: logPath, project, matches, problems, ms: Date.now() - started }
    if (key) problemsCache = { key, answer }
    return answer
  })

  handle('unity.logStamp', async () => {
    // Node's stat opens the file, so the size is current even while Unity holds the log open.
    const info = await stat(logPath).catch(() => null)
    return { stamp: info ? `${info.size}:${info.mtimeMs}` : null }
  })

  // ---------------------------------------------------------------- Unity Editor (Unity CLI)

  /** The `unity` program: on PATH, else where its installer puts it. Not remembered while absent. */
  let unityExe: string | null = null
  async function unityFile(): Promise<string | null> {
    if (unityExe) return unityExe
    let found = await locate('unity')
    if (!found && process.platform === 'win32' && process.env.LOCALAPPDATA) {
      const guess = nodePath.join(process.env.LOCALAPPDATA, 'Unity', 'bin', 'unity.exe')
      found = (await stat(guess).then((s) => s.isFile()).catch(() => false)) ? guess : null
    }
    if (!found) forgetLocated()
    unityExe = found
    return found
  }

  function runUnity(file: string, args: string[], timeoutMs = 15_000) {
    return runFile(file, ['--no-banner', '--non-interactive', ...args], { timeoutMs })
  }

  let instancesCache: { at: number; list: Promise<UnityInstance[]> } | null = null
  function unityInstances(file: string): Promise<UnityInstance[]> {
    if (instancesCache && Date.now() - instancesCache.at < 4000) return instancesCache.list
    const list = runUnity(file, ['status', '--json']).then((r) => parseInstances(r.stdout))
    instancesCache = { at: Date.now(), list }
    return list
  }

  type Target = { file: string; instance: UnityInstance; folder: string } | { reason: string; cli: boolean }
  async function unityTarget(workspaceId: string): Promise<Target> {
    const file = await unityFile()
    if (!file) return { cli: false, reason: 'Unity CLI is not installed' }
    const workspace = await workspaceFor(workspaceId)
    const instances = await unityInstances(file)
    const found = instanceFor(instances, workspace.root)
    if (!found) {
      const open = instances.map((i) => i.projectPath).join(', ')
      orca.log(`unity: none for ${workspace.root}; open: ${open || 'none'}`)
      return { cli: true, reason: `No Unity Editor has ${workspace.root} (or a folder inside it) open${open ? `; Unity has ${open}` : '; no Unity Editor answers'}` }
    }
    return { file, ...found }
  }

  const editorCache = new Map<string, { at: number; answer: Promise<{ cli: boolean; connected: boolean; project: string | null; state: ReturnType<typeof editorState>; reason?: string }> }>()
  handle('unity.editor', ({ workspaceId }) => editorAnswer(workspaceId))

  function editorAnswer(workspaceId: string) {
    const cached = editorCache.get(workspaceId)
    // Readers and the panel all poll: one answer serves them for a moment.
    if (cached && Date.now() - cached.at < 1200) return cached.answer
    const answer = (async () => {
      const target = await unityTarget(workspaceId)
      if ('reason' in target) return { cli: target.cli, connected: false, project: null, state: null, reason: target.reason }
      const port = ['--port', String(target.instance.port), '--result-only']
      const [editor, consoleStatus] = await Promise.all([
        runUnity(target.file, ['command', 'editor', 'status', ...port]),
        runUnity(target.file, ['command', 'console', 'status', ...port])
      ])
      if (editor.code !== 0) {
        instancesCache = null
        return { cli: true, connected: false, project: target.instance.projectPath, state: null, reason: cliFailure(editor.stdout, editor.stderr) }
      }
      const state = editorState(editor.stdout, consoleStatus.code === 0 ? consoleStatus.stdout : null)
      return { cli: true, connected: !!state, project: target.instance.projectPath, state }
    })()
    editorCache.set(workspaceId, { at: Date.now(), answer })
    return answer
  }

  /** Orca projects a running Unity Editor has open (the project or a folder inside it). */
  async function unityProjects(): Promise<{ workspaceId: string; name: string; root: string; unity: string }[]> {
    const file = await unityFile()
    if (!file) return []
    const instances = await unityInstances(file)
    if (!instances.length) return []
    const { workspaces } = await host.call('workspace.list')
    const out: { workspaceId: string; name: string; root: string; unity: string }[] = []
    for (const w of workspaces) {
      if (w.hostId !== null && w.hostId !== 'local') continue
      const root = normalizeRoot(w.path)
      const found = instanceFor(instances, root)
      if (found) out.push({ workspaceId: w.id, name: w.name, root, unity: found.instance.projectPath })
    }
    return out
  }

  /** The project Unity controls act on: the focused one when Unity has it open, else the first Unity project. */
  async function unityProject(): Promise<{ workspaceId: string; name: string } | null> {
    const projects = await unityProjects()
    if (!projects.length) return null
    const focused = (await host.call('workspace.readContext').catch(() => null))?.workspaceId
    return projects.find((p) => p.workspaceId === focused) ?? projects[0]
  }

  handle('unity.projects', async () => {
    const focused = (await host.call('workspace.readContext').catch(() => null))?.workspaceId ?? null
    return { projects: await unityProjects(), focused }
  })

  // ------------------------------------------------ Unity in Orca's status bar

  const raw = orca.host as unknown as { call(method: string, params?: unknown): Promise<unknown> }
  let shownStatus = ''
  async function statusTick(): Promise<void> {
    let item: Record<string, unknown> = { id: 'unity', visible: false }
    try {
      const project = await unityProject()
      if (project) {
        const a = await editorAnswer(project.workspaceId)
        const s = a.state
        if (a.connected && s) {
          const playing = s.playMode === 'playing' || s.playMode === 'paused'
          const label = s.compiling ? 'Compiling…' : s.playMode === 'playing' ? 'Playing' : s.playMode === 'paused' ? 'Paused' : s.compilationFailed ? 'Errors' : 'Ready'
          item = {
            id: 'unity',
            visible: true,
            text: `Unity · ${label}`,
            icon: s.compiling ? 'refresh' : playing ? 'play' : s.compilationFailed ? 'error' : 'blocks',
            tone: s.compilationFailed ? 'danger' : playing ? 'success' : s.compiling ? 'warning' : 'neutral',
            tooltip: `Unity (${project.name}): ${label.toLowerCase()}, ${s.errors} errors, ${s.warnings} warnings in its console. Click: ${playing ? 'stop' : 'play'}. The Scripts panel has the console.`
          }
        }
      }
    } catch {
      // keep it hidden
    }
    const key = JSON.stringify(item)
    if (key === shownStatus) return
    shownStatus = key
    // Without the status bar item in the manifest (not approved yet) there is nothing to update.
    try {
      await raw.call('statusBar.update', item)
    } catch {
      clearInterval(statusTimer)
    }
  }
  const statusTimer = setInterval(() => void statusTick(), 4000)
  // A background poll must not keep a process (such as a test run) alive on its own.
  statusTimer.unref?.()
  openWatchers.add({ close: () => clearInterval(statusTimer) })
  void statusTick()

  async function commandAction(action: 'play' | 'pause' | 'recompile'): Promise<string> {
    const project = await unityProject()
    if (!project) return 'No running Unity Editor has an Orca project open'
    let real: UnityAction = action
    if (action === 'play') {
      const a = await editorAnswer(project.workspaceId)
      if (a.state && (a.state.playMode === 'playing' || a.state.playMode === 'paused')) real = 'stop'
    }
    const target = await unityTarget(project.workspaceId)
    if ('reason' in target) return target.reason
    const result = await runUnity(target.file, ['command', ...actionArgs(real), '--port', String(target.instance.port), '--result-only'], 30_000)
    editorCache.delete(project.workspaceId)
    shownStatus = ''
    void statusTick()
    return result.code === 0 ? `Unity: ${real === 'stop' ? 'stopped' : real === 'play' ? 'playing' : real === 'pause' ? 'pause toggled' : 'recompiling'}` : `Unity: ${cliFailure(result.stdout, result.stderr)}`
  }
  // Commands for the status bar item and the command palette; the manifest must list them
  // (`contributes.commands`), which needs the plugin approved again.
  if (UNITY_COMMANDS) {
    orca.commands.register('unity.playStop', () => commandAction('play'))
    orca.commands.register('unity.pause', () => commandAction('pause'))
    orca.commands.register('unity.recompile', () => commandAction('recompile'))
  }

  handle('unity.run', async ({ workspaceId, action }) => {
    const target = await unityTarget(workspaceId)
    if ('reason' in target) return { ok: false, reason: target.reason }
    const result = await runUnity(target.file, ['command', ...actionArgs(action), '--port', String(target.instance.port), '--result-only'], 30_000)
    editorCache.delete(workspaceId)
    orca.log(`unity ${action}: ${result.code === 0 ? 'ok' : cliFailure(result.stdout, result.stderr)}, ${result.ms} ms`)
    return result.code === 0 ? { ok: true } : { ok: false, reason: cliFailure(result.stdout, result.stderr) }
  })

  handle('unity.console', async ({ workspaceId, level, tail }) => {
    const target = await unityTarget(workspaceId)
    if ('reason' in target) return { connected: false, entries: [], reason: target.reason }
    const args = ['command', 'console', 'get', '--tail', String(Math.max(1, Math.min(tail, 1000))), '--level', level, '--port', String(target.instance.port), '--result-only']
    const result = await runUnity(target.file, args)
    if (result.code !== 0) return { connected: false, entries: [], reason: cliFailure(result.stdout, result.stderr) }
    return { connected: true, entries: parseConsole(result.stdout, target.folder).entries }
  })

  handle('unity.clear', async ({ workspaceId }) => {
    const target = await unityTarget(workspaceId)
    if ('reason' in target) return { ok: false, reason: target.reason }
    const result = await runUnity(target.file, ['command', 'console', 'clear', '--port', String(target.instance.port), '--result-only'])
    editorCache.delete(workspaceId)
    return result.code === 0 ? { ok: true } : { ok: false, reason: cliFailure(result.stdout, result.stderr) }
  })

  // ---------------------------------------------------------------- the Git view

  /**
   * The repositories of a project: the one holding its folder, else those inside it. `key` is what
   * the panel sends back; `cwd` is the repository's top folder (git paths are relative to it).
   */
  async function gitRepos(workspaceId: string, signal?: AbortSignal): Promise<{ root: string; repos: { key: string; label: string; cwd: string }[] }> {
    const workspace = await workspaceFor(workspaceId)
    const top = await runGit('git', ['--no-optional-locks', 'rev-parse', '--show-toplevel'], { cwd: workspace.root, signal, timeoutMs: 10_000 })
    if (top.code === 0 && top.stdout.trim()) return { root: workspace.root, repos: [{ key: '', label: nodePath.basename(top.stdout.trim()), cwd: nodePath.resolve(top.stdout.trim()) }] }
    const nested = await nestedRepos(workspace.root)
    return { root: workspace.root, repos: nested.map((r) => ({ key: r, label: r, cwd: nodePath.join(workspace.root, r) })) }
  }

  async function repoCwd(workspaceId: string, repo: string, signal?: AbortSignal): Promise<{ root: string; cwd: string }> {
    const { root, repos } = await gitRepos(workspaceId, signal)
    const found = repos.find((r) => r.key === repo) ?? repos[0]
    if (!found) throw hostError('not_found', 'No Git repository in this project')
    return { root, cwd: found.cwd }
  }

  /** After a write, the Changed filter and readers should see it at once. */
  function gitTouched(workspaceId: string): void {
    orca.panels.post('project.changed', { workspaceId, paths: [], structure: true, git: true })
  }

  handle('git.view', async ({ workspaceId, repo }, { signal }) => {
    const { root, repos } = await gitRepos(workspaceId, signal)
    const found = repos.find((r) => r.key === repo) ?? repos[0]
    const list = repos.map((r) => ({ key: r.key, label: r.label }))
    if (!found) return { repos: list, repo: null, status: null, prefix: '', error: null }
    const status = await gitops.repoStatus(found.cwd, signal)
    // Where the repository sits from the project folder, to open its files ('' when they match).
    const rel = nodePath.relative(root, found.cwd).replace(/\\/g, '/')
    const prefix = rel.startsWith('..') ? null : rel ? `${rel}/` : ''
    return 'error' in status
      ? { repos: list, repo: found.key, status: null, prefix, error: status.error }
      : { repos: list, repo: found.key, status, prefix, error: null }
  })

  handle('git.stage', async ({ workspaceId, repo, paths, staged }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = staged ? await gitops.stage(cwd, paths, signal) : await gitops.unstage(cwd, paths, signal)
    gitTouched(workspaceId)
    return r
  })

  handle('git.discard', async ({ workspaceId, repo, files }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = await gitops.discard(cwd, files, signal)
    gitTouched(workspaceId)
    return r
  })

  handle('git.commit', async ({ workspaceId, repo, message, all }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = await gitops.commit(cwd, message, all, signal)
    gitTouched(workspaceId)
    return r
  })

  handle('git.sync', async ({ workspaceId, repo, action }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = await gitops.sync(cwd, action, signal)
    if (action === 'pull') gitTouched(workspaceId)
    return r
  })

  handle('git.log', async ({ workspaceId, repo, skip, limit }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = await gitops.log(cwd, skip, limit, signal)
    return Array.isArray(r) ? { commits: r, error: null } : { commits: [], error: r.error }
  })

  handle('git.commitFiles', async ({ workspaceId, repo, sha }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = await gitops.commitFiles(cwd, sha, signal)
    return Array.isArray(r) ? { files: r, error: null } : { files: [], error: r.error }
  })

  handle('git.diff', async ({ workspaceId, repo, sha, file, staged }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = sha ? await gitops.commitDiff(cwd, sha, file.path, signal) : await gitops.workDiff(cwd, file, staged === true, signal)
    return 'error' in r ? { text: '', truncated: false, error: r.error } : { ...r, error: null }
  })

  // ---------------------------------------------------------------- checkpoints and the review

  /** One at a time: a checkpoint is named by its moment and restoring makes one first. */
  let checkQueue: Promise<unknown> = Promise.resolve()
  function queued<T>(work: () => Promise<T>): Promise<T> {
    const task = checkQueue.then(work)
    checkQueue = task.catch(() => undefined)
    return task
  }

  handle('check.list', async ({ workspaceId, repo }, { signal }) => {
    const { cwd } = await repoCwd(workspaceId, repo, signal)
    const r = await checkpoints.listCheckpoints(cwd, signal)
    return 'error' in r ? { items: [], error: r.error } : { items: r, error: null }
  })
  handle('check.create', ({ workspaceId, repo, path, label }) => queued(async () => {
    const { repos } = await gitRepos(workspaceId)
    const holds = path ? repos.filter((r) => r.key && path.startsWith(`${r.key}/`)).sort((a, b) => b.key.length - a.key.length)[0] : undefined
    const found = holds ?? repos.find((r) => r.key === repo) ?? repos[0]
    if (!found) return { id: null, skipped: 0, error: 'Checkpoints need a Git repository' }
    const started = Date.now()
    const r = await checkpoints.createCheckpoint(found.cwd, label)
    orca.log(`checkpoint: ${'error' in r ? r.error : 'kept'}, ${Date.now() - started} ms`)
    if ('error' in r) return { id: null, skipped: 0, error: r.error }
    orca.panels.post('checkpoints.changed', { workspaceId })
    return { ...r, error: null }
  }))
  handle('check.delete', ({ workspaceId, repo, id }) => queued(async () => {
    const r = await checkpoints.deleteCheckpoint((await repoCwd(workspaceId, repo)).cwd, id)
    return { error: 'error' in r ? r.error : null }
  }))
  handle('check.compare', async ({ workspaceId, repo, id }, { signal }) => {
    const r = await checkpoints.compare((await repoCwd(workspaceId, repo, signal)).cwd, id, signal)
    return 'error' in r ? { files: [], skipped: 0, error: r.error } : { ...r, error: null }
  })
  handle('check.file', async ({ workspaceId, repo, id, path }, { signal }) => {
    const r = await checkpoints.compareFile((await repoCwd(workspaceId, repo, signal)).cwd, id, path, signal)
    return 'error' in r ? { hunks: [], binary: false, error: r.error } : { ...r, error: null }
  })
  handle('check.restore', ({ workspaceId, repo, id, paths }) => queued(async () => {
    const r = await checkpoints.restoreFiles((await repoCwd(workspaceId, repo)).cwd, id, paths)
    gitTouched(workspaceId)
    return 'error' in r ? { restored: 0, deleted: 0, error: r.error } : { ...r, error: null }
  }))
  handle('check.undoHunk', ({ workspaceId, repo, id, path, hunk }) => queued(async () => {
    const r = await checkpoints.undoHunk((await repoCwd(workspaceId, repo)).cwd, id, path, hunk)
    gitTouched(workspaceId)
    return { error: 'error' in r ? r.error : null }
  }))

  // ---------------------------------------------------------------- changes against HEAD

  handle('reader.base', async ({ workspaceId, path }, { signal }) => {
    const workspace = await openable(workspaceId, path)
    const repo = await repoOf(workspace.root, path)
    const run = (args: string[]) => runGit('git', ['--no-optional-locks', '-c', 'core.quotepath=off', ...args], { cwd: repo.cwd, signal, timeoutMs: 15_000 })
    const shown = await run(['show', `HEAD:./${repo.path}`])
    if (shown.code === 0) return { text: shown.stdout, git: true }
    // Not in HEAD: a new file in a repository (all lines added), or no Git at all.
    const inside = await run(['rev-parse', '--is-inside-work-tree'])
    return { text: null, git: inside.code === 0 && inside.stdout.trim() === 'true' }
  })
}
