// Identifies a file by its text. Orca gives a custom editor the document but never its path, so
// the reader sends this fingerprint and the worker finds the project file with the same text.
// Shared by the editor frame and the worker: no Node or DOM APIs here.

export type Fingerprint = {
  /** FNV-1a 32-bit hash of the normalized text, as 8 hex digits. */
  hash: string
  /** Length of the normalized text in UTF-16 code units. */
  length: number
}

/** Line endings become `\n` and a leading BOM goes, so the disk file and the document agree. */
export function normalizeText(text: string): string {
  const unbommed = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  return unbommed.indexOf('\r') === -1 ? unbommed : unbommed.replace(/\r\n?/g, '\n')
}

export function fingerprint(text: string): Fingerprint {
  const normal = normalizeText(text)
  let h = 0x811c9dc5
  for (let i = 0; i < normal.length; i++) {
    h ^= normal.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return { hash: (h >>> 0).toString(16).padStart(8, '0'), length: normal.length }
}

export function sameFingerprint(a: Fingerprint, b: Fingerprint): boolean {
  return a.hash === b.hash && a.length === b.length
}
