// Running git, rg and the orca CLI from the worker.
//
// The worker's cwd is Orca's install folder, which holds Orca.exe, and its environment sets
// ELECTRON_RUN_AS_NODE. Windows searches the cwd first, so a bare `orca` would start Orca itself
// as Node. Programs are therefore found on PATH only, run by absolute path, without a shell and
// without that variable.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export type RunResult = {
  /** 0 on success; the exit code, or a Node error code such as ENOENT, ETIMEDOUT, ABORT_ERR. */
  code: number | string
  stdout: string
  stderr: string
  ms: number
}

export type FindOptions = {
  pathEnv?: string
  cwd?: string
  exts?: readonly string[]
}

const DEFAULT_EXTS = process.platform === 'win32' ? ['.exe', '.com'] : ['']
const cache = new Map<string, string | null>()

/** The absolute path of `name` on PATH, skipping the current directory; null when absent. */
export async function findExecutable(name: string, options: FindOptions = {}): Promise<string | null> {
  const pathEnv = options.pathEnv ?? process.env.PATH ?? process.env.Path ?? ''
  const cwd = path.resolve(options.cwd ?? process.cwd())
  const exts = options.exts ?? DEFAULT_EXTS
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir) || path.resolve(dir) === cwd) continue
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext)
      try {
        if ((await fs.stat(candidate)).isFile()) return candidate
      } catch {
        // not in this directory
      }
    }
  }
  return null
}

/** `findExecutable` with the default PATH, remembered for the worker's life. */
export async function locate(name: string): Promise<string | null> {
  if (!cache.has(name)) cache.set(name, await findExecutable(name))
  return cache.get(name) ?? null
}

/** Forgets located programs, for a refresh after the person installs one. */
export function forgetLocated(): void {
  cache.clear()
}

/** The worker's environment without the switch that turns Electron binaries into plain Node. */
export function childEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...source }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE
  return env
}

export type RunOptions = {
  cwd?: string
  signal?: AbortSignal
  timeoutMs?: number
  maxBuffer?: number
  /** Extra environment variables for the program. */
  env?: Record<string, string>
  /** What the program reads on its standard input. */
  input?: string
}

/** Runs an absolute program with separate arguments and no shell. Never rejects. */
export function runFile(file: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const started = Date.now()
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      {
        cwd: options.cwd,
        env: options.env ? { ...childEnv(), ...options.env } : childEnv(),
        signal: options.signal,
        timeout: options.timeoutMs ?? 15_000,
        maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8'
      },
      (error, stdout, stderr) => {
        let code: number | string = 0
        if (error) {
          const e = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string }
          code = e.name === 'AbortError' ? 'ABORT_ERR' : e.killed && e.signal ? 'ETIMEDOUT' : (e.code ?? 'error')
        }
        resolve({ code, stdout: String(stdout), stderr: String(stderr), ms: Date.now() - started })
      }
    )
    if (options.input !== undefined) {
      // A program that ends early closes the pipe; its exit code tells the rest.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(options.input)
    }
  })
}

/** Locates `name` on PATH and runs it; ENOENT when it is not installed. */
export async function run(name: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const file = await locate(name)
  if (!file) return { code: 'ENOENT', stdout: '', stderr: `${name} is not on PATH`, ms: 0 }
  return runFile(file, args, options)
}
