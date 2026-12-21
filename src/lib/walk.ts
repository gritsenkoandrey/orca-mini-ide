// Walks a project for scripts: skips excluded directories at any depth, `.meta` files, and links
// or junctions that lead outside the project.
import { promises as fs, type Dirent } from 'node:fs'
import path from 'node:path'
import { CancelledError } from './cancel'
import { isExcludedDir, isScript, type MiniIdeConfig } from './config'
import { isInside, toPosix } from './paths'

export type WalkResult = {
  /** Project-relative paths with `/`, in no particular order. */
  files: string[]
  /** True when `limit` stopped the walk. */
  truncated: boolean
  ms: number
}

export type WalkOptions = {
  signal?: AbortSignal
  /** Most scripts to return. */
  limit?: number
}

export const DEFAULT_WALK_LIMIT = 20_000

/** Whether a linked directory may be walked: it must lead inside the real root, once. */
async function linkedDirInside(full: string, realRoot: string, seen: Set<string>): Promise<string | null> {
  try {
    const stat = await fs.stat(full)
    if (!stat.isDirectory()) return null
    const real = await fs.realpath(full)
    if (!isInside(realRoot, real) || seen.has(real)) return null
    seen.add(real)
    return real
  } catch {
    return null
  }
}

export async function walkScripts(root: string, config: MiniIdeConfig, options: WalkOptions = {}): Promise<WalkResult> {
  const started = Date.now()
  const limit = options.limit ?? DEFAULT_WALK_LIMIT
  const realRoot = await fs.realpath(root)
  const seen = new Set<string>([realRoot])
  const files: string[] = []
  // Each entry: the directory on disk and its project-relative path.
  const stack: { dir: string; rel: string }[] = [{ dir: root, rel: '' }]
  let truncated = false

  while (stack.length > 0) {
    if (options.signal?.aborted) throw new CancelledError()
    const { dir, rel } = stack.pop() as { dir: string; rel: string }
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue // unreadable directory: skip, as an IDE tree would
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!isExcludedDir(entry.name, config)) stack.push({ dir: full, rel: childRel })
      } else if (entry.isSymbolicLink()) {
        if (isExcludedDir(entry.name, config)) continue
        const real = await linkedDirInside(full, realRoot, seen)
        if (real) stack.push({ dir: real, rel: childRel })
        else if (isScript(entry.name, config)) {
          // A linked file counts only when it stays inside the project.
          const target = await fs.realpath(full).catch(() => null)
          if (target && isInside(realRoot, target)) files.push(toPosix(childRel))
        }
      } else if (entry.isFile() && isScript(entry.name, config)) {
        if (files.length >= limit) {
          truncated = true
          stack.length = 0
          break
        }
        files.push(toPosix(childRel))
      }
    }
  }
  return { files, truncated, ms: Date.now() - started }
}
