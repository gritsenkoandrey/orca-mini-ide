// Changed files as the panel sees them. Pure: shared by the worker and the panel.

/**
 * One letter per path, as VS Code shows them: M modified, A added (staged new file),
 * U untracked (new, not staged), D deleted, R renamed, ! conflict.
 */
export type ChangeKind = 'M' | 'A' | 'U' | 'D' | 'R' | '!'

export type Change = {
  /** Project-relative path with `/`; for a rename, the new path. */
  path: string
  kind: ChangeKind
  /** A rename's old path, project-relative; null when it lies outside the project. */
  oldPath?: string | null
  /** True when the file is not on disk: never open or search it. */
  deleted: boolean
  /** Lines added and removed since the last commit; absent when unknown (a binary file, too many changes). */
  added?: number
  removed?: number
}

export const KIND_TITLES: Record<ChangeKind, string> = {
  M: 'modified',
  A: 'added',
  U: 'untracked',
  D: 'deleted',
  R: 'renamed',
  '!': 'conflict'
}

/**
 * One line per change, `kind\tpath\toldPath`, then the line counts when known: a single string keeps a big change list under the
 * object limit of a worker answer. Paths never hold tabs or newlines in practice; such a path is
 * dropped rather than garbling the list.
 */
export function encodeChanges(changes: readonly Change[]): string {
  return changes
    .filter((c) => !/[\t\n]/.test(c.path + (c.oldPath ?? '')))
    .map((c) => `${c.kind}\t${c.path}\t${c.oldPath ?? ''}${c.added === undefined ? '' : `\t${c.added}\t${c.removed ?? 0}`}`)
    .join('\n')
}

export function decodeChanges(text: string): Change[] {
  if (!text) return []
  return text.split('\n').map((line) => {
    const [kind, path, oldPath, added, removed] = line.split('\t') as [ChangeKind, string, string, string?, string?]
    const change: Change = { path, kind, deleted: kind === 'D' }
    if (oldPath) change.oldPath = oldPath
    if (added !== undefined) {
      change.added = Number(added)
      change.removed = Number(removed)
    }
    return change
  })
}
