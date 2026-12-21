// Path rules for the worker. Orca hands out roots with `/` or `\`; Mini IDE keeps relative paths
// with `/` and never touches anything outside the project root, links and junctions included.
import { promises as fs } from 'node:fs'
import path from 'node:path'

/** `a\b\c` → `a/b/c`. */
export function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

/** An absolute root in the platform's form, without a trailing separator. */
export function normalizeRoot(root: string): string {
  return path.resolve(root)
}

/** Whether `target` is `root` itself or lies under it. Both must be absolute. */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** The path of `target` relative to `root` with `/`, or null when it is outside. */
export function toRelative(root: string, target: string): string | null {
  if (!isInside(root, target)) return null
  return toPosix(path.relative(root, target))
}

export class OutsideRootError extends Error {
  readonly code = 'outside_root'
  constructor(readonly relPath: string) {
    super(`Path leaves the project: ${relPath}`)
  }
}

/**
 * Resolves a project-relative path to a real absolute path, following links and junctions, and
 * refuses one that ends up outside the real project root. Rejects with ENOENT when it is missing.
 */
export async function resolveInside(root: string, relPath: string): Promise<string> {
  const lexical = path.resolve(root, relPath)
  if (!isInside(root, lexical)) throw new OutsideRootError(relPath)
  const [realRoot, real] = await Promise.all([fs.realpath(root), fs.realpath(lexical)])
  if (!isInside(realRoot, real)) throw new OutsideRootError(relPath)
  return real
}
