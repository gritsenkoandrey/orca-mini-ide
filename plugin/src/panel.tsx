// Mini IDE «Скрипты» panel. State lives in atoms; the worker does all file and process work.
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
  Text,
  Tree,
  update,
  type IconName,
  type PanelContext
} from 'orca'
import { filterByName } from './lib/filter'
import { decodeChanges, KIND_TITLES, type Change, type ChangeKind } from './lib/changes'
import { ancestorKeys, buildIndex, fileKey, filePathOf, toItems, type Decorate, type FileChildren } from './lib/tree'
import type { GitAnswer, TextSearchAnswer, ToolsInfo, WorkspaceAnswer } from './protocol'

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
/** How many matches to ask for; «Ещё» raises it. */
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
/** True while a text search runs over results already shown. */
const textBusy = atom(false)

/** The last file opened from this panel, per workspace: what «показать в дереве» finds. */
const lastOpened = atom<string>('open.last', '', { persist: 'workspace' })
/** Whether this Orca tells plugins its active editor tab (a future editor.getActiveFile). */
const activeSupported = atom(false)
/** The view before «показать в дереве» cleared a filter, for «Вернуться к результатам». */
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

/** Whether folders of the shown files open on their own: in «Изменённые» and while searching. */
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

/** The letter, its meaning, and for a rename where it came from. */
export function describeChange(change: Change): string {
  const base = `${change.kind} · ${KIND_TITLES[change.kind]}`
  if (change.kind !== 'R' || !change.oldPath) return base
  const from = folderOf(change.oldPath) === folderOf(change.path) ? baseName(change.oldPath) : change.oldPath
  return `${base} ← ${from}`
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

const items = derived(() => toItems(read(index), read(openKeys), decorate, read(textActive) ? matchRows : undefined))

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

export function plural(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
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
    set(openNotice, { title: 'Файл не открылся', text: errorText(error) })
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
      title: 'Файла нет в дереве',
      text: `${path}: удалён, переименован или исключён настройками.`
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
  else set(openNotice, { title: 'Нечего показывать', text: 'Сначала откройте файл из этой панели.' })
}

/** Puts back the filter, search mode and query that «показать в дереве» cleared. */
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
      set(openNotice, { title: `Файл открыт, но не на строке ${match.line}`, text: answer.reason ?? '' })
    } else if (!answer.opened) {
      set(openNotice, { title: 'Файл не открылся', text: answer.reason ?? '' })
    }
  } catch (error) {
    if (!run.current()) return
    set(openNotice, { title: 'Файл не открылся', text: errorText(error) })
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
  // Don't rely on the first event alone: if it never comes, the panel still loads.
  if (focusedId === undefined) void resolveFocused()
  void loadTools(false)
}

/** Why the filter is off, for its tooltip and the message in its place. */
function gitUnavailable(g: GitState): { tone: 'neutral' | 'warning' | 'danger'; title: string; text: string } | null {
  if (g.state !== 'ready') return null
  const a = g.answer
  if (a.status === 'no-git') return { tone: 'warning', title: 'Git не найден', text: 'Установите Git и нажмите ↻: фильтр изменений заработает. Дерево работает и без него.' }
  if (a.status === 'not-repo') return { tone: 'neutral', title: 'Проект не под Git', text: 'Фильтр изменений работает только в Git-репозитории.' }
  if (a.status === 'error') return { tone: 'danger', title: 'Ошибка Git', text: a.message }
  return null
}

function RevealButton() {
  const supported = read(activeSupported)
  const last = read(lastOpened)
  const label = supported ? 'Показать открытый файл в дереве' : 'Показать в дереве последний открытый из панели'
  const ready = currentWorkspaceId() !== null && (supported || last !== '')
  const tooltip = ready
    ? supported
      ? label
      : `${label}: ${last.slice(last.lastIndexOf('/') + 1)}`
    : 'Сначала откройте файл из этой панели. Активную вкладку Orca плагинам пока не сообщает.'
  return <IconButton icon="file" label={label} tooltip={tooltip} variant="ghost" size="sm" disabled={!ready} onPress={() => void revealOpened()} />
}

function ReturnBar() {
  if (!read(revealSnapshot)) return null
  return (
    <Button size="sm" variant="outline" icon="collapse" onPress={returnToResults}>
      Вернуться к результатам
    </Button>
  )
}

function FilterBar() {
  const g = read(git)
  const active = read(changedOnly)
  const count = g.state === 'ready' && g.answer.status === 'ok' ? g.answer.count : null
  const off = gitUnavailable(g)
  return (
    <Row gap="xs">
      <Button size="sm" variant={active ? 'ghost' : 'solid'} onPress={() => setChangedOnly(false)}>
        Все
      </Button>
      <Button
        size="sm"
        variant={active ? 'solid' : 'ghost'}
        disabled={off !== null && !active}
        tooltip={off ? `${off.title}. ${off.text}` : 'Незакоммиченные изменения скриптов: на диске и в индексе'}
        onPress={() => setChangedOnly(true)}
      >
        {count === null ? 'Изменённые' : `Изменённые · ${count}`}
      </Button>
    </Row>
  )
}

function SearchBox() {
  const mode = read(searchMode)
  const query = mode === 'name' ? read(nameQuery) : read(textQuery)
  const setQuery = mode === 'name' ? setNameQuery : setTextQuery
  return (
    <Stack gap="xs">
      <Row gap="xs" justify="between" align="center">
        <Row gap="xs">
          <Button size="sm" variant={mode === 'name' ? 'solid' : 'ghost'} onPress={() => setSearchMode('name')}>
            Имя файла
          </Button>
          <Button size="sm" variant={mode === 'text' ? 'solid' : 'ghost'} onPress={() => setSearchMode('text')}>
            Текст в коде
          </Button>
        </Row>
        {mode === 'text' ? (
          <Row gap="none">
            <Button
              size="sm"
              variant={read(caseSensitive) ? 'solid' : 'ghost'}
              tooltip="Учитывать регистр"
              onPress={() => toggleOption(caseSensitive)}
            >
              Aa
            </Button>
            <Button
              size="sm"
              variant={read(wholeWord) ? 'solid' : 'ghost'}
              tooltip="Слово целиком"
              onPress={() => toggleOption(wholeWord)}
            >
              W
            </Button>
          </Row>
        ) : null}
      </Row>
      <Row gap="xs" align="center">
        <Box grow>
          <Input
            label={mode === 'name' ? 'Поиск по имени файла' : 'Поиск текста в коде'}
            labelHidden
            type="search"
            placeholder={mode === 'name' ? 'Имя файла или UI/Menu' : 'Текст, например player.Stop()'}
            value={query}
            maxLength={200}
            onChange={setQuery}
            onSubmit={mode === 'text' ? () => void runTextSearch() : undefined}
          />
        </Box>
        {query ? <IconButton icon="close" label="Очистить поиск" variant="ghost" size="sm" onPress={() => setQuery('')} /> : null}
      </Row>
    </Stack>
  )
}

function TextResults() {
  const r = read(textResult)
  const changedMode = read(showChanged)
  if (r.state === 'idle' || r.state === 'loading') return <Spinner label="Ищу" />
  if (r.state === 'error') {
    return (
      <Callout tone="danger" title="Поиск не удался">
        {r.message}
      </Callout>
    )
  }
  const a = r.answer
  if (a.status === 'unavailable') {
    return (
      <Callout tone="warning" title="Поиск недоступен">
        {a.reason}
      </Callout>
    )
  }
  if (a.matchCount === 0) {
    return (
      <EmptyState
        icon="search"
        title="Ничего не найдено"
        description={`Нет «${a.query}» в ${changedMode ? 'изменённых скриптах' : 'скриптах'} (проверено файлов: ${a.searched}).`}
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
        label="Найденный текст"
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
          {`Ещё ${Math.min(more, TEXT_PAGE)} из ${more}`}
        </Button>
      ) : null}
      <Text muted size="xs">
        {textSummary(a.matchCount, a.fileCount, a.searched)}
      </Text>
    </Stack>
  )
}

/** «2 совпадения в 2 из 3 файлов». */
export function textSummary(matches: number, files: number, searched: number): string {
  return `${matches} ${plural(matches, ['совпадение', 'совпадения', 'совпадений'])} в ${files} из ${searched} ${plural(searched, ['файла', 'файлов', 'файлов'])}`
}

function ChangedEmpty() {
  const g = read(git)
  if (g.state !== 'ready') return <Spinner label="Спрашиваю Git" />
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
      title="Нет изменённых скриптов"
      description={total > 0 ? `Изменены другие файлы: ${total}.` : 'Всё закоммичено.'}
    />
  )
}

function TreeView() {
  if (read(textActive)) {
    // «Изменённые» without git can't narrow the search: say so instead of searching everything.
    if (read(changedOnly) && !read(gitUsable)) return <ChangedEmpty />
    return <TextResults />
  }
  const t = read(tree)
  const changedMode = read(changedOnly)
  if (t.state === 'empty') return null
  if (t.state === 'loading' && !changedMode) return <Spinner label="Читаю проект" />
  if (t.state === 'error' && !changedMode) {
    return (
      <Callout tone="danger" title="Не удалось прочитать проект">
        {t.message}
      </Callout>
    )
  }
  if (changedMode && (!read(gitUsable) || read(changes).length === 0)) return <ChangedEmpty />
  if (!changedMode && t.state === 'ready' && t.count === 0) {
    return (
      <EmptyState
        icon="code"
        title="Скриптов не найдено"
        description={`Ищу файлы ${t.extensions.join(', ')}. Расширения и исключённые папки — в настройках плагина.`}
      />
    )
  }
  const query = read(searchMode) === 'name' ? read(nameQuery).trim() : ''
  const shown = read(visibleFiles).length
  if (query && shown === 0) {
    return (
      <EmptyState
        icon="search"
        title="Ничего не найдено"
        description={`Нет ${changedMode ? 'изменённых скриптов' : 'скриптов'} с «${query}» в ${query.includes('/') || query.includes('\\') ? 'пути' : 'имени'}.`}
      />
    )
  }
  const notice = read(openNotice)
  const count = changedMode ? read(changes).length : t.state === 'ready' ? t.count : 0
  const noun = changedMode
    ? plural(count, ['изменённого скрипта', 'изменённых скриптов', 'изменённых скриптов'])
    : plural(count, ['скрипта', 'скриптов', 'скриптов'])
  const footer = query
    ? `Найдено ${shown} из ${count} ${noun}${read(autoOpen) ? '' : ' · уточните запрос, чтобы раскрыть папки'}`
    : changedMode
      ? `${count} ${plural(count, ['изменённый скрипт', 'изменённых скрипта', 'изменённых скриптов'])}`
      : `${count} ${plural(count, ['скрипт', 'скрипта', 'скриптов'])}`
  return (
    <Stack gap="sm">
      {notice ? (
        <Callout tone="warning" title={notice.title}>
          {notice.text}
        </Callout>
      ) : null}
      {!changedMode && t.state === 'ready' && t.truncated ? (
        <Callout tone="warning" title="Показаны не все файлы">
          {`Проект слишком большой: показаны первые ${t.count}. Исключите лишние папки в настройках.`}
        </Callout>
      ) : null}
      <Tree
        label={changedMode ? 'Изменённые скрипты' : 'Скрипты проекта'}
        items={read(items)}
        expanded={[...read(openKeys)]}
        selected={read(selectedInView) || undefined}
        maxHeight="none"
        onToggle={onToggle}
        onSelect={onSelect}
        onAction={onAction}
      />
      <Text muted size="xs">
        {footer}
      </Text>
    </Stack>
  )
}

function Body() {
  const loaded = read(workspace)
  if (loaded.state === 'loading') return <Spinner label="Определяю проект" />
  if (loaded.state === 'error') {
    return (
      <Callout tone="danger" title="Воркер не ответил">
        {loaded.message}
      </Callout>
    )
  }
  const answer = loaded.answer
  if (answer.status === 'none') {
    return <EmptyState icon="folder" title="Нет открытого проекта" description="Откройте проект в Orca." />
  }
  if (answer.status === 'unsupported') {
    return (
      <Callout tone="warning" title="Проект недоступен">
        {answer.reason}
      </Callout>
    )
  }
  const ws = answer.workspace
  return (
    <Stack gap="sm">
      <Text muted size="xs" truncate>
        {ws.branch ? `${ws.name} · ${ws.branch}` : ws.name}
      </Text>
      <FilterBar />
      <SearchBox />
      <ReturnBar />
      <TreeView />
    </Stack>
  )
}

export default function Panel() {
  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Text weight="semibold">Скрипты</Text>
          {read(reloading) || read(textBusy) ? <Spinner label="Обновляю" labelHidden /> : null}
        </Row>
        <Row gap="none">
          <RevealButton />
          <IconButton icon="refresh" label="Обновить" tooltip="Обновить" variant="ghost" size="sm" onPress={refresh} />
        </Row>
      </Row>
      <Body />
    </Stack>
  )
}
