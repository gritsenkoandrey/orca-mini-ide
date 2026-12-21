// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

/** The project Mini IDE works in. */
export type WorkspaceInfo = {
  /** Orca's id, the same in `workspace.readContext` and `workspace.list`. */
  workspaceId: string
  name: string
  kind: 'worktree' | 'folder'
  /** Absolute root in the platform's form. */
  root: string
  branch: string | null
}

export type WorkspaceAnswer =
  | { status: 'ok'; workspace: WorkspaceInfo }
  /** Nothing focused, or the focused one is gone. */
  | { status: 'none' }
  /** Focused but unusable here; `reason` is shown to the person. */
  | { status: 'unsupported'; workspaceId: string; reason: string }

export type TreeAnswer =
  | {
      status: 'ok'
      workspaceId: string
      /**
       * Script paths relative to the root, with `/`, joined by '\n'. One string instead of an
       * array keeps a large project under the 10,000-object limit of a worker answer.
       */
      files: string
      count: number
      /** True when the walk stopped at its limit. */
      truncated: boolean
      ms: number
      /** The extensions in effect, for the panel's empty state. */
      extensions: string[]
    }
  | { status: 'unavailable'; workspaceId: string; reason: string }

export type GitAnswer =
  | {
      status: 'ok'
      workspaceId: string
      /** Changed scripts, encoded by `encodeChanges` (src/lib/changes.ts). */
      changes: string
      /** Changed scripts, one per path. */
      count: number
      /** Changed files of any kind, for «нет изменённых скриптов, но есть N других». */
      total: number
      ms: number
    }
  /** git is not on PATH. */
  | { status: 'no-git'; workspaceId: string }
  /** The project is not inside a Git repository. */
  | { status: 'not-repo'; workspaceId: string }
  | { status: 'error'; workspaceId: string; message: string }

export type TextSearchInput = {
  workspaceId: string
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  /** Search only uncommitted changed scripts (deleted ones never). */
  changedOnly: boolean
  /** Most matches to return; the counts cover all. */
  limit: number
}

export type TextSearchAnswer =
  | {
      status: 'ok'
      workspaceId: string
      query: string
      matches: { path: string; line: number; column: number; preview: string }[]
      matchCount: number
      fileCount: number
      searched: number
      skipped: number
      ms: number
    }
  | { status: 'unavailable'; workspaceId: string; reason: string }

/** Absolute paths of the programs Mini IDE uses; null when not on PATH. */
export type ToolsInfo = { git: string | null; rg: string | null; orca: string | null }

declare module 'orca' {
  interface PluginRequests {
    /**
     * Resolves a workspace to its local root. `workspaceId: null` means the focused one.
     * A different id than last time cancels everything still running for the old one.
     */
    'workspace.resolve': { input: { workspaceId: string | null }; output: WorkspaceAnswer }
    /** Which programs were found. `refresh` looks again after an install. */
    'env.tools': { input: { refresh?: boolean }; output: ToolsInfo }
    /** Uncommitted changes to scripts. Read-only. A newer call cancels an older one. */
    'git.status': { input: { workspaceId: string }; output: GitAnswer }
    /** Literal text in saved scripts. A newer call cancels an older one. */
    'search.text': { input: TextSearchInput; output: TextSearchAnswer }
    /**
     * The file in Orca's active editor tab, when this Orca can tell (a future `editor.getActiveFile`).
     * `supported: false` today: the panel then falls back to the last file it opened itself.
     */
    'editor.active': {
      input: { workspaceId: string }
      output: { supported: boolean; path: string | null }
    }
    /** Every script in the project. A newer call cancels an older one. */
    'tree.list': { input: { workspaceId: string }; output: TreeAnswer }
    /**
     * Opens a project file in Orca's editor. Rejects with `outside_root` or `not_found`.
     * `path` is relative to the root, with `/`.
     */
    'file.open': { input: { workspaceId: string; path: string }; output: { opened: boolean } }
    /**
     * Opens a project file with the cursor at a line (1-based) through the orca CLI. When the CLI
     * fails the file still opens, with `positioned: false` and the `reason`. A newer call cancels
     * an older one. Rejects like `file.open`.
     */
    'file.openAt': {
      input: { workspaceId: string; path: string; line: number; column?: number }
      output: { opened: boolean; positioned: boolean; reason?: string }
    }
  }
}
