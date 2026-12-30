// "New script" in the Scripts panel: a name, a kind and a folder; the file opens when it is made.
import { atom, Button, Input, plugin, read, Row, Select, set, Stack, Text } from 'orca'
import { nameProblem, SCRIPT_KINDS, type ScriptKind } from './lib/newscript'

const shown = atom<boolean>(false)
const name = atom<string>('')
const folder = atom<string>('')
const kind = atom<ScriptKind>('new.kind', 'behaviour', { persist: 'storage' })
const problem = atom<string | null>(null)
const busy = atom<boolean>(false)

/** Opens the form with a folder to start from, or closes it. */
export function toggleNewScript(start: string): void {
  set(shown, !read(shown))
  set(problem, null)
  if (read(shown)) set(folder, start)
}

export function NewScript({ workspace, open }: { workspace(): string | null; open(path: string): void }) {
  if (!read(shown)) return null
  const wrong = read(name) ? nameProblem(read(name).trim()) : null
  async function create(): Promise<void> {
    const workspaceId = workspace()
    const clean = read(name).trim().replace(/\.cs$/i, '')
    const bad = nameProblem(clean)
    if (bad || !workspaceId || read(busy)) {
      set(problem, bad)
      return
    }
    set(busy, true)
    try {
      const { path } = await plugin.request('script.create', { workspaceId, folder: read(folder).trim(), name: clean, kind: read(kind) })
      set(shown, false)
      set(name, '')
      set(problem, null)
      open(path)
    } catch (error) {
      set(problem, (error as Error).message)
    } finally {
      set(busy, false)
    }
  }
  return (
    <Stack gap="xs">
      <Input label="Script name" placeholder="PlayerController" maxLength={120} value={read(name)} onChange={(v) => { set(name, v); set(problem, null) }} onSubmit={() => void create()} />
      <Select label="Kind" value={read(kind)} options={SCRIPT_KINDS.map((k) => ({ ...k }))} onChange={(v) => set(kind, v as ScriptKind)} />
      <Input label="Folder" placeholder="Assets/Scripts" maxLength={400} value={read(folder)} onChange={(v) => set(folder, v)} onSubmit={() => void create()} />
      {read(problem) ?? wrong ? <Text tone="danger" size="xs">{read(problem) ?? wrong ?? ''}</Text> : <Text muted size="xs">The namespace follows the scripts in the folder. Unity makes the .meta.</Text>}
      <Row gap="xs">
        <Button size="sm" icon="add" disabled={!read(name).trim() || !!wrong || read(busy)} onPress={() => void create()}>
          Create
        </Button>
        <Button size="sm" variant="ghost" onPress={() => set(shown, false)}>
          Cancel
        </Button>
      </Row>
    </Stack>
  )
}
