// File name search: in memory, case-insensitive. Pure, used by the panel.

/** A query that holds a slash matches the relative path; otherwise only the file name. */
export function normalizeQuery(query: string): { text: string; byPath: boolean } {
  const text = query.trim().replace(/\\/g, '/').toLowerCase()
  return { text, byPath: text.includes('/') }
}

export function matchesName(path: string, query: { text: string; byPath: boolean }): boolean {
  if (!query.text) return true
  const lower = path.toLowerCase()
  const target = query.byPath ? lower : lower.slice(lower.lastIndexOf('/') + 1)
  return target.includes(query.text)
}

/** The files whose name (or path, for a query with a slash) contains the query. */
export function filterByName(files: readonly string[], query: string): string[] {
  const q = normalizeQuery(query)
  if (!q.text) return [...files]
  return files.filter((f) => matchesName(f, q))
}
