// Mini IDE worker: resolves the project, walks it, runs git and search, never sends code anywhere.
// Orca starts it on the panel's first request and transpiles this file when it loads.
import type { OrcaWorkerApi } from 'orca/worker'
import { CancelScope } from './lib/cancel'
import { encodeChanges } from './lib/changes'
import { parseConfig } from './lib/config'
import { forgetLocated, locate, run as runProgram, type RunOptions } from './lib/exec'
import { gitStatus, scriptChanges } from './lib/git'
import { resolveInside } from './lib/paths'
import { walkScripts } from './lib/walk'
import { resolveWorkspace, type WorkspaceHost } from './lib/workspace'
import { openAtLine } from './lib/open'
import { searchFiles } from './lib/search'
import type { GitAnswer, TextSearchAnswer, ToolsInfo, TreeAnswer, WorkspaceInfo } from './protocol'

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

export default function activate(orca: OrcaWorkerApi): void {
  const host = orca.host as unknown as Host
  const scope = new CancelScope()
  /** Roots of the workspaces seen so far, by id. */
  const known = new Map<string, WorkspaceInfo>()
  let currentId: string | null = null

  async function workspaceFor(workspaceId: string): Promise<WorkspaceInfo> {
    const cached = known.get(workspaceId)
    if (cached) return cached
    const answer = await resolveWorkspace(host, workspaceId)
    if (answer.status !== 'ok') {
      throw hostError('unavailable', answer.status === 'unsupported' ? answer.reason : 'Проект не найден')
    }
    known.set(workspaceId, answer.workspace)
    return answer.workspace
  }

  async function readConfig() {
    const settings = (await orca.settings.get()) as Record<string, unknown>
    return parseConfig(settings ?? {})
  }

  orca.panels.handle('workspace.resolve', async ({ workspaceId }) => {
    const answer = await resolveWorkspace(host, workspaceId)
    const id =
      answer.status === 'ok' ? answer.workspace.workspaceId : answer.status === 'unsupported' ? answer.workspaceId : null
    if (id !== currentId) {
      // A project switch: whatever still runs for the old one must not answer.
      scope.abortAll()
      currentId = id
    }
    if (answer.status === 'ok') known.set(answer.workspace.workspaceId, answer.workspace)
    orca.log(`workspace: ${answer.status}${answer.status === 'ok' ? ` ${answer.workspace.root}` : ''}`)
    return answer
  })

  orca.panels.handle('env.tools', async ({ refresh }): Promise<ToolsInfo> => {
    if (refresh) forgetLocated()
    const [git, rg, cli] = await Promise.all([locate('git'), locate('rg'), locate('orca')])
    return { git, rg, orca: cli }
  })

  orca.panels.handle('tree.list', async ({ workspaceId }, { signal }): Promise<TreeAnswer> => {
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

  orca.panels.handle('git.status', async ({ workspaceId }, { signal }): Promise<GitAnswer> => {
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
      const scripts = scriptChanges(result.changes, config)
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

  orca.panels.handle('search.text', async (input, { signal }): Promise<TextSearchAnswer> => {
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
          return { status: 'unavailable', workspaceId, reason: 'Git недоступен: искать среди изменённых нельзя.' }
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
      if (code === 'outside_root') throw hostError('outside_root', `Файл вне проекта: ${path}`)
      throw hostError('not_found', `Файл не найден: ${path}`)
    }
    return workspace
  }

  async function editorOpen(workspaceId: string, path: string): Promise<boolean> {
    const answer = await host.call('editor.open', { workspaceId, path })
    return answer.opened === true
  }

  orca.panels.handle('editor.active', async ({ workspaceId }) => {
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

  orca.panels.handle('file.open', async ({ workspaceId, path }) => {
    await openable(workspaceId, path)
    return { opened: await editorOpen(workspaceId, path) }
  })

  orca.panels.handle('file.openAt', async ({ workspaceId, path, line, column }, { signal }) => {
    const workspace = await openable(workspaceId, path)
    const run = scope.begin('open', signal)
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
}
