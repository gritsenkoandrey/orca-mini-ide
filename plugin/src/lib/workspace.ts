// Finding the project root: readContext gives the focused id, workspace.list gives its path.
import { promises as fs } from 'node:fs'
import type { WorkspaceAnswer } from '../protocol'
import { normalizeRoot } from './paths'

/** The host calls this module needs; Orca's worker host satisfies it. */
export type WorkspaceHost = {
  call(method: 'workspace.readContext'): Promise<{ workspaceId?: string } | null>
  call(method: 'workspace.list'): Promise<{
    workspaces: {
      id: string
      kind: 'worktree' | 'folder'
      name: string
      path: string
      branch: string | null
      hostId: string | null
    }[]
  }>
}

export async function resolveWorkspace(host: WorkspaceHost, workspaceId: string | null): Promise<WorkspaceAnswer> {
  const id = workspaceId ?? (await host.call('workspace.readContext'))?.workspaceId ?? null
  if (!id) return { status: 'none' }

  const { workspaces } = await host.call('workspace.list')
  const row = workspaces.find((w) => w.id === id)
  if (!row) return { status: 'none' }

  if (row.hostId !== null && row.hostId !== 'local') {
    return { status: 'unsupported', workspaceId: id, reason: 'The project is on a remote host: Mini IDE works with local projects only.' }
  }

  const root = normalizeRoot(row.path)
  try {
    if (!(await fs.stat(root)).isDirectory()) throw new Error('not a directory')
  } catch {
    return { status: 'unsupported', workspaceId: id, reason: `Project folder is unavailable: ${root}` }
  }

  return {
    status: 'ok',
    workspace: { workspaceId: id, name: row.name, kind: row.kind, root, branch: row.branch }
  }
}
