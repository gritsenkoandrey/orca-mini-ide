// The person's own requests to an agent, in Quick Actions: one per line, `Title = request`.
export type AiAction = { title: string; prompt: string }

export const DEFAULT_AI_ACTIONS = `Explain = Explain this code
Review = Review this code for bugs
Refactor = Suggest a refactoring`
export const AI_ACTIONS_MAX = 8000

/** Lines without `=` are both the title and the request; empty ones and # comments are skipped. */
export function parseAiActions(text: string): AiAction[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 20).map((line) => {
    const at = line.indexOf('=')
    const prompt = (at < 0 ? line : line.slice(at + 1)).trim()
    return { title: ((at < 0 ? '' : line.slice(0, at).trim()) || prompt).slice(0, 60), prompt }
  }).filter((a) => a.prompt)
}

/** Fills {name}, {file} and {lines}; other braces stay as typed. */
export function fillPrompt(prompt: string, values: { name: string; file: string; lines: string }): string {
  return prompt.replace(/\{(name|file|lines)\}/g, (_, key: 'name' | 'file' | 'lines') => values[key])
}
