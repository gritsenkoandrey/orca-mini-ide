// Unity knowledge read from files: a script's GUID (its .meta), which prefabs, scenes and assets
// use it (`m_Script` references), and compiler errors and exceptions from the Editor.log.

/** The GUID in a `.meta` file, or null. */
export function metaGuid(meta: string): string | null {
  return /^guid:\s*([0-9a-f]{32})\s*$/m.exec(meta)?.[1] ?? null
}

/** Scripts a Unity YAML file uses as components or ScriptableObjects: GUID → how many times. */
export function scriptRefs(yaml: string): Map<string, number> {
  const refs = new Map<string, number>()
  for (const m of yaml.matchAll(/m_Script:\s*\{fileID:\s*11500000,\s*guid:\s*([0-9a-f]{32})/g)) refs.set(m[1], (refs.get(m[1]) ?? 0) + 1)
  return refs
}

/** Unity files that can hold script references. */
export const UNITY_ASSET_EXTENSIONS = ['.prefab', '.unity', '.asset']

export type UnityUse = { path: string; count: number; kind: 'prefab' | 'scene' | 'asset' }

export function useKind(path: string): UnityUse['kind'] {
  const lower = path.toLowerCase()
  return lower.endsWith('.unity') ? 'scene' : lower.endsWith('.prefab') ? 'prefab' : 'asset'
}

/** "2 prefabs · 1 scene". */
export function usesSummary(uses: readonly UnityUse[]): string {
  const count = (k: UnityUse['kind']) => uses.filter((u) => u.kind === k).length
  const parts: string[] = []
  for (const [k, one, many] of [['prefab', 'prefab', 'prefabs'], ['scene', 'scene', 'scenes'], ['asset', 'asset', 'assets']] as const) {
    const n = count(k)
    if (n) parts.push(`${n} ${n === 1 ? one : many}`)
  }
  return parts.join(' · ')
}

// ---------------------------------------------------------------- Editor.log

export type Problem = {
  /** Project-relative, with `/`. */
  path: string
  line: number
  /** 1-based; 1 when the log gives none. */
  column: number
  severity: 'error' | 'warning' | 'exception'
  code: string | null
  message: string
  /** How many times the same problem appeared. */
  count: number
}

/** Where the Unity editor writes its log on this machine. */
export function editorLogPath(env: Record<string, string | undefined>, platform: string, home: string): string {
  // Plain joins: this module also loads in the Reader frame, which has no node: modules.
  const join = (sep: string, ...parts: string[]) => parts.map((p, i) => (i ? p.replace(/^[\\/]+/, '') : p.replace(/[\\/]+$/, ''))).join(sep)
  if (platform === 'win32') return join('\\', env.LOCALAPPDATA ?? join('\\', home, 'AppData', 'Local'), 'Unity', 'Editor', 'Editor.log')
  if (platform === 'darwin') return join('/', home, 'Library', 'Logs', 'Unity', 'Editor.log')
  return join('/', home, '.config', 'unity3d', 'Editor.log')
}

const COMPILE_START = /^(\[ScriptCompilation\] Requested script compilation|- Starting compile|Starting script compilation)/
const COMPILER = /^(.+?\.cs)\((\d+),(\d+)\):\s*(error|warning)\s+(\w+):\s*(.*)$/
const EXCEPTION = /^([A-Za-z_][\w.]*Exception)(?::\s*(.*))?$/
const FRAME = /\(at (.+?):(\d+)\)\s*$/

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** The project the log's editor opened (`-projectpath`), or null. */
export function logProject(log: string): string | null {
  const m = /^-projectpath[ \t]*\r?\n?[ \t]*("?)([^"\r\n]+)\1[ \t]*$/im.exec(log)
  return m ? norm(m[2].trim()) : null
}

/**
 * Where Unity's project is inside the opened folder: `''` for the folder itself, `'sub/dir'` for a
 * project deeper in it (the folder holds docs and tools next to the Unity project), null outside.
 */
export function projectFolder(project: string, root: string): string | null {
  const p = norm(project).replace(/\/+$/, '')
  const r = norm(root).replace(/\/+$/, '')
  if (p.toLowerCase() === r.toLowerCase()) return ''
  return p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : null
}

/** A path from the log as project-relative, or null when it is outside `root`. */
export function relativeToRoot(path: string, root: string): string | null {
  const p = norm(path).replace(/^\.\//, '')
  if (!/^[A-Za-z]:\/|^\//.test(p)) return p
  const r = norm(root)
  return p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : null
}

/**
 * Problems from the latest compile on: compiler errors and warnings, and exceptions with the first
 * stack frame in the project. `root` is the project; problems elsewhere are dropped.
 */
export function parseEditorLog(log: string, root: string): Problem[] {
  const lines = log.split(/\r?\n/)
  let start = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    if (COMPILE_START.test(lines[i])) {
      start = i
      break
    }
  }
  const found = new Map<string, Problem>()
  const add = (p: Omit<Problem, 'count'>) => {
    const key = `${p.severity}\n${p.path}\n${p.line}\n${p.message}`
    const seen = found.get(key)
    if (seen) seen.count++
    else found.set(key, { ...p, count: 1 })
  }
  for (let i = start; i < lines.length; i++) {
    const c = COMPILER.exec(lines[i])
    if (c) {
      const path = relativeToRoot(c[1], root)
      if (path) add({ path, line: Number(c[2]), column: Number(c[3]), severity: c[4] as 'error' | 'warning', code: c[5], message: c[6].trim() })
      continue
    }
    const e = EXCEPTION.exec(lines[i].trim())
    if (!e) continue
    for (let j = i + 1; j < Math.min(lines.length, i + 30) && lines[j].trim(); j++) {
      const f = FRAME.exec(lines[j])
      const path = f && relativeToRoot(f[1], root)
      if (path && /^(Assets|Packages)\//.test(path)) {
        add({ path, line: Number(f![2]), column: 1, severity: 'exception', code: e[1], message: `${e[1]}${e[2] ? `: ${e[2]}` : ''}` })
        break
      }
    }
  }
  const order = { error: 0, exception: 1, warning: 2 }
  return [...found.values()].sort((a, b) => order[a.severity] - order[b.severity] || a.path.localeCompare(b.path) || a.line - b.line)
}
