// The message the reader sends to an agent: where the code is, the code, then the question.
// Shared by the editor frame and the worker.

export type Snippet = {
  /** Project-relative path with `/`, or null when the reader could not tell the file. */
  path: string | null
  /** 1-based, inclusive. */
  startLine: number
  endLine: number
  code: string
  /** Shiki/Markdown language id for the code fence. */
  language: string
}

/** Longest snippet we send; agents get the file path to read more. */
export const MAX_SNIPPET_CHARS = 20_000

export function lineRange(s: Pick<Snippet, 'startLine' | 'endLine'>): string {
  return s.startLine === s.endLine ? `${s.startLine}` : `${s.startLine}-${s.endLine}`
}

/** A fence longer than any backtick run inside the code, so the code cannot close it. */
function fenceFor(code: string): string {
  let longest = 0
  for (const run of code.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  return '`'.repeat(Math.max(3, longest + 1))
}

export function snippetMessage(s: Snippet, question: string): string {
  const where = s.path ? `${s.path}:${lineRange(s)}` : `lines ${lineRange(s)}`
  let code = s.code.replace(/\s+$/, '')
  let note = ''
  if (code.length > MAX_SNIPPET_CHARS) {
    code = code.slice(0, MAX_SNIPPET_CHARS)
    note = '\n(truncated)'
  }
  const fence = fenceFor(code)
  const ask = question.trim()
  return `${ask ? ask + '\n\n' : ''}\`${where}\`\n${fence}${s.language}\n${code}\n${fence}${note}`
}

/** Several snippets in one message (Cursor's context chips): question first, then each block. */
export function snippetsMessage(snippets: readonly Snippet[], question: string): string {
  if (snippets.length === 1) return snippetMessage(snippets[0], question)
  const ask = question.trim()
  // Share the size limit between the blocks.
  const budget = Math.floor(MAX_SNIPPET_CHARS / Math.max(1, snippets.length)) + 200
  const blocks = snippets.map((s) => {
    const cut = s.code.length > budget ? { ...s, code: s.code.slice(0, budget) } : s
    return snippetMessage(cut, '') + (cut !== s ? '\n(truncated)' : '')
  })
  return `${ask ? ask + '\n\n' : ''}${blocks.join('\n\n')}`
}

/** Same file and overlapping or touching lines: the later snippet adds nothing new as a chip. */
export function sameSnippet(a: Pick<Snippet, 'path' | 'startLine' | 'endLine'>, b: Pick<Snippet, 'path' | 'startLine' | 'endLine'>): boolean {
  return a.path === b.path && a.startLine === b.startLine && a.endLine === b.endLine
}
