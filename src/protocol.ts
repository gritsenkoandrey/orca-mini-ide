// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}
import type { HierMark, HierTarget } from './lib/hierarchy'
import type { Problem, UnityUse } from './lib/unity'
import type { Commit, GitFile, RepoStatus, SyncAction } from './lib/gitops'
import type { ConsoleEntry, EditorState, UnityAction } from './lib/unitycli'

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
      /** Changed files of any kind, for "no changed scripts, but N other changes". */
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

/** What the code reader learns about the document it shows. */
export type ReaderLocation = {
  workspaceId: string
  /** Absolute project root. */
  root: string
  /** Project-relative, with `/`. */
  path: string
  /** Project name, for the reader's header. */
  workspaceName: string
}

/** A line to show; 1-based. */
export type ReaderReveal = { line: number; column?: number }

/** A chat in Orca the reader can send a snippet to. */
export type ChatTargetInfo = {
  id: string
  agent: string
  title: string
  workspace: string
  state: string
  updatedAt: number
}

/** Changed lines of a file against HEAD (see lib/diff.ts). */
export type ReaderMarks = { added: number[]; modified: number[]; deleted: number[] }

/** Where a name is declared in the project. */
export type Declaration = {
  path: string
  /** 1-based. */
  line: number
  /** 1-based column of the name. */
  column: number
  kind: string
  /** The declaring line, trimmed and cut to 160 characters. */
  preview: string
  /** The declaration up to `{`, `;` or `=>`, for quick info. */
  signature?: string
  /** Its `/// <summary>` as plain text. */
  doc?: string
}

/** Who changed a member last (git blame over its lines). */
export type MemberAuthor = { author: string | null; others: number; uncommitted: boolean }

declare module 'orca' {
  interface PluginPanelEvents {
    /** The panel asked to open `path` at a line; a reader tab already showing it scrolls there. */
    'reader.reveal': { workspaceId: string; path: string; line: number; column?: number }
    /**
     * Saved scripts changed on disk (an agent, Unity, another editor). `structure`: files were
     * added, removed or renamed; `git`: the repository changed (a commit, a checkout);
     * `assets`: only scenes, prefabs, assets or script .meta files changed, no code.
     */
    'project.changed': { workspaceId: string; paths: string[]; structure: boolean; git: boolean; assets?: boolean }
    /** A checkpoint was made from a Reader. */
    'checkpoints.changed': { workspaceId: string }
    /** Unity's Editor.log changed: compile errors or exceptions may be new. */
    'unity.changed': Record<string, never>
  }
  interface PluginRequests {
    /**
     * The project file whose text has this fingerprint (see lib/fingerprint.ts), trying files the
     * panel opened lately first, then every script of the known projects. `reveal` is the line
     * the panel asked for when it opened that file a moment ago.
     */
    'reader.locate': {
      /** `workspaceId`: the workspace focused in the reader's window, tried first. */
      input: { hash: string; length: number; workspaceId?: string | null }
      output: { location: ReaderLocation | null; reveal: ReaderReveal | null; ms: number }
    }
    /** Places jumped from and to, for Alt+←/→ and the recent places; `edit`: only worked there. */
    'nav.visit': { input: { workspaceId: string; places: { path: string; line: number }[]; edit?: boolean }; output: { ok: boolean } }
    /** One step back or forward from `now`; null when there is none. */
    'nav.go': { input: { workspaceId: string; delta: -1 | 1; now: { path: string; line: number } }; output: { place: { path: string; line: number } | null } }
    'nav.places': { input: { workspaceId: string }; output: { places: { path: string; line: number; text: string }[] } }
    /** The whole declaration at a line of a saved file, for a peek. */
    'reader.code': { input: { workspaceId: string; path: string; line: number }; output: { start: number; lines: string[] } }
    /** Writes a new C# script from a template; never over an existing file. */
    'script.create': {
      input: { workspaceId: string; folder: string; name: string; kind: import('./lib/newscript').ScriptKind }
      output: { path: string }
    }
    /** Checkpoints of a repository, newest first. `repo` as in the Git view. */
    'check.list': { input: { workspaceId: string; repo: string }; output: { items: import('./lib/checkpoints').Checkpoint[]; error: string | null } }
    /** `path`: a project file whose repository is meant, for the Reader. */
    'check.create': { input: { workspaceId: string; repo?: string; path?: string; label: string }; output: { id: string | null; skipped: number; error: string | null } }
    'check.delete': { input: { workspaceId: string; repo: string; id: string }; output: { error: string | null } }
    /** What changed since a checkpoint, or since the last commit for `id: null`. */
    'check.compare': { input: { workspaceId: string; repo: string; id: string | null }; output: { files: import('./lib/checkpoints').ReviewFile[]; skipped: number; error: string | null } }
    'check.file': { input: { workspaceId: string; repo: string; id: string | null; path: string }; output: { hunks: string[]; binary: boolean; error: string | null } }
    /** Both keep an automatic checkpoint first. */
    'check.restore': { input: { workspaceId: string; repo: string; id: string | null; paths: string[] }; output: { restored: number; deleted: number; error: string | null } }
    'check.undoHunk': { input: { workspaceId: string; repo: string; id: string | null; path: string; hunk: string }; output: { error: string | null } }
    'history.list': {
      input: { workspaceId: string; path: string; clear?: boolean; label?: string }
      output: { snapshots: import('./lib/history').Snapshot[]; enabled: boolean; tooLarge: boolean }
    }
    /** Changed lines of a saved project file against HEAD. Read-only; no marks without Git. */
    'reader.marks': { input: { workspaceId: string; path: string }; output: ReaderMarks }
    /** Declarations of a type or member name in the project's scripts, types first. */
    'reader.declarations': {
      input: { workspaceId: string; name: string }
      output: { declarations: Declaration[]; searched: number; ms: number }
    }
    /**
     * Hints for the reader's types and members: whole-word mentions of each name in all scripts
     * (declarations included) and, when the file is in Git, who changed each member's lines last.
     */
    'reader.vision': {
      input: { workspaceId: string; path: string; members: { name: string; from: number; to: number }[] }
      output: { mentions: Record<string, number>; authors: (MemberAuthor | null)[] | null; ms: number }
    }
    /** Whole-word, case-sensitive mentions of a name in the project's scripts, for "find usages". */
    'reader.usages': {
      input: { workspaceId: string; name: string }
      output: { matches: { path: string; line: number; column: number; preview: string }[]; matchCount: number; ms: number }
    }
    /** Types declared in the project's scripts and their kinds, for coloring. Kept for a minute. */
    'reader.types': {
      input: { workspaceId: string }
      output: { types: Record<string, 'class' | 'struct' | 'interface' | 'enum'>; ms: number }
    }
    /**
     * Everything "go to" offers: every script (`files`, '\n'-joined) and every type declared in
     * them (`types`: lines of name, kind, path and line, tab-separated). Kept until a file changes.
     */
    'project.items': { input: { workspaceId: string }; output: { files: string; types: string; ms: number } }
    /** Files opened lately in the panel or the reader, newest first. */
    'project.recent': { input: { workspaceId: string }; output: { paths: string[] } }
    /** The change in a saved file against HEAD that covers `line`, with the old text. */
    'reader.hunk': {
      input: { workspaceId: string; path: string; line: number }
      output: { hunk: { newStart: number; newCount: number; oldStart: number; oldLines: string[]; newLines: string[] } | null }
    }
    /** Orca chats, newest first. `error` when the orca CLI could not list them. */
    'chat.list': { input: Record<string, never>; output: { chats: ChatTargetInfo[]; error?: string } }
    /** Sends a message to a chat through `orca agent send`. */
    'chat.send': { input: { id: string; text: string }; output: { sent: boolean; reason?: string } }
    /** The project's current Git branch, for the reader's status bar; null without Git or when detached. */
    'reader.branch': { input: { workspaceId: string }; output: { branch: string | null } }
    /** Prefabs, scenes and assets that use a script, by the GUID in its .meta. */
    'unity.uses': { input: { workspaceId: string; path: string }; output: { guid: string | null; uses: UnityUse[]; details: import('./lib/inspector').Binding[]; partial: boolean; ms: number } }
    /** File names of assets by GUID, from their .meta files. Unknown GUIDs are left out. */
    'unity.names': { input: { workspaceId: string; guids: string[] }; output: { names: Record<string, string> } }
    /**
     * Compile errors, warnings and exceptions from Unity's Editor.log since the latest compile.
     * `matches: false` when the log belongs to another project (then no problems).
     */
    'unity.problems': {
      input: { workspaceId: string }
      output: { log: string | null; project: string | null; matches: boolean; problems: Problem[]; ms: number }
    }
    /**
     * Size and time of Unity's Editor.log, for an open reader to poll: on Windows the folder
     * watcher often stays silent while Unity keeps the log open. `null` when there is no log.
     */
    'unity.logStamp': {
      input: Record<string, never>
      output: { stamp: string | null }
    }
    /**
     * The Unity Editor running this project, through the Unity CLI. `cli: false` when the CLI is
     * not installed; `connected: false` when no Editor has the project open (`reason` says why).
     */
    'unity.editor': {
      input: { workspaceId: string }
      output: { cli: boolean; connected: boolean; project: string | null; state: EditorState | null; reason?: string }
    }
    /** Orca projects a running Unity Editor has open, and the focused project. */
    'unity.projects': {
      input: Record<string, never>
      output: { projects: { workspaceId: string; name: string; root: string; unity: string }[]; focused: string | null }
    }
    /** Play, stop, pause (toggles) or recompile in the project's Editor. */
    'unity.run': {
      input: { workspaceId: string; action: UnityAction }
      output: { ok: boolean; reason?: string }
    }
    /** The Editor's console, newest last; repeats folded. Paths are from the opened folder. */
    'unity.console': {
      input: { workspaceId: string; level: 'log' | 'warn' | 'error'; tail: number }
      output: { connected: boolean; entries: ConsoleEntry[]; reason?: string }
    }
    /** Clears the Editor's console. */
    'unity.clear': {
      input: { workspaceId: string }
      output: { ok: boolean; reason?: string }
    }
    /**
     * The file as it is in HEAD, for the reader's own diff (it follows unsaved edits). `text: null`
     * with `git: true` for a file Git does not have yet; `git: false` outside a repository.
     */
    'reader.base': { input: { workspaceId: string; path: string }; output: { text: string | null; git: boolean } }
    /** Agents a new chat can start with (`orca agent installed`), the default first. */
    'chat.agents': { input: Record<string, never>; output: { agents: { id: string; name: string; isDefault: boolean }[]; error?: string } }
    /** Starts a new chat with `agent` in the workspace, `prompt` as its first message, and shows it. */
    'chat.launch': { input: { workspaceId: string; agent: string; prompt: string }; output: { launched: boolean; reason?: string } }
    /** Gutter icons for a file: what its types and members override or implement, and what overrides them. */
    'reader.hierarchy': { input: { workspaceId: string; path: string }; output: { marks: HierMark[]; ms: number } }
    /** Every type deriving from or implementing `name`, by the base lists in the scripts' text. */
    'reader.inheritors': { input: { workspaceId: string; name: string }; output: { targets: HierTarget[]; ms: number } }
    /**
     * Resolves a workspace to its local root. `workspaceId: null` means the focused one.
     * A different id than last time cancels everything still running for the old one.
     */
    'workspace.resolve': { input: { workspaceId: string | null }; output: WorkspaceAnswer }
    /** Which programs were found. `refresh` looks again after an install. */
    'env.tools': { input: { refresh?: boolean }; output: ToolsInfo }
    /** Uncommitted changes to scripts. Read-only. A newer call cancels an older one. */
    'git.status': { input: { workspaceId: string }; output: GitAnswer }
    /** The Git view: the project's repositories and one's branch and changes. Read-only. */
    'git.view': {
      input: { workspaceId: string; repo: string }
      output: { repos: { key: string; label: string }[]; repo: string | null; status: RepoStatus | null; prefix: string | null; error: string | null }
    }
    /** Stages (`staged: true`) or unstages files. Paths from the repository. Writes the index. */
    'git.stage': { input: { workspaceId: string; repo: string; paths: string[]; staged: boolean }; output: GitDone }
    /** Throws away unstaged changes; deletes untracked files. The panel asks first. */
    'git.discard': { input: { workspaceId: string; repo: string; files: GitFile[] }; output: GitDone }
    /** Commits the staged changes, or everything with `all`. */
    'git.commit': { input: { workspaceId: string; repo: string; message: string; all: boolean }; output: GitDone & { short?: string } }
    /** Fetch, pull (fast-forward only) or push. */
    'git.sync': { input: { workspaceId: string; repo: string; action: SyncAction }; output: GitDone }
    'git.log': { input: { workspaceId: string; repo: string; skip: number; limit: number }; output: { commits: Commit[]; error: string | null } }
    'git.commitFiles': { input: { workspaceId: string; repo: string; sha: string }; output: { files: GitFile[]; error: string | null } }
    /** A file's diff in a commit (`sha`), or its staged or unstaged changes. */
    'git.diff': {
      input: { workspaceId: string; repo: string; sha?: string; file: GitFile; staged?: boolean }
      output: { text: string; truncated: boolean; error: string | null }
    }
    /** Literal text in saved scripts. A newer call cancels an older one. */
    'search.text': { input: TextSearchInput; output: TextSearchAnswer }
    /**
     * Replaces every match of a text search in the scripts on disk (the same files and options as
     * `search.text`). Writes files: the panel asks first.
     */
    /** What renaming a C# name would change: matches per script, and the script named after it. */
    'rename.preview': {
      input: { workspaceId: string; name: string }
      output: Pick<import('./lib/renamePlan').RenamePlan, 'token' | 'files' | 'skipped' | 'total' | 'file'>
    }
    /** Undo is limited to the last successful rename in this worker. */
    'rename.latest': { input: { workspaceId: string }; output: { token: string; old: string; next: string; moved: string | null } | null }
    'rename.undo': { input: { workspaceId: string; token: string }; output: { restored: string | null } }
    /** Apply selected preview matches and optionally move the script with its Unity metadata. */
    'rename.apply': {
      input: { workspaceId: string; name: string; newName: string; renameFile: boolean; token: string; selected: number[]; preserve?: boolean }
      output: { files: number; matches: number; renamed: string | null; failed: string[] }
    }
    'search.replace': {
      input: Omit<TextSearchInput, 'limit'> & { replacement: string }
      output: { files: number; matches: number; failed: string[] }
    }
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

export type GitDone = { ok: true } | { ok: false; reason: string }
