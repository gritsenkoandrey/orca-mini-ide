// Rider-style matching for "go to": the query's letters in order, with capitals and word starts
// ("PlCo" → PlayerController, "pc" → PlayerController, "move" → Mover.cs) scoring higher.

/** Positions in `name` where a word starts: the first letter, capitals after lower case, after _ . - / space, digits. */
function starts(name: string): boolean[] {
  return Array.from(name, (c, i) => {
    if (i === 0) return true
    const prev = name[i - 1]
    if (/[_.\-/\s]/.test(prev)) return true
    if (/[A-Z]/.test(c) && /[a-z0-9]/.test(prev)) return true
    return /[0-9]/.test(c) && !/[0-9]/.test(prev)
  })
}

/** A score above 0 when every query character appears in order; higher is better. Null: no match. */
export function fuzzyScore(query: string, name: string): number | null {
  const q = query.replace(/\s+/g, '')
  if (!q) return 0
  const lower = name.toLowerCase()
  const ql = q.toLowerCase()
  // Exact and prefix matches first.
  if (lower === ql) return 1000
  if (lower.startsWith(ql)) return 800 - name.length
  const wordStart = starts(name)
  let score = 0
  let at = 0
  let run = 0
  for (let i = 0; i < q.length; i++) {
    const c = ql[i]
    const upper = q[i] !== c // the person typed a capital: prefer a word start
    // Next occurrence, preferring a word start when the query letter is a capital or begins the query.
    let found = -1
    for (let j = at; j < lower.length; j++) {
      if (lower[j] !== c) continue
      if (found === -1) found = j
      if (wordStart[j] && (upper || i === 0 || j > at)) {
        found = j
        break
      }
    }
    if (found === -1) return null
    if (wordStart[found]) score += 30
    if (found === at && i > 0) {
      run++
      score += 10 * run
    } else run = 0
    if (upper && !wordStart[found]) score -= 15
    at = found + 1
  }
  if (lower.includes(ql)) score += 100
  return Math.max(1, score - Math.floor(name.length / 4))
}

export type Ranked<T> = { item: T; score: number }

/** Items whose key matches, best first; ties keep the input order. At most `limit`. */
export function rank<T>(query: string, items: readonly T[], key: (item: T) => string, limit = 100): Ranked<T>[] {
  const out: Ranked<T>[] = []
  items.forEach((item) => {
    const score = fuzzyScore(query, key(item))
    if (score !== null) out.push({ item, score })
  })
  return out.sort((a, b) => b.score - a.score).slice(0, limit)
}

/**
 * Positions in `text` to highlight for `query`: a contiguous match if there is one, else the
 * letters picked hump-first (`PlCo` → P, l, C, o in PlayerController). Empty when nothing fits.
 */
export function matchedIndices(query: string, text: string): number[] {
  const q = query.trim()
  if (!q) return []
  const at = text.toLowerCase().indexOf(q.toLowerCase())
  if (at >= 0) return Array.from({ length: q.length }, (_, i) => at + i)
  const hump = (i: number) => i === 0 || /[A-Z]/.test(text[i]) || !/[A-Za-z0-9]/.test(text[i - 1])
  const out: number[] = []
  let pos = 0
  for (let k = 0; k < q.length; k++) {
    const c = q[k].toLowerCase()
    // A capital in the query, or the first letter, prefers the start of a word.
    let found = -1
    if (k === 0 || q[k] !== c) {
      for (let i = pos; i < text.length; i++) if (text[i].toLowerCase() === c && hump(i)) { found = i; break }
    }
    if (found < 0) for (let i = pos; i < text.length; i++) if (text[i].toLowerCase() === c) { found = i; break }
    if (found < 0) return []
    out.push(found)
    pos = found + 1
  }
  return out
}
