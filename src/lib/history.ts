export type Snapshot = { at: number; text: string; label: string }
/** All files together: Orca keeps a plugin's whole storage in one file of at most 5 MiB. */
export const HISTORY_BYTES = 2_000_000
/** Orca also limits the number of keys a plugin stores. */
export const HISTORY_FILES = 400

/**
 * Makes room in `store` (key → versions, newest first) and returns the keys it changed; an empty
 * list means the key can be deleted. The oldest versions go first, named checkpoints after all the
 * others. The newest version of `keep` always stays.
 */
export function trimHistory(store: Map<string, Snapshot[]>, keep: string, maxBytes = HISTORY_BYTES, maxFiles = HISTORY_FILES): string[] {
  const all = [...store].flatMap(([key, versions]) =>
    versions.map((version, i) => ({ key, version, size: Buffer.byteLength(JSON.stringify(version)) + 1, kept: key === keep && i === 0 })))
  let size = all.reduce((sum, v) => sum + v.size, 0)
  const drop = new Set<Snapshot>()
  const changed = new Set<string>()
  const oldest = all.filter(v => !v.kept).sort((a, b) => Number(!!a.version.label) - Number(!!b.version.label) || a.version.at - b.version.at)
  for (const v of oldest) {
    if (size <= maxBytes) break
    size -= v.size
    drop.add(v.version)
    changed.add(v.key)
  }
  for (const key of changed) store.set(key, store.get(key)!.filter(v => !drop.has(v)))
  const files = [...store].filter(([key, versions]) => key !== keep && versions.length).sort((a, b) => a[1][0].at - b[1][0].at)
  for (const [key] of files.slice(0, Math.max(0, files.length + 1 - maxFiles))) {
    store.set(key, [])
    changed.add(key)
  }
  return [...changed]
}

export function remember(previous: Snapshot[], text: string, label: string, at = Date.now()): Snapshot[] {
  if (!label && previous[0]?.text === text) return previous
  const next = [{ at, text, label: label.slice(0, 64) }, ...previous.slice(0, 19)]
  let size = 0
  for (let i = 0; i < next.length; i++) {
    size += Buffer.byteLength(JSON.stringify(next[i])) + 1
    if (size > 500000) return i ? next.slice(0, i) : previous
  }
  return next
}
