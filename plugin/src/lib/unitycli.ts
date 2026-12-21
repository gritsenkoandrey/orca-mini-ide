// Talking to a running Unity Editor through the Unity CLI (`unity status`, `unity command …`),
// which reaches the Editor's Pipeline package on a local port. Parsing is pure, for tests.
import { projectFolder } from './unity'

export type UnityInstance = { port: number; projectPath: string; state: string; version: string; pid: number }

/** `unity status --json`: the Editors this machine runs. */
export function parseInstances(json: string): UnityInstance[] {
  try {
    const doc = JSON.parse(json) as { data?: { instances?: Record<string, unknown>[] } }
    return (doc.data?.instances ?? [])
      .map((i) => ({
        port: Number(i.port),
        projectPath: String(i.projectPath ?? i.project ?? ''),
        state: String(i.state ?? ''),
        version: String(i.editorVersion ?? i.version ?? ''),
        pid: Number(i.pid ?? 0)
      }))
      .filter((i) => i.port > 0 && i.projectPath)
  } catch {
    return []
  }
}

/**
 * The Editor of an opened folder: its project is the folder or a folder inside it (the Unity
 * project may sit next to docs and tools). The closest one wins.
 */
export function instanceFor(instances: readonly UnityInstance[], root: string): { instance: UnityInstance; folder: string } | null {
  let best: { instance: UnityInstance; folder: string } | null = null
  for (const instance of instances) {
    const folder = projectFolder(instance.projectPath, root)
    if (folder === null) continue
    if (!best || folder.length < best.folder.length) best = { instance, folder }
  }
  return best
}

export type EditorState = {
  status: string
  playMode: 'stopped' | 'playing' | 'paused' | string
  compiling: boolean
  compilationFailed: boolean
  errors: number
  warnings: number
}

/** `editor status` and `console status` (with `--result-only`) as one state. */
export function editorState(editorJson: string, consoleJson: string | null): EditorState | null {
  try {
    const e = JSON.parse(editorJson) as Record<string, unknown>
    let c: { groundTruth?: Record<string, unknown> } = {}
    try {
      c = consoleJson ? JSON.parse(consoleJson) : {}
    } catch {
      c = {}
    }
    const g = c.groundTruth ?? {}
    return {
      status: String(e.status ?? 'unknown'),
      playMode: String(e.playMode ?? 'stopped'),
      compiling: e.compiling === true || g.compiling === true || e.domainReloadInProgress === true,
      compilationFailed: g.compilationFailed === true,
      errors: Number(g.consoleErrors ?? 0),
      warnings: Number(g.consoleWarnings ?? 0)
    }
  } catch {
    return null
  }
}

export type ConsoleEntry = {
  seq: number
  level: 'error' | 'warn' | 'log'
  message: string
  /** The first frame in the project, relative to the opened folder. */
  path: string | null
  line: number
  count: number
}

const FRAME = /\(at ((?:Assets|Packages)[^:)]*\.cs):(\d+)\)/
const COMPILER = /^((?:Assets|Packages)[^(]*\.cs)\((\d+),(\d+)\):/

function levelOf(value: unknown): ConsoleEntry['level'] {
  const v = String(value ?? '').toLowerCase()
  if (/error|exception|assert/.test(v)) return 'error'
  if (/warn/.test(v)) return 'warn'
  return 'log'
}

/**
 * `console get` entries, newest last, with a location when the message or its stack points into
 * the project. `folder` is the Unity project inside the opened folder (`''` for the folder).
 * Repeats of one message are folded together, as Unity's "Collapse" does.
 */
export function parseConsole(json: string, folder: string): { entries: ConsoleEntry[]; cursor: number; session: string } {
  let doc: { entries?: Record<string, unknown>[]; cursor?: number; session?: string }
  try {
    doc = JSON.parse(json)
  } catch {
    return { entries: [], cursor: -1, session: '' }
  }
  const prefix = folder ? `${folder}/` : ''
  const byKey = new Map<string, ConsoleEntry>()
  for (const raw of doc.entries ?? []) {
    const message = String(raw.message ?? raw.text ?? raw.condition ?? raw.logString ?? '').replace(/\r\n?/g, '\n')
    const stack = String(raw.stackTrace ?? raw.stack ?? raw.stacktrace ?? '')
    const compiler = COMPILER.exec(message.replace(/\\/g, '/'))
    const frame = compiler ? null : FRAME.exec(`${message}\n${stack}`.replace(/\\/g, '/'))
    const hit = compiler ?? frame
    const entry: ConsoleEntry = {
      seq: Number(raw.seq ?? raw.id ?? raw.index ?? 0),
      level: levelOf(raw.level ?? raw.type ?? raw.logType ?? raw.severity),
      message: message.trim(),
      path: hit ? `${prefix}${hit[1]}` : null,
      line: hit ? Number(hit[2]) : 0,
      count: 1
    }
    const key = `${entry.level}\n${entry.message}`
    const seen = byKey.get(key)
    if (seen) {
      seen.count++
      seen.seq = Math.max(seen.seq, entry.seq)
    } else byKey.set(key, entry)
  }
  return { entries: [...byKey.values()].sort((a, b) => a.seq - b.seq), cursor: Number(doc.cursor ?? -1), session: String(doc.session ?? '') }
}

export type UnityAction = 'play' | 'stop' | 'pause' | 'recompile'

/** The `unity command` words of an action. */
export function actionArgs(action: UnityAction): string[] {
  switch (action) {
    case 'play':
      return ['editor.playmode', 'start']
    case 'stop':
      return ['editor.playmode', 'stop']
    case 'pause':
      return ['editor.playmode', 'pause']
    case 'recompile':
      return ['script', 'recompile']
  }
}

/** A short reason from a failed `unity` run: the JSON error, else the first line of output. */
export function cliFailure(stdout: string, stderr: string): string {
  try {
    const doc = JSON.parse(stdout) as { errors?: { message?: string; code?: string }[]; error?: string }
    const e = doc.errors?.[0]
    if (e) return (e.message ?? e.code ?? 'Unity CLI failed').slice(0, 300)
    if (doc.error) return doc.error.slice(0, 300)
  } catch {
    // not JSON
  }
  return (stderr.trim() || stdout.trim() || 'Unity CLI failed').split('\n')[0].slice(0, 300)
}

/**
 * Which project the Unity panel shows: the focused one when Unity has it open, else the one picked
 * in the panel, else the first project Unity has open.
 */
export function pickProject(focused: string | null, projects: readonly { workspaceId: string }[], chosen: string): string | null {
  if (focused && projects.some((p) => p.workspaceId === focused)) return focused
  if (chosen && projects.some((p) => p.workspaceId === chosen)) return chosen
  return projects[0]?.workspaceId ?? focused
}
