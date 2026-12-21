// The Unity part of the Scripts panel: the Editor's state and controls under the project name,
// the "Errors" view (compile errors from Editor.log and console errors with a place, by file) and
// the "Console" view (Unity's live console). The worker runs the Unity CLI.
import { atom, Badge, Button, Callout, IconButton, plugin, read, Row, Select, set, Spinner, Stack, Text, Tree, type TreeItem } from 'orca'
import type { Problem } from './lib/unity'
import type { ConsoleEntry, EditorState, UnityAction } from './lib/unitycli'
import type { ChatTargetInfo } from './protocol'

type Editor = { cli: boolean; connected: boolean; project: string | null; state: EditorState | null; reason?: string }
type Level = 'log' | 'warn' | 'error'

/** What the panel's body shows: the scripts (tree and search), errors by file, or the console. */
export const view = atom<'scripts' | 'errors' | 'console' | 'git'>('scripts')
export const unityEditor = atom<Editor | null>(null)
const busy = atom<UnityAction | null>(null)
const notice = atom<{ tone: 'danger' | 'success'; text: string } | null>(null)
const level = atom<Level>('unity.level', 'warn', { persist: 'workspace' })
const entries = atom<ConsoleEntry[]>([])
export const problems = atom<Problem[]>([])
const chats = atom<ChatTargetInfo[]>([])
const chatId = atom<string>('unity.chat', '', { persist: 'workspace' })

let workspaceOf: () => string | null = () => null
let openAt: (path: string, line: number) => void = () => undefined
let logStamp: string | null | undefined
let shownFor: string | null = null

/** One error per place: compile errors and exceptions from the log, then console errors with a place. */
export type UnityError = { path: string; line: number; message: string; code: string; severity: 'error' | 'warning' | 'exception'; count: number }

export function errorsOf(list: readonly Problem[], live: readonly ConsoleEntry[]): UnityError[] {
  const out: UnityError[] = list.map((p) => ({ path: p.path, line: p.line, message: p.message, code: p.code ?? '', severity: p.severity, count: p.count }))
  for (const e of live) {
    if (!e.path || e.level === 'log') continue
    const first = e.message.split('\n')[0]
    if (out.some((o) => o.path === e.path && o.line === e.line && first.includes(o.message.slice(0, 40)))) continue
    out.push({ path: e.path, line: e.line, message: first, code: '', severity: e.level === 'error' ? 'exception' : 'warning', count: e.count })
  }
  return out
}

/** The message for an agent: each error with its place. */
export function fixMessage(list: readonly UnityError[]): string {
  const lines = list
    .filter((x) => x.severity !== 'warning')
    .slice(0, 40)
    .map((p) => `- ${p.path}:${p.line}${p.code ? ` ${p.code}` : ''}: ${p.message}`)
  return `Unity reports these errors:\n${lines.join('\n')}\n\nPlease find the causes and fix them.`
}

export function setupUnity(options: { workspace(): string | null; open(path: string, line: number): void; signal: AbortSignal }): void {
  workspaceOf = options.workspace
  openAt = options.open
  const timer = setInterval(() => void pollUnity(), 3000)
  options.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  void pollUnity(true)
  void loadChats()
}

export async function pollUnity(full = false): Promise<void> {
  const id = workspaceOf()
  if (!id) return
  if (id !== shownFor) {
    shownFor = id
    full = true
    set(unityEditor, null)
    set(entries, [])
    set(problems, [])
  }
  try {
    const answer = await plugin.request('unity.editor', { workspaceId: id })
    if (workspaceOf() !== id) return
    set(unityEditor, answer)
    if (answer.connected && (read(view) === 'console' || read(view) === 'errors')) {
      const c = await plugin.request('unity.console', { workspaceId: id, level: read(view) === 'console' ? read(level) : 'warn', tail: 300 })
      if (workspaceOf() === id) set(entries, c.entries)
    } else if (!answer.connected) set(entries, [])
  } catch (error) {
    set(unityEditor, { cli: false, connected: false, project: null, state: null, reason: (error as Error).message })
  }
  // Compile errors come from Editor.log: reread only when the log changed.
  try {
    const { stamp } = await plugin.request('unity.logStamp', {})
    if (full || stamp !== logStamp) {
      logStamp = stamp
      const answer = await plugin.request('unity.problems', { workspaceId: id })
      if (workspaceOf() === id) set(problems, answer.problems)
    }
  } catch {
    // no log: nothing to show
  }
}

async function act(action: UnityAction): Promise<void> {
  const id = workspaceOf()
  if (!id || read(busy)) return
  set(busy, action)
  set(notice, null)
  try {
    const r = await plugin.request('unity.run', { workspaceId: id, action })
    if (!r.ok) set(notice, { tone: 'danger', text: r.reason ?? 'Unity did not answer' })
  } catch (error) {
    set(notice, { tone: 'danger', text: (error as Error).message })
  } finally {
    set(busy, null)
    await pollUnity()
  }
}

async function clearConsole(): Promise<void> {
  const id = workspaceOf()
  if (!id) return
  const r = await plugin.request('unity.clear', { workspaceId: id }).catch((e: Error) => ({ ok: false, reason: e.message }))
  if (!r.ok) set(notice, { tone: 'danger', text: r.reason ?? 'Unity did not answer' })
  await pollUnity()
}

async function loadChats(): Promise<void> {
  const r = await plugin.request('chat.list', {}).catch(() => ({ chats: [] as ChatTargetInfo[] }))
  set(chats, r.chats)
  if (!r.chats.some((c) => c.id === read(chatId)) && r.chats[0]) set(chatId, r.chats[0].id)
}

async function askAgent(list: readonly UnityError[]): Promise<void> {
  const id = read(chatId)
  if (!id) {
    set(notice, { tone: 'danger', text: 'Pick a chat first' })
    return
  }
  const r = await plugin.request('chat.send', { id, text: fixMessage(list) }).catch((e: Error) => ({ sent: false, reason: e.message }))
  set(notice, r.sent ? { tone: 'success', text: 'Sent to the chat' } : { tone: 'danger', text: r.reason ?? 'Not sent' })
}

function stateText(s: EditorState): string {
  if (s.compiling) return 'Compiling…'
  if (s.playMode === 'playing') return 'Playing'
  if (s.playMode === 'paused') return 'Paused'
  return s.compilationFailed ? 'Compile errors' : 'Ready'
}

/** Under the project name: Unity's state and play / pause / recompile, while Unity has the project open. */
export function UnityBar() {
  const e = read(unityEditor)
  const s = e?.state
  const n = read(notice)
  if (!e?.connected || !s) return n ? <Notice /> : null
  const doing = read(busy)
  const playing = s.playMode === 'playing' || s.playMode === 'paused'
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Badge tone={s.compilationFailed ? 'danger' : playing ? 'success' : 'neutral'}>{`Unity · ${stateText(s)}`}</Badge>
          {doing || s.compiling ? <Spinner label="Working" labelHidden /> : null}
        </Row>
        <Row gap="none" align="center">
          {playing ? (
            <IconButton icon="stop" label="Stop" tooltip="Stop play mode" size="sm" variant="ghost" disabled={!!doing} onPress={() => void act('stop')} />
          ) : (
            <IconButton icon="play" label="Play" tooltip={s.compilationFailed ? 'Fix the compile errors to play' : 'Play in Unity'} size="sm" variant="ghost" disabled={!!doing || s.compilationFailed} onPress={() => void act('play')} />
          )}
          <IconButton icon="pause" label="Pause" tooltip="Pause or resume" size="sm" variant="ghost" disabled={!!doing || !playing} onPress={() => void act('pause')} />
          <IconButton icon="hammer" label="Recompile" tooltip="Recompile scripts" size="sm" variant="ghost" disabled={!!doing || playing || s.compiling} onPress={() => void act('recompile')} />
        </Row>
      </Row>
      {n ? <Notice /> : null}
    </Stack>
  )
}

function Notice() {
  const n = read(notice)
  if (!n) return null
  return (
    <Callout tone={n.tone} title={n.tone === 'success' ? 'Done' : 'Unity'}>
      {n.text}
    </Callout>
  )
}

/** How many errors the "Errors" button shows (warnings not counted). */
export function errorCount(): number {
  return errorsOf(read(problems), read(entries)).filter((p) => p.severity !== 'warning').length
}

function baseName(path: string): string {
  return path.split('/').pop() ?? path
}

function folderOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i > 0 ? path.slice(0, i) : ''
}

/** Errors and warnings by file, as a tree; Enter or a click opens the place. */
export function ErrorsView() {
  const list = errorsOf(read(problems), read(entries))
  if (!list.length) {
    return (
      <Text muted size="sm">
        {read(unityEditor)?.connected ? 'No compile errors or exceptions in this project.' : 'No compile errors in Editor.log for this project.'}
      </Text>
    )
  }
  const byFile = new Map<string, UnityError[]>()
  for (const p of list) byFile.set(p.path, [...(byFile.get(p.path) ?? []), p])
  const places = new Map<string, UnityError>()
  const items: TreeItem[] = [...byFile.entries()].map(([path, errs]) => ({
    key: `f:${path}`,
    label: baseName(path),
    description: `${folderOf(path)} · ${errs.length}`,
    icon: errs.some((e) => e.severity !== 'warning') ? 'error' : 'warning',
    children: errs.map((e, i) => {
      const key = `e:${path}:${e.line}:${i}`
      places.set(key, e)
      return {
        key,
        label: e.message,
        description: `line ${e.line}${e.code ? ` · ${e.code}` : ''}${e.count > 1 ? ` · ×${e.count}` : ''}`,
        icon: e.severity === 'warning' ? 'warning' : 'error'
      }
    })
  }))
  const go = ({ key }: { key: string }) => {
    const e = places.get(key)
    if (e) openAt(e.path, e.line)
  }
  const errors = list.filter((p) => p.severity !== 'warning')
  const options = read(chats).map((c) => ({ value: c.id, label: `${c.title || c.agent} · ${c.workspace}` }))
  return (
    <Stack gap="sm">
      {errors.length ? (
        <Row gap="xs" align="center">
          <Select label="Chat" labelHidden value={read(chatId) || undefined} placeholder="Pick a chat" options={options} onChange={(v) => set(chatId, v)} />
          <Button size="sm" icon="agent" onPress={() => void askAgent(list)}>
            Ask agent to fix
          </Button>
          <IconButton icon="refresh" label="Reload chats" size="sm" variant="ghost" onPress={() => void loadChats()} />
        </Row>
      ) : null}
      <Tree label="Unity errors" items={items} defaultExpanded={items.map((i) => i.key)} maxHeight="none" onSelect={go} onAction={go} />
    </Stack>
  )
}

/** Unity's console, newest first, with a level filter and Clear. */
export function ConsoleView() {
  const e = read(unityEditor)
  if (!e) return <Spinner label="Looking for Unity" />
  if (!e.connected) {
    return (
      <Callout tone="neutral" title={e.cli ? 'Unity is not connected' : 'Unity CLI not found'}>
        {e.cli
          ? `${e.reason ?? ''}. Open this project in Unity 6 with the Pipeline package ("unity pipeline install" in the project once).`
          : 'Install the Unity CLI to see the console and control the Editor from Orca.'}
      </Callout>
    )
  }
  const list = [...read(entries)].reverse()
  const places = new Map<string, ConsoleEntry>()
  const items: TreeItem[] = list.slice(0, 300).map((c, i) => {
    const key = `c:${c.seq}:${i}`
    places.set(key, c)
    const lines = c.message.split('\n')
    return {
      key,
      label: lines[0],
      description: `${c.path ? `${baseName(c.path)}:${c.line}` : ''}${c.count > 1 ? ` · ×${c.count}` : ''}`,
      icon: c.level === 'error' ? 'error' : c.level === 'warn' ? 'warning' : 'info',
      children: lines.length > 1 ? lines.slice(1, 12).filter((l) => l.trim()).map((l, j) => ({ key: `${key}:${j}`, label: l.trim() })) : undefined
    }
  })
  const go = ({ key }: { key: string }) => {
    const c = places.get(key)
    if (c?.path) openAt(c.path, c.line)
  }
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Select
          label="Show"
          labelHidden
          value={read(level)}
          options={[
            { value: 'error', label: 'Errors' },
            { value: 'warn', label: 'Errors and warnings' },
            { value: 'log', label: 'Everything' }
          ]}
          onChange={(v) => {
            set(level, v as Level)
            void pollUnity()
          }}
        />
        <IconButton icon="delete" label="Clear" tooltip="Clear Unity's console" size="sm" variant="ghost" onPress={() => void clearConsole()} />
      </Row>
      {items.length ? <Tree label="Unity console" items={items} maxHeight="none" onSelect={go} onAction={go} /> : <Text muted size="xs">The console is empty.</Text>}
    </Stack>
  )
}
