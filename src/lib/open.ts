// Opening a file at a line. Host API 1.10's editor.open has no line, so the worker runs
// `orca file open --line`, found on PATH like any other program (see exec.ts). If the CLI fails,
// the file still opens through editor.open and the answer says the line was not selected.
//
// From stage 0: call the CLI alone (no editor.open just before it: the tab was still loading and
// the cursor landed on the wrong line once) and pass the path with `/`.
import type { RunResult } from './exec'

export type OpenAtInput = {
  workspaceId: string
  /** Absolute project root, for `--worktree path:<root>`. */
  root: string
  /** Project-relative, with `/`. */
  path: string
  /** 1-based. */
  line: number
  /** 1-based; omitted when unknown. */
  column?: number
}

export type OpenAtResult = { opened: boolean; positioned: boolean; reason?: string }

export type OpenAtDeps = {
  /** Runs the orca CLI with these arguments. */
  runCli: (args: string[], signal?: AbortSignal) => Promise<RunResult>
  /** Opens the file without a line, through the host API. */
  editorOpen: (workspaceId: string, path: string) => Promise<boolean>
}

export function cliArgs(input: OpenAtInput): string[] {
  const args = ['file', 'open', input.path.replace(/\\/g, '/'), '--line', String(Math.max(1, Math.floor(input.line)))]
  if (input.column !== undefined && input.column >= 1) args.push('--column', String(Math.floor(input.column)))
  args.push('--worktree', `path:${input.root}`, '--focus', '--json')
  return args
}

function cliFailure(result: RunResult): string | null {
  if (result.code === 'ENOENT') return 'orca CLI not found on PATH'
  if (result.code === 'ABORT_ERR') return 'cancelled'
  if (result.code !== 0) return (result.stderr.trim() || `exit code ${result.code}`).split('\n')[0].slice(0, 200)
  try {
    const answer = JSON.parse(result.stdout) as { ok?: boolean; result?: { opened?: boolean }; error?: { message?: string } }
    if (answer.ok && answer.result?.opened) return null
    return answer.error?.message?.slice(0, 200) ?? 'the CLI did not open the file'
  } catch {
    return 'unexpected CLI answer'
  }
}

export async function openAtLine(input: OpenAtInput, deps: OpenAtDeps, signal?: AbortSignal): Promise<OpenAtResult> {
  const result = await deps.runCli(cliArgs(input), signal)
  const failure = cliFailure(result)
  if (failure === null) return { opened: true, positioned: true }
  if (result.code === 'ABORT_ERR') return { opened: false, positioned: false, reason: failure }
  const opened = await deps.editorOpen(input.workspaceId, input.path.replace(/\\/g, "/"))
  return { opened, positioned: false, reason: failure }
}
