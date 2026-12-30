// The Review tab of the Git view: every file that differs from the last commit or from a
// checkpoint, one after another, to keep or put back; and the checkpoints themselves. Restoring
// asks first and keeps an automatic checkpoint, so it can be taken back as well.
import { atom, Box, Button, Callout, CodeView, IconButton, Input, plugin, read, Row, Select, set, Spinner, Stack, Text, Tree, type TreeItem } from 'orca'
import type { Checkpoint, ReviewFile } from './lib/checkpoints'

type Ids = { workspaceId: string; repo: string }
type Shown = { path: string; stamp: string; hunks: string[]; binary: boolean; error: string | null; loading: boolean }

const LAST_COMMIT = 'HEAD'
const MAX_FILES = 400
const MAX_HUNKS = 30
const HUNK_LINES = 300

const points = atom<Checkpoint[]>([])
const base = atom<string>('review.base', LAST_COMMIT, { persist: 'workspace' })
const files = atom<ReviewFile[] | null>(null)
const skipped = atom<number>(0)
const problem = atom<string | null>(null)
const notice = atom<string | null>(null)
const busy = atom<string | null>(null)
const label = atom<string>('')
const shown = atom<Shown | null>(null)
const confirm = atom<{ paths: string[]; title: string } | null>(null)
/** Files the person decided to keep: `repo|base|path` → the file's stamp then. */
const kept = atom<Record<string, string>>('review.kept', {}, { persist: 'workspace' })

let idsOf: () => Ids | null = () => null
let openPath: (path: string) => void = () => undefined
let visible = false
let run = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function setupReview(options: { ids(): Ids | null; open(path: string): void; signal: AbortSignal }): void {
  idsOf = options.ids
  openPath = options.open
  options.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
}

export function reviewShown(on: boolean): void {
  visible = on
  if (on) void loadReview()
}

/** The project or repository is another one: nothing shown is true any more. */
export function reviewReset(): void {
  run++
  set(problem, null)
  set(notice, null)
  set(confirm, null)
  set(points, [])
  set(files, null)
  set(shown, null)
}

/** Files or checkpoints changed; several changes in a row load once. */
export function reviewChanged(): void {
  if (!visible) return
  clearTimeout(timer)
  timer = setTimeout(() => void loadReview(), 600)
}

const baseId = () => (read(base) === LAST_COMMIT ? null : read(base))
const keepKey = (path: string) => `${idsOf()?.repo ?? ''}|${read(base)}|${path}`
const isKept = (f: ReviewFile) => read(kept)[keepKey(f.path)] === f.stamp

export async function loadReview(): Promise<void> {
  const at = idsOf()
  if (!at) return
  const mine = ++run
  try {
    const list = await plugin.request('check.list', at, { timeoutMs: 30_000 })
    if (mine !== run) return
    set(points, list.items)
    if (read(base) !== LAST_COMMIT && !list.error && !list.items.some((p) => p.id === read(base))) set(base, LAST_COMMIT)
    const r = await plugin.request('check.compare', { ...at, id: baseId() }, { timeoutMs: 120_000 })
    if (mine !== run) return
    set(problem, r.error ?? list.error)
    set(files, r.files)
    set(skipped, r.skipped)
    const now = new Map(r.files.map((f) => [keepKey(f.path), f.stamp]))
    const prefix = keepKey('')
    // Marks of this comparison that no longer hold are dropped; those of deleted checkpoints too.
    const bases = new Set([LAST_COMMIT, ...list.items.map((p) => p.id)])
    const marks = Object.entries(read(kept)).filter(([k, stamp]) => (k.startsWith(prefix) ? now.get(k) === stamp : !k.startsWith(`${at.repo}|`) || bases.has(k.split('|')[1])))
    if (marks.length !== Object.keys(read(kept)).length) set(kept, Object.fromEntries(marks))
    const open = read(shown)
    const file = open && r.files.find((f) => f.path === open.path)
    if (open && !file) set(shown, null)
    else if (file && open && file.stamp !== open.stamp) void showFile(file)
  } catch (error) {
    if (mine === run) set(problem, (error as Error).message)
  }
}

async function showFile(file: ReviewFile): Promise<void> {
  const at = idsOf()
  if (!at) return
  const before = read(shown)
  const next: Shown = { path: file.path, stamp: file.stamp, hunks: before?.path === file.path ? before.hunks : [], binary: false, error: null, loading: true }
  set(shown, next)
  const r = await plugin
    .request('check.file', { ...at, id: baseId(), path: file.path }, { timeoutMs: 60_000 })
    .catch((e: Error) => ({ hunks: [] as string[], binary: false, error: e.message }))
  if (read(shown) === next) set(shown, { ...next, ...r, loading: false })
}

function showNext(after: string): void {
  const list = read(files) ?? []
  const at = list.findIndex((f) => f.path === after)
  const next = [...list.slice(at + 1), ...list.slice(0, Math.max(0, at))].find((f) => !isKept(f))
  if (next) void showFile(next)
  else set(shown, null)
}

function keep(list: readonly ReviewFile[]): void {
  set(kept, { ...read(kept), ...Object.fromEntries(list.map((f) => [keepKey(f.path), f.stamp])) })
}

async function act(what: string, work: (at: Ids) => Promise<{ error: string | null; done?: string }>): Promise<void> {
  const at = idsOf()
  if (!at || read(busy)) return
  set(busy, what)
  set(notice, null)
  set(problem, null)
  let failed: string | null = null
  try {
    const r = await work(at)
    failed = r.error
    if (!r.error && r.done) set(notice, r.done)
  } catch (error) {
    failed = (error as Error).message
  } finally {
    set(busy, null)
  }
  await loadReview()
  if (failed) set(problem, failed)
}

function makeCheckpoint(): void {
  void act('Making a checkpoint', async (at) => {
    const r = await plugin.request('check.create', { ...at, label: read(label) }, { timeoutMs: 120_000 })
    if (r.error || !r.id) return { error: r.error ?? 'No checkpoint' }
    set(label, '')
    set(base, r.id)
    set(shown, null)
    return { error: null, done: `Checkpoint made: from here on you see what changes after it${r.skipped ? `. ${r.skipped} new file(s) over 20 MB are not in it` : ''}` }
  })
}

function restore(paths: string[]): void {
  set(confirm, null)
  void act('Restoring', async (at) => {
    const r = await plugin.request('check.restore', { ...at, id: baseId(), paths }, { timeoutMs: 120_000 })
    return { error: r.error, done: `Put back ${r.restored}, deleted ${r.deleted}. The files as they were are in the checkpoint "Before restoring files"` }
  })
}

function undoHunk(path: string, hunk: string): void {
  void act('Undoing the change', (at) => plugin.request('check.undoHunk', { ...at, id: baseId(), path, hunk }, { timeoutMs: 60_000 }))
}

function when(at: number): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  return d.toDateString() === new Date().toDateString() ? time : `${two(d.getDate())}.${two(d.getMonth() + 1)} ${time}`
}

function BaseBar() {
  const list = read(points)
  const chosen = read(base)
  const doing = !!read(busy)
  return (
    <Stack gap="xs">
      <Box direction="row" gap="xs" align="center">
        <Box grow shrink minWidth={0}>
          <Input label="Checkpoint name" labelHidden placeholder="Checkpoint name (optional)" maxLength={100} value={read(label)} onChange={(v) => set(label, v)} onSubmit={makeCheckpoint} />
        </Box>
        <Box shrink={false}>
          <Button size="sm" icon="add" disabled={doing} tooltip="Keep every file as it is now, to compare with or return to" onPress={makeCheckpoint}>
            Checkpoint
          </Button>
        </Box>
      </Box>
      <Box direction="row" gap="xs" align="center">
        <Box grow shrink minWidth={0}>
          <Select
            label="Compare with"
            labelHidden
            value={chosen}
            options={[
              { value: LAST_COMMIT, label: 'Since the last commit' },
              ...list.map((p) => ({ value: p.id, label: `Since ${when(p.at)} · ${p.label}${p.auto ? ' (auto)' : ''}` }))
            ]}
            onChange={(v) => {
              set(base, v)
              set(files, null)
              set(shown, null)
              set(confirm, null)
              void loadReview()
            }}
          />
        </Box>
        {chosen !== LAST_COMMIT ? (
          <Box shrink={false}>
            <IconButton
              icon="delete"
              label="Delete this checkpoint"
              tooltip="Delete this checkpoint; your files stay as they are"
              size="sm"
              variant="ghost"
              disabled={doing}
              onPress={() => void act('Deleting', (at) => plugin.request('check.delete', { ...at, id: chosen }))}
            />
          </Box>
        ) : null}
      </Box>
    </Stack>
  )
}

function RestoreConfirm() {
  const ask = read(confirm)
  if (!ask) return null
  const chosen = new Set(ask.paths)
  const made = (read(files) ?? []).filter((f) => f.kind === 'A' && chosen.has(f.path)).length
  return (
    <Callout tone="warning" title={ask.title}>
      <Stack gap="xs">
        <Text size="sm">
          {`${ask.paths.length} file(s) go back to ${baseId() === null ? 'the last commit' : 'the checkpoint'}${made ? `, ${made} of them were made since and will be deleted` : ''}. A checkpoint of the files as they are now is made first. Save open editors before this.`}
        </Text>
        <Row gap="xs">
          <Button size="sm" tone="danger" icon="refresh" onPress={() => restore(ask.paths)}>
            Restore
          </Button>
          <Button size="sm" variant="ghost" onPress={() => set(confirm, null)}>
            Cancel
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)

function item(f: ReviewFile): TreeItem {
  const folder = f.path.slice(0, Math.max(0, f.path.lastIndexOf('/')))
  const count = f.binary ? 'binary' : [f.added ? `+${f.added}` : '', f.removed ? `−${f.removed}` : ''].filter(Boolean).join(' ')
  return {
    key: f.path,
    label: name(f.path),
    description: [f.kind === 'A' ? 'new' : f.kind === 'D' ? 'deleted' : '', count, folder].filter(Boolean).join(' · '),
    icon: f.kind === 'A' ? 'add' : f.kind === 'D' ? 'remove' : 'edit'
  }
}

function FileDiff({ file }: { file: ReviewFile }) {
  const s = read(shown)
  if (!s) return null
  const doing = !!read(busy)
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Text size="sm" weight="medium" truncate>
          {name(file.path)}
        </Text>
        <Row gap="none">
          {file.kind !== 'D' ? <IconButton icon="file" label="Open file" size="sm" variant="ghost" onPress={() => openPath(file.path)} /> : null}
          <IconButton icon="close" label="Close diff" size="sm" variant="ghost" onPress={() => set(shown, null)} />
        </Row>
      </Row>
      <Row gap="xs" wrap>
        <Button
          size="sm"
          icon="check"
          onPress={() => {
            keep([file])
            showNext(file.path)
          }}
        >
          Keep, next
        </Button>
        <Button size="sm" variant="outline" tone="danger" icon="refresh" disabled={doing} onPress={() => set(confirm, { paths: [file.path], title: file.kind === 'A' ? `Delete ${name(file.path)}?` : `Restore ${name(file.path)}?` })}>
          {file.kind === 'A' ? 'Delete file' : 'Restore file'}
        </Button>
        <Button size="sm" variant="ghost" onPress={() => showNext(file.path)}>
          Skip
        </Button>
      </Row>
      {s.error ? (
        <Text tone="danger" size="sm">
          {s.error}
        </Text>
      ) : null}
      {s.binary ? <Text muted size="sm">Binary file: no text to compare.</Text> : null}
      {s.loading && !s.hunks.length ? <Spinner label="Loading the changes" /> : null}
      {s.hunks.slice(0, MAX_HUNKS).map((hunk, i) => {
        const lines = hunk.replace(/\n$/, '').split('\n')
        return (
          <Stack key={`${i}:${lines[0]}`} gap="xs">
            <CodeView code={lines.slice(0, HUNK_LINES).join('\n')} language="diff" label={`Change ${i + 1} of ${name(file.path)}`} maxHeight="md" />
            {lines.length > HUNK_LINES ? <Text muted size="xs">{`${lines.length - HUNK_LINES} more lines`}</Text> : null}
            {file.kind === 'M' ? (
              <Row>
                <Button size="xs" variant="ghost" icon="refresh" disabled={doing || s.loading} onPress={() => undoHunk(file.path, hunk)}>
                  Undo this change
                </Button>
              </Row>
            ) : null}
          </Stack>
        )
      })}
      {s.hunks.length > MAX_HUNKS ? <Text muted size="xs">{`${s.hunks.length - MAX_HUNKS} more changes: open the file to see them`}</Text> : null}
    </Stack>
  )
}

export function ReviewView() {
  const all = read(files)
  const err = read(problem)
  const done = read(notice)
  const doing = read(busy)
  const open = read(shown)
  const rest = all?.filter((f) => !isKept(f)) ?? []
  const good = all?.filter(isKept) ?? []
  const file = open && all?.find((f) => f.path === open.path)
  const items: TreeItem[] = []
  if (rest.length) items.push({ key: 'g:rest', label: 'To review', description: String(rest.length), icon: 'edit', children: rest.slice(0, MAX_FILES).map(item) })
  if (good.length) items.push({ key: 'g:kept', label: 'Kept', description: String(good.length), icon: 'check', children: good.slice(0, MAX_FILES).map(item) })
  const pick = ({ key }: { key: string }) => {
    const f = all?.find((x) => x.path === key)
    set(confirm, null)
    if (f) void showFile(f)
  }
  return (
    <Stack gap="sm">
      <BaseBar />
      {doing ? <Spinner label={doing} /> : null}
      {done ? <Callout tone="success" title="Done">{done}</Callout> : null}
      {err ? <Callout tone="danger" title="Review">{err}</Callout> : null}
      {!all ? (
        err ? null : <Spinner label="Comparing the files" />
      ) : all.length ? (
        <>
          <Row gap="xs" wrap>
            {rest.length ? (
              <Button size="sm" variant="ghost" icon="check" onPress={() => { keep(rest); set(shown, null) }}>
                Keep all
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" tone="danger" icon="refresh" disabled={!!doing || !rest.length} onPress={() => set(confirm, { paths: rest.map((f) => f.path), title: `Restore ${rest.length} file(s)?` })}>
              Restore all not kept
            </Button>
          </Row>
          <RestoreConfirm />
          <Tree label="Files to review" items={items} selected={open?.path} defaultExpanded={['g:rest']} maxHeight="md" onSelect={pick} onAction={pick} />
          {rest.length > MAX_FILES ? <Text muted size="xs">{`Showing ${MAX_FILES} of ${rest.length} files`}</Text> : null}
          {file ? <FileDiff file={file} /> : null}
        </>
      ) : (
        <Text muted size="sm">
          {baseId() === null ? 'Nothing changed since the last commit.' : 'Nothing changed since this checkpoint.'}
        </Text>
      )}
      {read(skipped) ? <Text muted size="xs">{`${read(skipped)} new file(s) over 20 MB are left out`}</Text> : null}
    </Stack>
  )
}
