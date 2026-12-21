// Stage 0 probe: what can a Mini IDE worker do on this Orca? Every check reports, none throws.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { ProbeCheck, ProbeTarget } from './protocol'

const EXCLUDED = new Set(['.git', 'Library', 'Temp', 'Logs', 'obj', 'bin', 'Build', 'Builds', 'node_modules'])
const SCRIPT_EXT = new Set(['.cs', '.ts', '.tsx', '.js', '.md'])
const WALK_LIMIT = 200_000

type RunResult = { code: number | string; stdout: string; stderr: string; ms: number }

/**
 * Finds a program on PATH only. The worker's cwd is Orca's install folder, which holds Orca.exe,
 * and Windows searches the cwd first, so a bare `orca` would start Orca itself.
 */
async function findExecutable(name: string): Promise<string | null> {
  const dirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean)
  const exts = process.platform === 'win32' ? ['.exe', '.com'] : ['']
  for (const dir of dirs) {
    if (path.resolve(dir) === path.resolve(process.cwd())) continue
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext)
      try {
        if ((await fs.stat(candidate)).isFile()) return candidate
      } catch {
        // not here
      }
    }
  }
  return null
}

/** The environment without the switch that makes Electron binaries act as plain Node. */
function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE
  return env
}

/** Runs a program, resolved on PATH, with separate arguments and no shell. */
async function run(name: string, args: string[], cwd?: string): Promise<RunResult> {
  const started = Date.now()
  const file = await findExecutable(name)
  if (!file) return { code: 'ENOENT', stdout: '', stderr: `${name} not found on PATH`, ms: 0 }
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { cwd, env: childEnv(), timeout: 15_000, windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const code = error ? ((error as NodeJS.ErrnoException).code ?? 'error') : 0
        resolve({ code, stdout: String(stdout), stderr: String(stderr), ms: Date.now() - started })
      }
    )
  })
}

function check(id: string, title: string, ok: boolean, detail: unknown): ProbeCheck {
  return { id, title, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2) }
}

async function guarded(id: string, title: string, body: () => Promise<ProbeCheck>): Promise<ProbeCheck> {
  try {
    return await body()
  } catch (error) {
    const e = error as { code?: string; message?: string }
    return check(id, title, false, `${e.code ?? 'error'}: ${e.message ?? String(error)}`)
  }
}

/** Walks the tree the way the Mini IDE would, and remembers the first script it meets. */
async function walk(root: string): Promise<{ files: number; scripts: string[]; ms: number; truncated: boolean }> {
  const started = Date.now()
  const scripts: string[] = []
  let files = 0
  const stack = [root]
  while (stack.length > 0 && files < WALK_LIMIT) {
    const dir = stack.pop() as string
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!EXCLUDED.has(entry.name)) stack.push(path.join(dir, entry.name))
      } else if (entry.isFile()) {
        files++
        if (SCRIPT_EXT.has(path.extname(entry.name).toLowerCase()) && scripts.length < 50) {
          scripts.push(path.relative(root, path.join(dir, entry.name)))
        }
      }
    }
  }
  return { files, scripts, ms: Date.now() - started, truncated: files >= WALK_LIMIT }
}

async function probe(orca: OrcaWorkerApi): Promise<{ checks: ProbeCheck[]; target: ProbeTarget | null }> {
  const checks: ProbeCheck[] = []
  const host = orca.host as unknown as {
    call(method: string, params?: unknown): Promise<any>
    has(method: string): boolean
  }

  checks.push(
    check('node', 'Node.js в воркере', true, {
      version: process.version,
      platform: process.platform,
      arch: process.arch,
      cwd: process.cwd(),
      pathEntries: (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).length
    })
  )

  checks.push(
    check('api', 'Host API и наличие методов', true, {
      api: orca.api,
      granted: orca.grantedCapabilities,
      has: Object.fromEntries(
        ['editor.open', 'commands.run', 'workspace.list', 'editor.getActiveFile', 'explorer.revealFile'].map((m) => [
          m,
          host.has(m)
        ])
      )
    })
  )

  let context: any = null
  checks.push(
    await guarded('context', 'workspace.readContext', async () => {
      context = await host.call('workspace.readContext')
      return check('context', 'workspace.readContext', context !== null, context ?? 'null: нет активного workspace')
    })
  )

  let root: string | null = null
  let workspaceId: string | null = null
  checks.push(
    await guarded('list', 'workspace.list → корень проекта', async () => {
      const answer = await host.call('workspace.list')
      const rows: any[] = answer.workspaces ?? []
      const match = rows.find((w) => w.id === context?.workspaceId)
      if (match) {
        root = match.path
        workspaceId = match.id
      }
      return check('list', 'workspace.list → корень проекта', Boolean(match), {
        contextWorkspaceId: context?.workspaceId ?? null,
        matched: match ?? null,
        total: rows.length,
        sampleIds: rows.slice(0, 3).map((w) => ({ id: w.id, kind: w.kind, path: w.path }))
      })
    })
  )

  let target: ProbeTarget | null = null
  if (root) {
    const projectRoot: string = root
    checks.push(
      await guarded('fs', 'Файловая система: realpath и обход', async () => {
        const real = await fs.realpath(projectRoot)
        const result = await walk(projectRoot)
        const nonAscii = result.scripts.filter((p) => /[^\x00-\x7f]/.test(p)).slice(0, 3)
        // Pick a script with enough lines to see whether --line moves the cursor.
        for (const rel of result.scripts) {
          const text = await fs.readFile(path.join(projectRoot, rel), 'utf8').catch(() => '')
          const lines = text.split(/\r?\n/).length
          if (lines >= 20) {
            target = { workspaceId: workspaceId as string, root: projectRoot, relPath: rel, line: Math.min(lines, 15) }
            break
          }
        }
        return check('fs', 'Файловая система: realpath и обход', true, {
          root: projectRoot,
          realpath: real,
          files: result.files,
          truncated: result.truncated,
          walkMs: result.ms,
          firstScripts: result.scripts.slice(0, 5),
          nonAsciiScripts: nonAscii,
          target
        })
      })
    )

    checks.push(
      await guarded('git', 'git status', async () => {
        const version = await run('git', ['--version'])
        const status = await run(
          'git',
          ['-c', 'core.quotepath=off', 'status', '--porcelain=v1', '-z', '--untracked-files=all'],
          projectRoot
        )
        const entries = status.stdout.split('\0').filter(Boolean)
        return check('git', 'git status', version.code === 0 && status.code === 0, {
          version: version.stdout.trim() || version.code,
          statusCode: status.code,
          statusMs: status.ms,
          entries: entries.length,
          sample: entries.slice(0, 5),
          stderr: status.stderr.trim().slice(0, 300)
        })
      })
    )
  } else {
    checks.push(check('fs', 'Файловая система', false, 'пропущено: корень проекта не найден'))
  }

  checks.push(
    await guarded('rg', 'ripgrep', async () => {
      const version = await run('rg', ['--version'])
      return check('rg', 'ripgrep', version.code === 0, {
        code: version.code,
        version: version.stdout.split('\n')[0] || null
      })
    })
  )

  checks.push(
    await guarded('cli', 'orca CLI из воркера', async () => {
      const version = await run('orca', ['--version'])
      return check('cli', 'orca CLI из воркера', version.code === 0 && !version.stdout.startsWith('v'), {
        code: version.code,
        resolved: await findExecutable('orca'),
        version: version.stdout.trim() || null,
        stderr: version.stderr.trim().slice(0, 300),
        envNames: Object.keys(process.env).filter((k) => /^(ORCA|ELECTRON|NODE)/i.test(k))
      })
    })
  )

  return { checks, target }
}

export default function activate(orca: OrcaWorkerApi): void {
  const host = orca.host as unknown as { call(method: string, params?: unknown): Promise<any> }

  orca.panels.handle('probe.run', async () => {
    const result = await probe(orca)
    orca.log(`probe: ${result.checks.map((c) => `${c.id}=${c.ok ? 'ok' : 'FAIL'}`).join(' ')}`)
    return result
  })

  orca.panels.handle('probe.openEditor', (target) =>
    guarded('openEditor', 'editor.open', async () => {
      const answer = await host.call('editor.open', { workspaceId: target.workspaceId, path: target.relPath })
      return check('openEditor', 'editor.open', true, answer)
    })
  )

  orca.panels.handle('probe.openCli', (target) =>
    guarded('openCli', 'orca file open --line', async () => {
      const result = await run('orca', [
        'file',
        'open',
        target.relPath,
        '--line',
        String(target.line),
        '--worktree',
        `path:${target.root}`,
        '--focus',
        '--json'
      ])
      return check('openCli', `orca file open --line ${target.line}`, result.code === 0, {
        code: result.code,
        ms: result.ms,
        stdout: result.stdout.trim().slice(0, 600),
        stderr: result.stderr.trim().slice(0, 600)
      })
    })
  )
}
