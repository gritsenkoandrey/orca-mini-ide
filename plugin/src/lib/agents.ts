// Chats a snippet can go to, read from `orca agent list --json`, and the send command.
// Host API 1.10 cannot message an Orca chat; the CLI can (`orca agent send`).

export type ChatTarget = {
  /** `orca_session_id:...`, what `orca agent send` takes. */
  id: string
  agent: string
  title: string
  workspace: string
  state: string
  updatedAt: number
}

type RawAgent = {
  orcaSessionId?: unknown
  kind?: unknown
  agent?: unknown
  title?: unknown
  workspace?: unknown
  state?: unknown
  updatedAt?: unknown
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Chats only (terminal agents are refused by `agent send`), newest first. */
export function parseChatList(stdout: string): ChatTarget[] {
  const answer = JSON.parse(stdout) as { ok?: boolean; result?: { agents?: RawAgent[] }; error?: { message?: string } }
  if (!answer.ok) throw new Error(answer.error?.message ?? 'orca agent list failed')
  const chats: ChatTarget[] = []
  for (const a of answer.result?.agents ?? []) {
    const id = str(a.orcaSessionId)
    if (a.kind !== 'chat' || !id) continue
    chats.push({
      id: id.startsWith('orca_session_id:') ? id : `orca_session_id:${id}`,
      agent: str(a.agent),
      title: str(a.title).replace(/\s+/g, ' ').trim().slice(0, 80),
      workspace: str(a.workspace),
      state: str(a.state),
      updatedAt: typeof a.updatedAt === 'number' ? a.updatedAt : 0
    })
  }
  return chats.sort((x, y) => y.updatedAt - x.updatedAt)
}

export function sendArgs(id: string, text: string): string[] {
  return ['agent', 'send', '--id', id, '--text', text, '--json']
}

/** null when the chat took the message, else why not. */
export function sendFailure(code: number | string | null, stdout: string, stderr: string): string | null {
  if (code === 'ENOENT') return 'orca CLI not found on PATH'
  try {
    const answer = JSON.parse(stdout) as { ok?: boolean; error?: { message?: string } }
    if (answer.ok) return null
    if (answer.error?.message) return answer.error.message.slice(0, 200)
  } catch {
    // fall through to stderr
  }
  return (stderr.trim() || `exit code ${code}`).split('\n')[0].slice(0, 200)
}

export type InstalledAgent = { id: string; name: string; isDefault: boolean }

/** Agents `orca agent launch` can start, from `orca agent installed --json`; the default first. */
export function parseInstalled(stdout: string): InstalledAgent[] {
  const answer = JSON.parse(stdout) as { ok?: boolean; result?: { agents?: { id?: unknown; name?: unknown; default?: unknown }[] }; error?: { message?: string } }
  if (!answer.ok) throw new Error(answer.error?.message ?? 'orca agent installed failed')
  const agents: InstalledAgent[] = []
  for (const a of answer.result?.agents ?? []) {
    const id = str(a.id)
    if (!/^[\w.-]{1,64}$/.test(id)) continue
    agents.push({ id, name: str(a.name) || id, isDefault: a.default === true })
  }
  return agents.sort((x, y) => Number(y.isDefault) - Number(x.isDefault))
}

/** A new chat with `agent` in the workspace at `root`, opened in front, with the message as its first prompt. */
export function launchArgs(agent: string, root: string, prompt: string): string[] {
  return ['agent', 'launch', '--agent', agent, '--worktree', `path:${root}`, '--surface', 'chat', '--prompt', prompt, '--focus', '--json']
}
