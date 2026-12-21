// Finds the project file a reader tab shows, from the text's fingerprint (see fingerprint.ts).
import { promises as fs } from 'node:fs'
import { fingerprint, sameFingerprint, type Fingerprint } from './fingerprint'

export type LocateDeps = {
  size: (file: string) => Promise<number | null>
  read: (file: string) => Promise<string | null>
}

export const nodeDeps: LocateDeps = {
  size: async (file) => {
    try {
      return (await fs.stat(file)).size
    } catch {
      return null
    }
  },
  read: async (file) => {
    try {
      return await fs.readFile(file, 'utf8')
    } catch {
      return null
    }
  }
}

/** Could a file of `bytes` UTF-8 bytes normalize to `length` UTF-16 units? (≤3 bytes a unit, +CR, +BOM) */
export function sizeFits(bytes: number, length: number): boolean {
  return bytes >= length && bytes <= length * 4 + 3
}

/**
 * The first of `files` (absolute, tried in order, `concurrency` at a time) whose text has `target`
 * fingerprint, or null. Order matters: callers put the likeliest files first.
 */
export async function findByFingerprint(
  target: Fingerprint,
  files: readonly string[],
  deps: LocateDeps = nodeDeps,
  options: { concurrency?: number; signal?: AbortSignal } = {}
): Promise<string | null> {
  const concurrency = options.concurrency ?? 16
  for (let start = 0; start < files.length; start += concurrency) {
    if (options.signal?.aborted) return null
    const batch = files.slice(start, start + concurrency)
    const hits = await Promise.all(
      batch.map(async (file) => {
        const bytes = await deps.size(file)
        if (bytes === null || !sizeFits(bytes, target.length)) return false
        const text = await deps.read(file)
        return text !== null && sameFingerprint(fingerprint(text), target)
      })
    )
    const index = hits.indexOf(true)
    if (index !== -1) return batch[index]
  }
  return null
}
