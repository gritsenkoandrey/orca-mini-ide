// Mini IDE "Scripts" panel. State lives in atoms; the worker does all file and process work.
import {
  atom,
  Box,
  Button,
  Callout,
  derived,
  EmptyState,
  IconButton,
  Input,
  on,
  plugin,
  read,
  Row,
  set,
  settings,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  Tree,
  update,
  type IconName,
  type PanelContext
} from 'orca'
import { filterByName } from './lib/filter'
import { decodeChanges, KIND_TITLES, type Change, type ChangeKind } from './lib/changes'
import { ancestorKeys, buildIndex, fileKey, filePathOf, flatten, toItems, type Decorate, type FileChildren } from './lib/tree'
import { ChangedList, MAX_COLORED_ROWS } from './panel-changes'
import type { GitAnswer, TextSearchAnswer, ToolsInfo, WorkspaceAnswer } from './protocol'
import { GitView, gitChanged, gitCount, gitShown, refreshGit, setupGit } from './panel-git'
import { NewScript, toggleNewScript } from './panel-newscript'
import { ConsoleView, ErrorsView, UnityBar, errorCount, pollUnity, setupUnity, unityEditor, view } from './panel-unity'

type Loaded = { state: 'loading' } | { state: 'ready'; answer: WorkspaceAnswer } | { state: 'error'; message: string }

type TreeState =
  | { state: 'empty' }
  | { state: 'loading'; workspaceId: string }
  | {
      state: 'ready'
      workspaceId: string
      files: string
      count: number
      truncated: boolean
      ms: number
      extensions: string[]
    }
  | { state: 'error'; workspaceId: string; message: string }

type GitState = { state: 'empty' } | { state: 'loading'; workspaceId: string } | { state: 'ready'; answer: GitAnswer }

const workspace = atom<Loaded>({ state: 'loading' })
const tools = atom<ToolsInfo | null>(null)
const tree = atom<TreeState>({ state: 'empty' })
const git = atom<GitState>({ state: 'empty' })
/** True while a reload runs over what is already shown. */
const reloading = atom(false)
/** What went wrong opening a file, or why the cursor is not on the line. */
const openNotice = atom<{ title: string; text: string } | null>(null)

/** Per Orca workspace: open folders, the selected row and the filter. */
const expanded = atom<string[]>('tree.expanded', [], { persist: 'workspace' })
const selected = atom<string>('tree.selected', '', { persist: 'workspace' })
const changedOnly = atom<boolean>('filter.changed', false, { persist: 'workspace' })
/** The file name query, per workspace. */
const nameQuery = atom<string>('search.name', '', { persist: 'workspace' })
/** What the search box searches: file names or text in code. */
const searchMode = atom<'name' | 'text'>('search.mode', 'name', { persist: 'workspace' })
const textQuery = atom<string>('search.text', '', { persist: 'workspace' })
const caseSensitive = atom<boolean>('search.case', false, { persist: 'workspace' })
const wholeWord = atom<boolean>('search.word', false, { persist: 'workspace' })
/** How many matches to ask for; "More" raises it. */
export const TEXT_PAGE = 200
const textLimit = atom(TEXT_PAGE)
/** Delay after the last key before a text search starts. */
export const TEXT_DEBOUNCE_MS = 250

type TextState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; answer: TextSearchAnswer }
  | { state: 'error'; message: string }
const textResult = atom<TextState>({ state: 'idle' })
/** The replacement for a text search, and whether the person is confirming "replace all". */
const replaceText = atom('')
const replaceAsk = atom(false)
const replaceNotice = atom<{ tone: 'success' | 'danger'; text: string } | null>(null)
const replaceBusy = atom(false)
/** True while a text search runs over results already shown. */
const textBusy = atom(false)

/** The last file opened from this panel, per workspace: what "reveal in tree" finds. */
const lastOpened = atom<string>('open.last', '', { persist: 'workspace' })
/** Whether this Orca tells plugins its active editor tab (a future editor.getActiveFile). */
const activeSupported = atom(false)
/** The view before "reveal in tree" cleared a filter, for "Back to results". */
type ViewSnapshot = { changedOnly: boolean; searchMode: 'name' | 'text'; nameQuery: string }
const revealSnapshot = atom<ViewSnapshot | null>(null)

/** Folders the person closed while a filter opens matching folders on its own. */
const collapsedAuto = atom<string[]>([])

/** Above this many matches, folders stay closed: opening them all would be too much to draw. */
export const AUTO_OPEN_LIMIT = 300

/** The changes, when git answered. */
const changes = derived<Change[]>(() => {
  const g = read(git)
  return g.state === 'ready' && g.answer.status === 'ok' ? decodeChanges(g.answer.changes) : []
})
const changeByPath = derived(() => new Map(read(changes).map((c) => [c.path, c])))
/** Whether the filter can be used: git answered for this project. */
const gitUsable = derived(() => {
  const g = read(git)
  return g.state === 'ready' && g.answer.status === 'ok'
})
const showChanged = derived(() => read(changedOnly) && read(gitUsable))

/** Files before the name search: all scripts, or the changed ones. */
const sourceFiles = derived<string[]>(() => {
  if (read(showChanged)) return read(changes).map((c) => c.path)
  const t = read(tree)
  return t.state === 'ready' && t.files ? t.files.split('\n') : []
})
const textActive = derived(() => read(searchMode) === 'text' && read(textQuery).trim() !== '')
const searching = derived(() => (read(searchMode) === 'name' && read(nameQuery).trim() !== '') || read(textActive))
const textMatches = derived(() => {
  const r = read(textResult)
  return r.state === 'ready' && r.answer.status === 'ok' ? r.answer.matches : []
})
const matchesByPath = derived(() => {
  const map = new Map<string, TextMatchRow[]>()
  for (const m of read(textMatches)) {
    const rows = map.get(m.path) ?? []
    rows.push(m)
    map.set(m.path, rows)
  }
  return map
})
const visibleFiles = derived(() => {
  if (read(textActive)) return [...read(matchesByPath).keys()]
  return read(searchMode) === 'name' ? filterByName(read(sourceFiles), read(nameQuery)) : read(sourceFiles)
})
const index = derived(() => buildIndex(read(visibleFiles)))

/** Whether folders of the shown files open on their own: in "Changed" and while searching. */
const autoOpen = derived(() => (read(showChanged) || read(searching)) && read(visibleFiles).length <= AUTO_OPEN_LIMIT)

/** Open folders: the person's, plus those a filter opens unless the person closed them. */
const openKeys = derived(() => {
  const keys = new Set(read(expanded))
  if (read(autoOpen)) {
    const closed = new Set(read(collapsedAuto))
    const withRows = read(textActive)
    for (const file of read(visibleFiles)) {
      for (const key of ancestorKeys(file)) if (!closed.has(key)) keys.add(key)
      if (withRows && !closed.has(fileKey(file))) keys.add(fileKey(file))
    }
  }
  return keys
})

function setNameQuery(value: string): void {
  set(revealSnapshot, null)
  set(nameQuery, value)
  set(collapsedAuto, [])
}

const KIND_ICONS: Record<ChangeKind, IconName> = { M: 'edit', A: 'add', U: 'add', D: 'delete', R: 'next', '!': 'warning' }

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function folderOf(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

/** `+12 −3`, without a zero side; '' for no lines. */
function lineCounts(added: number, removed: number): string {
  return [added ? `+${added}` : '', removed ? `−${removed}` : ''].filter(Boolean).join(' ')
}

/** Where a renamed file came from: the old name, with its folder when that changed too; '' for other changes. */
function renamedFrom(change: Change): string {
  if (change.kind !== 'R' || !change.oldPath) return ''
  return folderOf(change.oldPath) === folderOf(change.path) ? baseName(change.oldPath) : change.oldPath
}

/** The letter, as in VS Code (the line under the tree spells them out), the changed lines, and for a rename where it came from. */
export function describeChange(change: Change): string {
  const lines = lineCounts(change.added ?? 0, change.removed ?? 0)
  const from = renamedFrom(change)
  return `${change.kind === '!' ? '! conflict' : change.kind}${lines && ` ${lines}`}${from && ` ← ${from}`}`
}

/** "11 changed: 7 modified, 4 untracked · +120 −8". */
export function changeSummary(list: readonly Change[]): string {
  const parts = (Object.keys(KIND_TITLES) as ChangeKind[])
    .map((kind) => [list.filter((c) => c.kind === kind).length, KIND_TITLES[kind]] as const)
    .filter(([n]) => n > 0)
    .map(([n, title]) => `${n} ${title}`)
  const lines = lineCounts(list.reduce((n, c) => n + (c.added ?? 0), 0), list.reduce((n, c) => n + (c.removed ?? 0), 0))
  return `${list.length} changed: ${parts.join(', ')}${lines && ` · ${lines}`}`
}

const decorate: Decorate = (path) => {
  const change = read(changeByPath).get(path)
  if (!change) return undefined
  return { description: describeChange(change), icon: KIND_ICONS[change.kind], disabled: change.deleted }
}

type TextMatchRow = { path: string; line: number; column: number; preview: string }

const MATCH_PREFIX = 'm:'

/** A match row's key: line and column first, so the path may hold any character. */
export function matchKey(m: { path: string; line: number; column: number }): string {
  return `${MATCH_PREFIX}${m.line}:${m.column}:${m.path}`
}

export function matchOf(key: string): { path: string; line: number; column: number } | null {
  if (!key.startsWith(MATCH_PREFIX)) return null
  const rest = key.slice(MATCH_PREFIX.length)
  const first = rest.indexOf(':')
  const second = rest.indexOf(':', first + 1)
  if (first < 0 || second < 0) return null
  return { line: Number(rest.slice(0, first)), column: Number(rest.slice(first + 1, second)), path: rest.slice(second + 1) }
}

const matchRows: FileChildren = (path) =>
  read(matchesByPath)
    .get(path)
    ?.map((m) => ({ key: matchKey(m), label: `${m.line}  ${m.preview}` }))

const selectedInView = derived(() => {
  const key = read(selected)
  if (read(textActive)) return key
  const match = matchOf(key)
  return match ? fileKey(match.path) : key
})

const items = derived(() => toItems(read(index), read(openKeys), decorate, read(textActive) ? matchRows : undefined, read(showChanged) || read(searching)))

/** The workspace id Orca last reported as focused; undefined until the first event. */
let focusedId: string | null | undefined

/** Runs one kind of request at a time: starting a new one aborts the old, whose answer is dropped. */
function latest() {
  let generation = 0
  let controller: AbortController | null = null
  return {
    start() {
      const mine = ++generation
      controller?.abort()
      const own = new AbortController()
      controller = own
      return {
        signal: own.signal,
        current: () => mine === generation,
        done: () => {
          if (controller === own) controller = null
        }
      }
    },
    abort: () => controller?.abort()
  }
}

const resolveRuns = latest()
const treeRuns = latest()
const gitRuns = latest()

function errorText(error: unknown): string {
  const e = error as { code?: string; message?: string }
  return e.message || e.code || String(error)
}

/** `one` for 1, else `many`: "1 script", "3 scripts". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many
}

function currentWorkspaceId(): string | null {
  const w = read(workspace)
  return w.state === 'ready' && w.answer.status === 'ok' ? w.answer.workspace.workspaceId : null
}

/** Asks the worker for every script of the project; only the newest answer lands. */
export async function loadTree(workspaceId: string): Promise<void> {
  const run = treeRuns.start()
  const shown = read(tree)
  if (shown.state === 'ready' && shown.workspaceId === workspaceId) set(reloading, true)
  else set(tree, { state: 'loading', workspaceId })
  try {
    const answer = await plugin.request('tree.list', { workspaceId }, { signal: run.signal, timeoutMs: 60_000 })
    if (!run.current() || currentWorkspaceId() !== workspaceId) return
    set(
      tree,
      answer.status === 'ok'
        ? {
            state: 'ready',
            workspaceId,
            files: answer.files,
            count: answer.count,
            truncated: answer.truncated,
            ms: answer.ms,
            extensions: answer.extensions
          }
        : { state: 'error', workspaceId, message: answer.reason }
    )
  } catch (error) {
    if (!run.current()) return
    set(tree, { state: 'error', workspaceId, message: errorText(error) })
  } finally {
    if (run.current()) set(reloading, false)
    run.done()
  }
}

/** Asks the worker for the project's uncommitted changes. */
export async function loadGit(workspaceId: string): Promise<void> {
  const run = gitRuns.start()
  const shown = read(git)
  if (!(shown.state === 'ready' && shown.answer.workspaceId === workspaceId)) set(git, { state: 'loading', workspaceId })
  try {
    const answer = await plugin.request('git.status', { workspaceId }, { signal: run.signal, timeoutMs: 60_000 })
    if (!run.current() || currentWorkspaceId() !== workspaceId) return
    set(git, { state: 'ready', answer })
  } catch (error) {
    if (!run.current()) return
    set(git, { state: 'ready', answer: { status: 'error', workspaceId, message: errorText(error) } })
  } finally {
    run.done()
  }
}

function loadProject(workspaceId: string): void {
  void checkActiveSupport(workspaceId)
  void loadTree(workspaceId)
  void loadGit(workspaceId)
  void refreshGit()
  if (read(textActive)) void runTextSearch()
}

const textRuns = latest()
let textTimer: ReturnType<typeof setTimeout> | null = null

/** Searches now for the current query, options and filter; only the newest answer lands. */
export async function runTextSearch(): Promise<void> {
  if (textTimer) clearTimeout(textTimer)
  textTimer = null
  const workspaceId = currentWorkspaceId()
  const query = read(textQuery)
  if (!workspaceId || read(searchMode) !== 'text' || query.trim() === '') {
    textRuns.abort()
    set(textResult, { state: 'idle' })
    set(textBusy, false)
    return
  }
  const run = textRuns.start()
  if (read(textResult).state === 'ready') set(textBusy, true)
  else set(textResult, { state: 'loading' })
  try {
    const answer = await plugin.request(
      'search.text',
      {
        workspaceId,
        query,
        caseSensitive: read(caseSensitive),
        wholeWord: read(wholeWord),
        changedOnly: read(showChanged),
        limit: read(textLimit)
      },
      { signal: run.signal, timeoutMs: 120_000 }
    )
    if (!run.current() || currentWorkspaceId() !== workspaceId) return
    set(textResult, { state: 'ready', answer })
  } catch (error) {
    if (!run.current()) return
    set(textResult, { state: 'error', message: errorText(error) })
  } finally {
    if (run.current()) set(textBusy, false)
    run.done()
  }
}

/** Searches after a short pause, so typing does not start a search per key. */
function scheduleTextSearch(): void {
  if (textTimer) clearTimeout(textTimer)
  textTimer = setTimeout(() => void runTextSearch(), TEXT_DEBOUNCE_MS)
}

function setTextQuery(value: string): void {
  set(revealSnapshot, null)
  set(textQuery, value)
  set(textLimit, TEXT_PAGE)
  set(collapsedAuto, [])
  if (value.trim() === '') void runTextSearch()
  else scheduleTextSearch()
}

function setSearchMode(mode: 'name' | 'text'): void {
  if (read(searchMode) === mode) return
  set(revealSnapshot, null)
  set(searchMode, mode)
  set(collapsedAuto, [])
  void runTextSearch()
}

function toggleOption(option: typeof caseSensitive): void {
  update(option, (v) => !v)
  set(textLimit, TEXT_PAGE)
  void runTextSearch()
}

function setChangedOnly(value: boolean): void {
  set(view, 'scripts')
  gitShown(false)
  if (read(changedOnly) === value) return
  set(revealSnapshot, null)
  set(changedOnly, value)
  set(textLimit, TEXT_PAGE)
  if (read(textActive)) void runTextSearch()
}

function showMore(): void {
  update(textLimit, (n) => n + TEXT_PAGE)
  void runTextSearch()
}

/** Asks the worker for the focused project's root, then loads its tree and changes. */
export async function resolveFocused(): Promise<void> {
  const run = resolveRuns.start()
  if (read(workspace).state !== 'ready') set(workspace, { state: 'loading' })
  try {
    const answer = await plugin.request('workspace.resolve', { workspaceId: focusedId ?? null }, { signal: run.signal })
    if (!run.current()) return
    const previous = currentWorkspaceId()
    set(workspace, { state: 'ready', answer })
    if (answer.status === 'ok') {
      if (answer.workspace.workspaceId !== previous) {
        set(collapsedAuto, [])
        set(textResult, { state: 'idle' })
        set(revealSnapshot, null)
      }
      loadProject(answer.workspace.workspaceId)
    } else {
      set(tree, { state: 'empty' })
      set(git, { state: 'empty' })
    }
  } catch (error) {
    if (!run.current()) return
    set(workspace, { state: 'error', message: errorText(error) })
  } finally {
    run.done()
  }
}

async function loadTools(refresh: boolean): Promise<void> {
  try {
    set(tools, await plugin.request('env.tools', { refresh }))
  } catch {
    set(tools, null)
  }
}

function refresh(): void {
  void resolveFocused()
  void loadTools(true)
}

async function openFile(path: string): Promise<void> {
  const workspaceId = currentWorkspaceId()
  if (!workspaceId || read(changeByPath).get(path)?.deleted) return
  set(openNotice, null)
  try {
    const answer = await plugin.request('file.open', { workspaceId, path })
    if (answer.opened) set(lastOpened, path)
  } catch (error) {
    set(openNotice, { title: 'File did not open', text: errorText(error) })
  }
}

const openRuns = latest()

async function checkActiveSupport(workspaceId: string): Promise<void> {
  try {
    const answer = await plugin.request('editor.active', { workspaceId })
    set(activeSupported, answer.supported)
  } catch {
    set(activeSupported, false)
  }
}

/** The file to show: Orca's active tab when it can tell, else the last one opened from here. */
async function revealTarget(): Promise<string | null> {
  const workspaceId = currentWorkspaceId()
  if (!workspaceId) return null
  if (read(activeSupported)) {
    try {
      const answer = await plugin.request('editor.active', { workspaceId })
      if (answer.supported) return answer.path
    } catch {
      // fall back below
    }
  }
  return read(lastOpened) || null
}

/** Whether the current filter, search or text results hide `path` from the tree. */
function hiddenByView(path: string): boolean {
  if (read(textActive)) return true
  if (read(showChanged) && !read(changeByPath).has(path)) return true
  return read(searchMode) === 'name' && !filterByName([path], read(nameQuery)).length
}

/** Opens the folders down to `path` and selects it, clearing filters that hide it for a while. */
export function revealInTree(path: string): void {
  const t = read(tree)
  const known = t.state === 'ready' && t.files.split('\n').includes(path)
  if (!known) {
    set(openNotice, {
      title: 'File is not in the tree',
      text: `${path} was deleted, renamed or excluded in settings.`
    })
    return
  }
  set(openNotice, null)
  if (hiddenByView(path)) {
    if (!read(revealSnapshot)) {
      set(revealSnapshot, { changedOnly: read(changedOnly), searchMode: read(searchMode), nameQuery: read(nameQuery) })
    }
    set(changedOnly, false)
    set(searchMode, 'name')
    set(nameQuery, '')
    set(collapsedAuto, [])
  }
  update(expanded, (keys) => [...new Set([...keys, ...ancestorKeys(path)])])
  set(selected, fileKey(path))
}

async function revealOpened(): Promise<void> {
  const path = await revealTarget()
  if (path) revealInTree(path)
  else set(openNotice, { title: 'Nothing to reveal', text: 'Open a file from this panel first.' })
}

/** Puts back the filter, search mode and query that "reveal in tree" cleared. */
export function returnToResults(): void {
  const snap = read(revealSnapshot)
  if (!snap) return
  set(revealSnapshot, null)
  set(changedOnly, snap.changedOnly)
  set(searchMode, snap.searchMode)
  set(nameQuery, snap.nameQuery)
  set(collapsedAuto, [])
  if (read(textActive) && read(textResult).state !== 'ready') void runTextSearch()
}

/** Opens a match with the cursor on its line; a quicker second click wins. */
async function openMatch(match: { path: string; line: number; column: number }): Promise<void> {
  const workspaceId = currentWorkspaceId()
  if (!workspaceId) return
  const run = openRuns.start()
  set(openNotice, null)
  try {
    const answer = await plugin.request('file.openAt', { workspaceId, ...match }, { signal: run.signal })
    if (!run.current()) return
    if (answer.opened) set(lastOpened, match.path)
    if (!answer.positioned && answer.opened) {
      set(openNotice, { title: `File opened, but not at line ${match.line}`, text: answer.reason ?? '' })
    } else if (!answer.opened) {
      set(openNotice, { title: 'File did not open', text: answer.reason ?? '' })
    }
  } catch (error) {
    if (!run.current()) return
    set(openNotice, { title: 'File did not open', text: errorText(error) })
  } finally {
    run.done()
  }
}

function openRow(key: string): void {
  const match = matchOf(key)
  if (match) {
    void openMatch(match)
    return
  }
  const path = filePathOf(key)
  if (path) void openFile(path)
}

function onSelect({ key }: { key: string }): void {
  set(selected, key)
  openRow(key)
}

function onAction({ key }: { key: string }): void {
  openRow(key)
}

function onToggle({ key, expanded: open }: { key: string; expanded: boolean }): void {
  update(expanded, (keys) => (open ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((k) => k !== key)))
  if (read(autoOpen)) {
    update(collapsedAuto, (keys) => (open ? keys.filter((k) => k !== key) : keys.includes(key) ? keys : [...keys, key]))
  }
}

export function setup(ctx: PanelContext): void {
  focusedId = undefined
  // Orca sends the current context to a new subscriber first.
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => {
      const id = context?.workspaceId ?? null
      if (id === focusedId && read(workspace).state === 'ready') return
      focusedId = id
      void resolveFocused()
    })
  )
  // Scripts changed on disk (an agent, Unity): Git state always, the tree when files came or went.
  ctx.subscriptions.push(
    plugin.on('project.changed', ({ workspaceId, structure }) => {
      if (workspaceId !== currentWorkspaceId()) return
      void loadGit(workspaceId)
      gitChanged()
      if (structure) void loadTree(workspaceId)
    })
  )
  ctx.subscriptions.push(plugin.on('checkpoints.changed', ({ workspaceId }) => {
    if (workspaceId === currentWorkspaceId()) gitChanged()
  }))
  // New extensions or excluded folders change both the tree and which changes count.
  ctx.subscriptions.push(
    settings.onDidChange(() => {
      const id = currentWorkspaceId()
      if (id) loadProject(id)
    })
  )
  ctx.signal.addEventListener(
    'abort',
    () => {
      resolveRuns.abort()
      treeRuns.abort()
      gitRuns.abort()
      textRuns.abort()
      openRuns.abort()
      if (textTimer) clearTimeout(textTimer)
    },
    { once: true }
  )
  setupGit({
    workspace: currentWorkspaceId,
    open: (path) => void openFile(path),
    changed: () => {
      const id = currentWorkspaceId()
      if (id) void loadGit(id)
    },
    signal: ctx.signal
  })
  setupUnity({ workspace: currentWorkspaceId, open: (path, line) => void openMatch({ path, line, column: 1 }), signal: ctx.signal })
  // Don't rely on the first event alone: if it never comes, the panel still loads.
  if (focusedId === undefined) void resolveFocused()
  void loadTools(false)
}

/** Why the filter is off, for its tooltip and the message in its place. */
function gitUnavailable(g: GitState): { tone: 'neutral' | 'warning' | 'danger'; title: string; text: string } | null {
  if (g.state !== 'ready') return null
  const a = g.answer
  if (a.status === 'no-git') return { tone: 'warning', title: 'Git not found', text: 'Install Git and press ↻ to use the changes filter. The tree works without it.' }
  if (a.status === 'not-repo') return { tone: 'neutral', title: 'Not a Git repository', text: 'The changes filter works in Git repositories only.' }
  if (a.status === 'error') return { tone: 'danger', title: 'Git error', text: a.message }
  return null
}

function RevealButton() {
  const supported = read(activeSupported)
  const last = read(lastOpened)
  const label = supported ? 'Reveal the open file in the tree' : 'Reveal the file last opened from this panel'
  const ready = currentWorkspaceId() !== null && (supported || last !== '')
  const tooltip = ready
    ? supported
      ? label
      : `${label}: ${last.slice(last.lastIndexOf('/') + 1)}`
    : 'Open a file from this panel first. Orca does not tell plugins the active tab yet.'
  return <IconButton icon="file" label={label} tooltip={tooltip} variant="ghost" size="sm" disabled={!ready} onPress={() => void revealOpened()} />
}

function ReturnBar() {
  if (!read(revealSnapshot)) return null
  return (
    <Button size="sm" variant="outline" icon="collapse" onPress={returnToResults}>
      Back to results
    </Button>
  )
}

function showView(next: 'errors' | 'console' | 'git'): void {
  set(view, read(view) === next ? 'scripts' : next)
  gitShown(read(view) === 'git')
  if (next !== 'git') void pollUnity(true)
}

type TabValue = 'all' | 'changed' | 'git' | 'errors' | 'console'

function currentTab(): TabValue {
  const v = read(view)
  return v === 'scripts' ? (read(changedOnly) ? 'changed' : 'all') : v
}

function chooseTab(next: string): void {
  if (next === 'all' || next === 'changed') setChangedOnly(next === 'changed')
  else if (next !== currentTab()) showView(next as 'git' | 'errors' | 'console')
}

/** All / Changed / Git / Errors / Console as tabs; the chosen one holds the body. */
function ViewTabs({ children }: { children?: unknown }) {
  const g = read(git)
  const current = currentTab()
  const errors = errorCount()
  const connected = !!read(unityEditor)?.connected
  const count = g.state === 'ready' && g.answer.status === 'ok' ? g.answer.count : null
  const off = gitUnavailable(g)
  const changes = gitCount()
  const body = (value: TabValue) => (current === value ? (children as never) : null)
  return (
    <Tabs label="View" value={current} onChange={chooseTab}>
      <Tab value="all" label="All" icon="layers">
        {body('all')}
      </Tab>
      <Tab value="changed" label={count === null ? 'Changed' : `Changed · ${count}`} icon="edit" disabled={off !== null && current !== 'changed'}>
        {body('changed')}
      </Tab>
      <Tab value="git" label={changes ? `Git · ${changes}` : 'Git'} icon="branch" disabled={off !== null && off.title === 'Git not found'}>
        {body('git')}
      </Tab>
      {errors || current === 'errors' ? (
        <Tab value="errors" label={`Errors · ${errors}`} icon="error">
          {body('errors')}
        </Tab>
      ) : null}
      {connected || current === 'console' ? (
        <Tab value="console" label="Console" icon="terminal">
          {body('console')}
        </Tab>
      ) : null}
    </Tabs>
  )
}

function SearchBox() {
  const mode = read(searchMode)
  const query = mode === 'name' ? read(nameQuery) : read(textQuery)
  const setQuery = mode === 'name' ? setNameQuery : setTextQuery
  return (
    <Box direction="row" gap="xs" align="center">
      <Box grow shrink minWidth={0}>
        <Input
          label={mode === 'name' ? 'Search by file name' : 'Search text in code'}
          labelHidden
          type="search"
          placeholder={mode === 'name' ? 'File name or UI/Menu' : 'Text in code'}
          value={query}
          maxLength={200}
          onChange={setQuery}
          onSubmit={mode === 'text' ? () => void runTextSearch() : undefined}
        />
      </Box>
      <Box direction="row" align="center" shrink={false}>
        {query ? <IconButton icon="close" label="Clear search" variant="ghost" size="sm" onPress={() => setQuery('')} /> : null}
        {mode === 'text' ? (
          <Button size="sm" variant={read(caseSensitive) ? 'solid' : 'ghost'} tooltip="Match case" onPress={() => toggleOption(caseSensitive)}>
            Aa
          </Button>
        ) : null}
        {mode === 'text' ? (
          <Button size="sm" variant={read(wholeWord) ? 'solid' : 'ghost'} tooltip="Whole word" onPress={() => toggleOption(wholeWord)}>
            W
          </Button>
        ) : null}
        <IconButton icon="file-text" label="Search file names" variant={mode === 'name' ? 'solid' : 'ghost'} size="sm" onPress={() => setSearchMode('name')} />
        <IconButton icon="code" label="Search text in files" variant={mode === 'text' ? 'solid' : 'ghost'} size="sm" onPress={() => setSearchMode('text')} />
      </Box>
    </Box>
  )
}

export async function replaceAll(): Promise<void> {
  const workspaceId = currentWorkspaceId()
  if (!workspaceId || read(replaceBusy)) return
  set(replaceBusy, true)
  set(replaceAsk, false)
  try {
    const r = await plugin.request('search.replace', {
      workspaceId,
      query: read(textQuery),
      caseSensitive: read(caseSensitive),
      wholeWord: read(wholeWord),
      changedOnly: read(changedOnly),
      replacement: read(replaceText)
    })
    set(replaceNotice, {
      tone: r.failed.length ? 'danger' : 'success',
      text: `Replaced ${r.matches} ${plural(r.matches, 'match', 'matches')} in ${r.files} ${plural(r.files, 'file')}${r.failed.length ? `; could not write ${r.failed.join(', ')}` : ''}. Open tabs reload from disk; Ctrl+Z in a tab does not undo this, Git does.`
    })
  } catch (error) {
    set(replaceNotice, { tone: 'danger', text: errorText(error) })
  } finally {
    set(replaceBusy, false)
    void runTextSearch()
  }
}

function ReplaceBox() {
  const r = read(textResult)
  if (read(searchMode) !== 'text' || !read(textQuery)) return null
  const answer = r.state === 'ready' && r.answer.status === 'ok' ? r.answer : null
  const count = answer?.matchCount ?? 0
  const notice = read(replaceNotice)
  return (
    <Stack gap="xs">
      <Box direction="row" gap="xs" align="center">
        <Box grow shrink minWidth={0}>
          <Input
            label="Replace with"
            labelHidden
            placeholder="Replace with"
            value={read(replaceText)}
            maxLength={500}
            onChange={(v) => {
              set(replaceText, v)
              set(replaceAsk, false)
            }}
          />
        </Box>
        <Box shrink={false}>
          <Button size="sm" variant="outline" disabled={!count || read(replaceBusy)} onPress={() => set(replaceAsk, true)}>
            Replace all
          </Button>
        </Box>
      </Box>
      {read(replaceAsk) && answer ? (
        <Callout tone="warning" title={`Replace ${count} ${plural(count, 'match', 'matches')} in ${answer.fileCount} ${plural(answer.fileCount, 'file')}?`}>
          <Stack gap="xs">
            <Text size="xs">{`"${read(textQuery)}" → "${read(replaceText)}". The files on disk change at once; Git can undo it.`}</Text>
            <Row gap="xs">
              <Button size="sm" variant="solid" onPress={() => void replaceAll()}>
                Replace
              </Button>
              <Button size="sm" variant="ghost" onPress={() => set(replaceAsk, false)}>
                Cancel
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {notice ? (
        <Callout tone={notice.tone} title={notice.tone === 'success' ? 'Replaced' : 'Replace failed'}>
          {notice.text}
        </Callout>
      ) : null}
    </Stack>
  )
}

function TextResults() {
  const r = read(textResult)
  const changedMode = read(showChanged)
  if (r.state === 'idle' || r.state === 'loading') return <Spinner label="Searching" />
  if (r.state === 'error') {
    return (
      <Callout tone="danger" title="Search failed">
        {r.message}
      </Callout>
    )
  }
  const a = r.answer
  if (a.status === 'unavailable') {
    return (
      <Callout tone="warning" title="Search unavailable">
        {a.reason}
      </Callout>
    )
  }
  if (a.matchCount === 0) {
    return (
      <EmptyState
        icon="search"
        title="Nothing found"
        description={`No "${a.query}" in ${changedMode ? 'changed scripts' : 'scripts'} (${a.searched} files searched).`}
      />
    )
  }
  const notice = read(openNotice)
  const more = a.matchCount - a.matches.length
  return (
    <Stack gap="sm">
      {notice ? (
        <Callout tone="warning" title={notice.title}>
          {notice.text}
        </Callout>
      ) : null}
      <Tree
        label="Matches"
        items={read(items)}
        expanded={[...read(openKeys)]}
        selected={read(selectedInView) || undefined}
        maxHeight="none"
        onToggle={onToggle}
        onSelect={onSelect}
        onAction={onAction}
      />
      {more > 0 ? (
        <Button size="sm" variant="outline" onPress={showMore}>
          {`${Math.min(more, TEXT_PAGE)} more of ${more}`}
        </Button>
      ) : null}
      <Text muted size="xs">
        {textSummary(a.matchCount, a.fileCount, a.searched)}
      </Text>
    </Stack>
  )
}

/** "2 matches in 2 of 3 files". */
export function textSummary(matches: number, files: number, searched: number): string {
  return `${matches} ${plural(matches, 'match', 'matches')} in ${files} of ${searched} ${plural(searched, 'file')}`
}

function ChangedEmpty() {
  const g = read(git)
  if (g.state !== 'ready') return <Spinner label="Asking Git" />
  const off = gitUnavailable(g)
  if (off) {
    return (
      <Callout tone={off.tone} title={off.title}>
        {off.text}
      </Callout>
    )
  }
  const total = g.answer.status === 'ok' ? g.answer.total : 0
  return (
    <EmptyState
      icon="check"
      title="No changed scripts"
      description={total > 0 ? `${total} other ${plural(total, 'file')} changed.` : 'Everything is committed.'}
    />
  )
}

function TreeView() {
  if (read(textActive)) {
    // "Changed" without git can't narrow the search: say so instead of searching everything.
    if (read(changedOnly) && !read(gitUsable)) return <ChangedEmpty />
    return <TextResults />
  }
  const t = read(tree)
  const changedMode = read(changedOnly)
  if (t.state === 'empty') return null
  if (t.state === 'loading' && !changedMode) return <Spinner label="Reading the project" />
  if (t.state === 'error' && !changedMode) {
    return (
      <Callout tone="danger" title="Could not read the project">
        {t.message}
      </Callout>
    )
  }
  if (changedMode && (!read(gitUsable) || read(changes).length === 0)) return <ChangedEmpty />
  if (!changedMode && t.state === 'ready' && t.count === 0) {
    return (
      <EmptyState
        icon="code"
        title="No scripts found"
        description={`Looking for ${t.extensions.join(', ')} files. Extensions and excluded folders are in the plugin settings.`}
      />
    )
  }
  const query = read(searchMode) === 'name' ? read(nameQuery).trim() : ''
  const shown = read(visibleFiles).length
  if (query && shown === 0) {
    return (
      <EmptyState
        icon="search"
        title="Nothing found"
        description={`No ${changedMode ? 'changed scripts' : 'scripts'} with "${query}" in the ${query.includes('/') || query.includes('\\') ? 'path' : 'name'}.`}
      />
    )
  }
  const notice = read(openNotice)
  const count = changedMode ? read(changes).length : t.state === 'ready' ? t.count : 0
  const noun = `${changedMode ? 'changed ' : ''}${plural(count, 'script')}`
  const footer = query
    ? `Found ${shown} of ${count} ${noun}${read(autoOpen) ? '' : ' · narrow the query to expand folders'}`
    : changedMode
      ? changeSummary(read(changes))
      : `${count} ${noun}`
  // `Tree` has no colors, so changed files get a list of their own; a huge one would not fit in a panel.
  const rows = changedMode ? flatten(read(items)) : []
  return (
    <Stack gap="sm">
      {notice ? (
        <Callout tone="warning" title={notice.title}>
          {notice.text}
        </Callout>
      ) : null}
      {!changedMode && t.state === 'ready' && t.truncated ? (
        <Callout tone="warning" title="Not all files are shown">
          {`The project is too large: showing the first ${t.count}. Exclude folders in the settings.`}
        </Callout>
      ) : null}
      {changedMode && rows.length <= MAX_COLORED_ROWS ? (
        <ChangedList
          rows={rows}
          changeOf={(key) => read(changeByPath).get(filePathOf(key) ?? '')}
          icons={KIND_ICONS}
          renamedFrom={renamedFrom}
          selected={read(selectedInView)}
          onToggle={onToggle}
          onSelect={onSelect}
        />
      ) : (
        <Tree
          label={changedMode ? 'Changed scripts' : 'Project scripts'}
          items={read(items)}
          expanded={[...read(openKeys)]}
          selected={read(selectedInView) || undefined}
          maxHeight="none"
          onToggle={onToggle}
          onSelect={onSelect}
          onAction={onAction}
        />
      )}
      <Text muted size="xs">
        {footer}
      </Text>
    </Stack>
  )
}

function Body() {
  const loaded = read(workspace)
  if (loaded.state === 'loading') return <Spinner label="Finding the project" />
  if (loaded.state === 'error') {
    return (
      <Callout tone="danger" title="The worker did not answer">
        {loaded.message}
      </Callout>
    )
  }
  const answer = loaded.answer
  if (answer.status === 'none') {
    return <EmptyState icon="folder" title="No open project" description="Open a project in Orca." />
  }
  if (answer.status === 'unsupported') {
    return (
      <Callout tone="warning" title="Project unavailable">
        {answer.reason}
      </Callout>
    )
  }
  return (
    <Stack gap="sm">
      <UnityBar />
      <ViewTabs>
        {read(view) === 'errors' ? (
          <ErrorsView />
        ) : read(view) === 'console' ? (
          <ConsoleView />
        ) : read(view) === 'git' ? (
          <GitView />
        ) : (
          <Stack gap="sm">
            <SearchBox />
            <ReplaceBox />
            <ReturnBar />
            <TreeView />
          </Stack>
        )}
      </ViewTabs>
    </Stack>
  )
}

/** The project and its branch, next to the title. */
function ProjectName() {
  const loaded = read(workspace)
  if (loaded.state !== 'ready' || loaded.answer.status !== 'ok') return null
  const ws = loaded.answer.workspace
  return (
    <Text muted size="xs" truncate>
      {ws.branch ? `${ws.name} · ${ws.branch}` : ws.name}
    </Text>
  )
}

/** Where a new script most likely goes: beside the file last opened, else the usual folder. */
function newScriptFolder(): string {
  const t = read(tree)
  const files = t.state === 'ready' ? t.files.split('\n') : []
  const last = read(lastOpened)
  if (last && /\.cs$/i.test(last)) return last.slice(0, Math.max(0, last.lastIndexOf('/')))
  return ['Assets/Scripts', 'Assets'].find((f) => files.some((p) => p.startsWith(`${f}/`))) ?? ''
}

export default function Panel() {
  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Text weight="semibold">Scripts</Text>
          <ProjectName />
          {read(reloading) || read(textBusy) ? <Spinner label="Refreshing" labelHidden /> : null}
        </Row>
        <Row gap="none">
          <IconButton
            icon="add"
            label="New script"
            tooltip="New C# script"
            variant="ghost"
            size="sm"
            disabled={currentWorkspaceId() === null}
            onPress={() => toggleNewScript(newScriptFolder())}
          />
          <RevealButton />
          <IconButton icon="refresh" label="Refresh" tooltip="Refresh" variant="ghost" size="sm" onPress={refresh} />
        </Row>
      </Row>
      <NewScript workspace={currentWorkspaceId} open={(path) => void openFile(path)} />
      <Body />
    </Stack>
  )
}
