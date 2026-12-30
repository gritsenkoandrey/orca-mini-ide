// The Git part of the Scripts panel: the branch with fetch / pull / push, the changes split into
// staged and not staged with a commit box, and the history with each commit's files. A selected
// file shows its diff under the list. Everything that writes runs on a button press only;
// discarding asks first.
import { atom, Badge, Button, Callout, CodeView, IconButton, plugin, read, Row, Select, set, Spinner, Stack, Text, Textarea, Tree, type TreeItem } from 'orca'
import { reviewChanged, reviewReset, reviewShown, ReviewView, setupReview } from './panel-review'
import type { Commit, GitFile, RepoStatus, SyncAction } from './lib/gitops'

type ViewAnswer = { repos: { key: string; label: string }[]; repo: string | null; status: RepoStatus | null; prefix: string | null; error: string | null }
type Diff = { title: string; file: GitFile; sha?: string; staged?: boolean; text: string; truncated: boolean; error: string | null }

type Tab = 'changes' | 'review' | 'history'

const PAGE = 50

const answer = atom<ViewAnswer | null>(null)
const repoKey = atom<string>('git.repo', '', { persist: 'workspace' })
const tab = atom<Tab>('git.tab', 'changes', { persist: 'workspace' })
const message = atom<string>('')
const busy = atom<string | null>(null)
const notice = atom<{ tone: 'danger' | 'success'; text: string } | null>(null)
const selected = atom<string | null>(null)
const confirmDiscard = atom<GitFile[] | null>(null)
const diff = atom<Diff | null>(null)
const commits = atom<Commit[]>([])
const moreCommits = atom<boolean>(false)
const historyError = atom<string | null>(null)
const commitFiles = atom<Record<string, GitFile[]>>({})
const expanded = atom<string[]>([])

let workspaceOf: () => string | null = () => null
let openPath: (path: string) => void = () => undefined
let onChanged: () => void = () => undefined
let shownFor: string | null = null
let active = false

export function setupGit(options: { workspace(): string | null; open(path: string): void; changed(): void; signal: AbortSignal }): void {
  workspaceOf = options.workspace
  openPath = options.open
  onChanged = options.changed
  setupReview({ ids, open: openInProject, signal: options.signal })
  const timer = setInterval(() => {
    if (active) void refreshGit()
  }, 4000)
  options.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}

/** The Git view became visible (or hidden): load it now and keep it fresh while it shows. */
export function gitShown(shown: boolean): void {
  active = shown
  reviewShown(shown && read(tab) === 'review')
  if (shown) {
    void refreshGit()
    if (read(tab) === 'history') void loadHistory(true)
  }
}

/** Something changed on disk or in .git: reload (the Git button shows the count). */
export function gitChanged(): void {
  void refreshGit()
  reviewChanged()
}

function ids(): { workspaceId: string; repo: string } | null {
  const workspaceId = workspaceOf()
  return workspaceId ? { workspaceId, repo: read(answer)?.repo ?? read(repoKey) } : null
}

export async function refreshGit(): Promise<void> {
  const workspaceId = workspaceOf()
  if (!workspaceId) return
  if (workspaceId !== shownFor) {
    shownFor = workspaceId
    reviewReset()
    set(answer, null)
    set(diff, null)
    set(selected, null)
    set(commits, [])
    set(commitFiles, {})
    set(expanded, [])
    set(confirmDiscard, null)
    set(notice, null)
  }
  try {
    const a = await plugin.request('git.view', { workspaceId, repo: read(repoKey) }, { timeoutMs: 30_000 })
    if (workspaceOf() === workspaceId) {
      const first = !read(answer)
      set(answer, a)
      if (first) reviewChanged()
    }
  } catch (error) {
    if (workspaceOf() === workspaceId) set(answer, { repos: [], repo: null, status: null, prefix: null, error: (error as Error).message })
  }
}

async function loadHistory(reset: boolean): Promise<void> {
  const at = ids()
  if (!at) return
  const skip = reset ? 0 : read(commits).length
  try {
    const r = await plugin.request('git.log', { ...at, skip, limit: PAGE }, { timeoutMs: 30_000 })
    set(historyError, r.error)
    const list = reset ? r.commits : [...read(commits), ...r.commits]
    set(commits, list)
    set(moreCommits, r.commits.length === PAGE)
  } catch (error) {
    set(historyError, (error as Error).message)
  }
}

/** Runs a writing request with the busy mark and a notice; refreshes everything after. */
async function act(label: string, work: () => Promise<{ ok: boolean; reason?: string }>, success?: string): Promise<boolean> {
  if (read(busy)) return false
  set(busy, label)
  set(notice, null)
  let ok = false
  try {
    const r = await work()
    ok = r.ok
    set(notice, r.ok ? (success ? { tone: 'success', text: success } : null) : { tone: 'danger', text: r.reason ?? 'Git failed' })
  } catch (error) {
    set(notice, { tone: 'danger', text: (error as Error).message })
  } finally {
    set(busy, null)
    await refreshGit()
    if (read(tab) === 'history') await loadHistory(true)
    onChanged()
  }
  return ok
}

function stageFiles(paths: string[], staged: boolean): void {
  const at = ids()
  if (!at || !paths.length) return
  void act(staged ? 'stage' : 'unstage', () => plugin.request('git.stage', { ...at, paths, staged }, { timeoutMs: 60_000 }))
}

function discardFiles(files: GitFile[]): void {
  const at = ids()
  set(confirmDiscard, null)
  if (!at || !files.length) return
  set(diff, null)
  void act('discard', () => plugin.request('git.discard', { ...at, files }, { timeoutMs: 60_000 }))
}

async function commitNow(all: boolean): Promise<void> {
  const at = ids()
  if (!at) return
  const text = read(message)
  let short: string | undefined
  const ok = await act(
    'commit',
    async () => {
      const r = await plugin.request('git.commit', { ...at, message: text, all }, { timeoutMs: 90_000 })
      if (r.ok) short = r.short
      return r
    },
    'Committed'
  )
  if (ok) {
    set(message, '')
    set(diff, null)
    set(selected, null)
    if (short) set(notice, { tone: 'success', text: `Committed ${short}` })
  }
}

function syncNow(action: SyncAction): void {
  const at = ids()
  if (!at) return
  const done = { fetch: 'Fetched', pull: 'Pulled', push: 'Pushed' }[action]
  void act(action, () => plugin.request('git.sync', { ...at, action }, { timeoutMs: 120_000 }), done)
}

async function showDiff(file: GitFile, options: { sha?: string; staged?: boolean; title: string }): Promise<void> {
  const at = ids()
  if (!at) return
  set(diff, { ...options, file, text: '', truncated: false, error: null })
  try {
    // JSON has no undefined: send only the fields that are set.
    const input = { ...at, file, ...(options.sha ? { sha: options.sha } : { staged: options.staged === true }) }
    const r = await plugin.request('git.diff', input, { timeoutMs: 30_000 })
    const shown = read(diff)
    if (shown && shown.file.path === file.path && shown.sha === options.sha && shown.staged === options.staged) set(diff, { ...shown, ...r })
  } catch (error) {
    set(diff, { ...options, file, text: '', truncated: false, error: (error as Error).message })
  }
}

function openInProject(path: string): void {
  const prefix = read(answer)?.prefix
  if (prefix === null || prefix === undefined) return
  openPath(prefix + path)
}

const KIND: Record<GitFile['kind'], string> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', U: 'untracked', '!': 'conflict' }

function baseName(path: string): string {
  return path.split('/').pop() ?? path
}

function folderOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i > 0 ? path.slice(0, i) : ''
}

function fileItem(key: string, f: GitFile): TreeItem {
  const where = folderOf(f.path)
  return {
    key,
    label: baseName(f.path),
    description: `${f.kind} · ${KIND[f.kind]}${f.from ? ` from ${baseName(f.from)}` : ''}${where ? ` · ${where}` : ''}`,
    icon: f.kind === '!' ? 'warning' : f.kind === 'D' ? 'remove' : f.kind === 'A' || f.kind === 'U' ? 'add' : 'edit'
  }
}

/** "3m", "5h", "2d", or a date. */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** How many changed files the Git button shows. */
export function gitCount(): number | null {
  const s = read(answer)?.status
  if (!s) return null
  return new Set([...s.staged, ...s.unstaged].map((f) => f.path)).size
}

function Notice() {
  const n = read(notice)
  if (!n) return null
  return (
    <Callout tone={n.tone} title={n.tone === 'success' ? 'Done' : 'Git'}>
      {n.text}
    </Callout>
  )
}

function BranchBar({ a }: { a: ViewAnswer }) {
  const s = a.status
  const doing = read(busy)
  const options = a.repos.map((r) => ({ value: r.key, label: r.label }))
  return (
    <Stack gap="xs">
      {a.repos.length > 1 ? (
        <Select
          label="Repository"
          labelHidden
          value={a.repo ?? undefined}
          options={options}
          onChange={(v) => {
            set(repoKey, v)
            set(diff, null)
            set(selected, null)
            set(commits, [])
            set(commitFiles, {})
            reviewReset()
            void refreshGit().then(() => {
              reviewChanged()
              return read(tab) === 'history' ? loadHistory(true) : undefined
            })
          }}
        />
      ) : null}
      {s ? (
        <Row justify="between" align="center">
          <Row gap="xs" align="center">
            <Badge tone={s.gone ? 'warning' : 'neutral'}>{s.branch ?? 'detached HEAD'}</Badge>
            <Text muted size="xs">
              {s.initial ? 'no commits yet' : s.upstream ? `↑${s.ahead} ↓${s.behind}${s.gone ? ' · remote branch gone' : ''}` : 'not on the remote'}
            </Text>
            {doing ? <Spinner label="Working" labelHidden /> : null}
          </Row>
          <Row gap="none">
            <IconButton icon="refresh" label="Fetch" tooltip="Fetch: check the remote for new commits" size="sm" variant="ghost" disabled={!!doing} onPress={() => syncNow('fetch')} />
            <IconButton icon="download" label="Pull" tooltip={s.behind ? `Pull ${s.behind} commit(s), fast-forward only` : 'Pull, fast-forward only'} size="sm" variant="ghost" disabled={!!doing || !s.upstream} onPress={() => syncNow('pull')} />
            <IconButton icon="upload" label="Push" tooltip={s.upstream ? (s.ahead ? `Push ${s.ahead} commit(s)` : 'Push') : 'Push and set the upstream'} size="sm" variant="ghost" disabled={!!doing || !s.branch || s.initial} onPress={() => syncNow('push')} />
          </Row>
        </Row>
      ) : null}
      <Row gap="xs">
        <Button size="sm" variant={read(tab) === 'changes' ? 'solid' : 'ghost'} icon="edit" onPress={() => switchTab('changes')}>
          {`Changes · ${gitCount() ?? 0}`}
        </Button>
        <Button size="sm" variant={read(tab) === 'review' ? 'solid' : 'ghost'} icon="check" tooltip="Go through all changes since the last commit or a checkpoint" onPress={() => switchTab('review')}>
          Review
        </Button>
        <Button size="sm" variant={read(tab) === 'history' ? 'solid' : 'ghost'} icon="calendar" onPress={() => switchTab('history')}>
          History
        </Button>
      </Row>
    </Stack>
  )
}

function switchTab(next: Tab): void {
  set(tab, next)
  reviewShown(next === 'review')
  set(diff, null)
  set(selected, null)
  if (next === 'history') void loadHistory(true)
}

function CommitBox({ s }: { s: RepoStatus }) {
  const staged = s.staged.length
  const all = new Set([...s.staged, ...s.unstaged].map((f) => f.path)).size
  const doing = read(busy)
  const hasText = read(message).trim().length > 0
  const conflicts = s.unstaged.some((f) => f.kind === '!')
  return (
    <Stack gap="xs">
      <Textarea
        label="Commit message"
        labelHidden
        placeholder={`Message (Ctrl+Enter to commit${staged ? '' : ' all'})`}
        rows={2}
        maxLength={5000}
        value={read(message)}
        onChange={(v) => set(message, v)}
        onSubmit={(v) => {
          set(message, v)
          if (v.trim() && (staged || all) && !doing) void commitNow(staged === 0)
        }}
      />
      <Row gap="xs" align="center">
        {staged ? (
          <Button size="sm" icon="check" disabled={!hasText || !!doing || conflicts} tooltip="Commit the staged files" onPress={() => void commitNow(false)}>
            {`Commit · ${staged}`}
          </Button>
        ) : (
          <Button size="sm" icon="check" disabled={!hasText || !all || !!doing || conflicts} tooltip="Stage every change and commit" onPress={() => void commitNow(true)}>
            {`Commit all · ${all}`}
          </Button>
        )}
        {conflicts ? (
          <Text tone="warning" size="xs">
            Resolve the conflicts first
          </Text>
        ) : null}
      </Row>
    </Stack>
  )
}

function ChangesView({ s }: { s: RepoStatus }) {
  const files = new Map<string, { file: GitFile; staged: boolean }>()
  const stagedItems = s.staged.map((f) => {
    files.set(`s:${f.path}`, { file: f, staged: true })
    return fileItem(`s:${f.path}`, f)
  })
  const unstagedItems = s.unstaged.map((f) => {
    files.set(`w:${f.path}`, { file: f, staged: false })
    return fileItem(`w:${f.path}`, f)
  })
  const items: TreeItem[] = []
  if (stagedItems.length) items.push({ key: 'g:staged', label: 'Staged', description: String(stagedItems.length), icon: 'check', children: stagedItems })
  if (unstagedItems.length) items.push({ key: 'g:work', label: 'Changes', description: String(unstagedItems.length), icon: 'edit', children: unstagedItems })
  const pick = ({ key }: { key: string }) => {
    const f = files.get(key)
    if (!f) return
    set(selected, key)
    set(confirmDiscard, null)
    void showDiff(f.file, { staged: f.staged, title: `${baseName(f.file.path)} · ${f.staged ? 'staged' : 'not staged'}` })
  }
  const chosen = read(selected) ? files.get(read(selected)!) : undefined
  const doing = !!read(busy)
  const ask = read(confirmDiscard)
  return (
    <Stack gap="sm">
      <CommitBox s={s} />
      {items.length ? (
        <>
          <Row gap="xs" wrap>
            {unstagedItems.length ? (
              <Button size="sm" variant="ghost" icon="add" disabled={doing} onPress={() => stageFiles(s.unstaged.map((f) => f.path), true)}>
                Stage all
              </Button>
            ) : null}
            {stagedItems.length ? (
              <Button size="sm" variant="ghost" icon="remove" disabled={doing} onPress={() => stageFiles(s.staged.map((f) => f.path), false)}>
                Unstage all
              </Button>
            ) : null}
            {unstagedItems.length ? (
              <Button size="sm" variant="ghost" tone="danger" icon="delete" disabled={doing} onPress={() => set(confirmDiscard, s.unstaged)}>
                Discard all
              </Button>
            ) : null}
          </Row>
          <Tree label="Git changes" items={items} selected={read(selected) ?? undefined} defaultExpanded={['g:staged', 'g:work']} maxHeight="md" onSelect={pick} onAction={pick} />
          {chosen ? (
            <Row gap="xs" wrap>
              <Button size="sm" variant="outline" icon={chosen.staged ? 'remove' : 'add'} disabled={doing} onPress={() => stageFiles([chosen.file.path], !chosen.staged)}>
                {chosen.staged ? 'Unstage' : 'Stage'}
              </Button>
              {!chosen.staged ? (
                <Button size="sm" variant="outline" tone="danger" icon="delete" disabled={doing} onPress={() => set(confirmDiscard, [chosen.file])}>
                  Discard
                </Button>
              ) : null}
              {chosen.file.kind !== 'D' ? (
                <Button size="sm" variant="ghost" icon="file" onPress={() => openInProject(chosen.file.path)}>
                  Open
                </Button>
              ) : null}
            </Row>
          ) : null}
          {ask ? <DiscardConfirm files={ask} /> : null}
        </>
      ) : (
        <Text muted size="sm">
          No changes. The working tree matches the last commit.
        </Text>
      )}
    </Stack>
  )
}

function DiscardConfirm({ files }: { files: GitFile[] }) {
  const removed = files.filter((f) => f.kind === 'U').length
  const what = files.length === 1 ? baseName(files[0].path) : `${files.length} files`
  return (
    <Callout tone="warning" title={`Discard changes in ${what}?`}>
      <Stack gap="xs">
        <Text size="sm">
          {`Unstaged edits go back to the last staged or committed version${removed ? `, and ${removed} new file(s) are deleted` : ''}. This cannot be undone.`}
        </Text>
        <Row gap="xs">
          <Button size="sm" tone="danger" icon="delete" onPress={() => discardFiles(files)}>
            Discard
          </Button>
          <Button size="sm" variant="ghost" onPress={() => set(confirmDiscard, null)}>
            Cancel
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

async function loadCommitFiles(sha: string): Promise<void> {
  const at = ids()
  if (!at || read(commitFiles)[sha]) return
  const r = await plugin.request('git.commitFiles', { ...at, sha }, { timeoutMs: 30_000 }).catch((e: Error) => ({ files: [] as GitFile[], error: e.message }))
  set(commitFiles, { ...read(commitFiles), [sha]: r.files })
  if (r.error) set(notice, { tone: 'danger', text: r.error })
}

function HistoryView() {
  const list = read(commits)
  const err = read(historyError)
  if (err) {
    return (
      <Callout tone="danger" title="Git">
        {err}
      </Callout>
    )
  }
  if (!list.length) return <Text muted size="sm">No commits yet.</Text>
  const loaded = read(commitFiles)
  const places = new Map<string, { sha: string; file: GitFile; short: string }>()
  const items: TreeItem[] = list.map((c) => {
    const files = loaded[c.sha]
    return {
      key: `c:${c.sha}`,
      label: c.subject || '(no message)',
      description: `${c.short} · ${c.author} · ${ago(c.at)}${c.refs.length ? ` · ${c.refs.join(', ')}` : ''}`,
      icon: 'branch',
      hasChildren: !files,
      children: files?.map((f) => {
        const key = `f:${c.sha}:${f.path}`
        places.set(key, { sha: c.sha, file: f, short: c.short })
        return fileItem(key, f)
      })
    }
  })
  const toggle = ({ key, expanded: open }: { key: string; expanded: boolean }) => {
    set(expanded, open ? [...read(expanded), key] : read(expanded).filter((k) => k !== key))
    if (open && key.startsWith('c:')) void loadCommitFiles(key.slice(2))
  }
  const pick = ({ key }: { key: string }) => {
    set(selected, key)
    const p = places.get(key)
    if (p) void showDiff(p.file, { sha: p.sha, title: `${baseName(p.file.path)} · ${p.short}` })
    else if (key.startsWith('c:') && !read(expanded).includes(key)) toggle({ key, expanded: true })
  }
  return (
    <Stack gap="xs">
      <Tree label="Commits" items={items} selected={read(selected) ?? undefined} expanded={read(expanded)} maxHeight="lg" onToggle={toggle} onSelect={pick} onAction={pick} />
      {read(moreCommits) ? (
        <Button size="sm" variant="ghost" icon="expand" onPress={() => void loadHistory(false)}>
          Older commits
        </Button>
      ) : null}
    </Stack>
  )
}

function DiffView() {
  const d = read(diff)
  if (!d) return null
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Text size="sm" weight="medium" truncate>
          {d.title}
        </Text>
        <Row gap="none">
          {d.file.kind !== 'D' && !d.sha ? <IconButton icon="file" label="Open file" size="sm" variant="ghost" onPress={() => openInProject(d.file.path)} /> : null}
          <IconButton icon="close" label="Close diff" size="sm" variant="ghost" onPress={() => set(diff, null)} />
        </Row>
      </Row>
      {d.error ? (
        <Text tone="danger" size="sm">
          {d.error}
        </Text>
      ) : d.text ? (
        <CodeView code={d.text} language="diff" label={`Diff of ${d.file.path}`} maxHeight="lg" />
      ) : (
        <Spinner label="Loading the diff" />
      )}
      {d.truncated ? (
        <Text muted size="xs">
          Long diff: the first lines only.
        </Text>
      ) : null}
    </Stack>
  )
}

export function GitView() {
  const a = read(answer)
  if (!a) return <Spinner label="Reading Git" />
  if (!a.repos.length) {
    return (
      <Callout tone="neutral" title="Not a Git repository">
        Neither this project nor a folder inside it has a Git repository.
      </Callout>
    )
  }
  return (
    <Stack gap="sm">
      <BranchBar a={a} />
      <Notice />
      {a.error ? (
        <Callout tone="danger" title="Git">
          {a.error}
        </Callout>
      ) : null}
      {a.status ? read(tab) === 'changes' ? <ChangesView s={a.status} /> : read(tab) === 'review' ? <ReviewView /> : <HistoryView /> : null}
      <DiffView />
    </Stack>
  )
}
