import * as fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { resolveInside } from './paths'
import { renameHits, validName } from './rename'
import { codeOnly, declarationHead, outline } from './csharp'
import { replaceHits } from '../../editor/find'

const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
async function exists(file: string) {
  try { await fs.lstat(file); return true }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e }
}
async function source(root: string, file: string) {
  const full = await resolveInside(root, file)
  const stat = await fs.lstat(path.join(root, file))
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Unsupported file or link: ' + file)
  const bytes = await fs.readFile(full)
  const text = bytes.toString('utf8')
  if (text.includes('\0') || !Buffer.from(text).equals(bytes)) throw Error('Expected UTF-8: ' + file)
  return { text, digest: hash(bytes), full }
}

/** Whether a script that cannot be read as UTF-8 may hold the name, so the person should know. */
async function mayHold(root: string, file: string, name: string): Promise<boolean> {
  try {
    const bytes = await fs.readFile(path.join(root, file))
    return bytes.includes(name) || bytes.includes(Buffer.from(name, 'utf16le'))
  } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT' }
}

export async function planRename(root: string, paths: string[], name: string, signal?: AbortSignal) {
  const files = []
  /** Scripts left alone: another encoding, a link, or no access. */
  const skipped: string[] = []
  let total = 0, bytes = 0
  for (const file of paths) {
    signal?.throwIfAborted()
    const read = await source(root, file).catch(() => null)
    if (!read) {
      if (await mayHold(root, file, name)) skipped.push(file)
      continue
    }
    const { text, digest } = read
    if (!text.includes(name)) continue
    const lines = text.split('\n')
    const hits = renameHits(lines, name)
    if (!hits.length) continue
    const symbols = outline(lines)
    const code = codeOnly(lines)
    const serialized = new Set<number>()
    for (const s of symbols) {
      if (s.kind !== 'field' || s.name !== name) continue
      const prefix = declarationHead(code, s.line, s.col)
      if (/\b(public|SerializeField|SerializeReference)\b/.test(prefix) && !/\b(static|readonly|const|NonSerialized)\b/.test(prefix))
        serialized.add(s.line)
    }
    const type = path.basename(file) === name + '.cs' && symbols.find(s =>
      s.name === name && ['class', 'interface', 'struct', 'record', 'enum'].includes(s.kind))
    const rows = hits.map(h => ({
      id: total++, ...h, serialized: serialized.has(h.line) && symbols.some(s => s.line === h.line && s.col === h.col && s.kind === 'field'), declaration: !!type && type.line === h.line && type.col === h.col,
      before: lines[h.line - 1].slice(Math.max(0, h.col - 65), h.col),
      after: lines[h.line - 1].slice(h.col + h.length, h.col + h.length + 65).trimEnd()
    }))
    const entry = { path: file, digest, rows }
    bytes += Buffer.byteLength(JSON.stringify(entry))
    if (bytes > 800000) throw Error('Too many matches for a safe preview')
    files.push(entry)
  }
  const candidates = files.filter(f => f.rows.some(r => r.declaration))
  const file = candidates.length === 1 ? candidates[0].path : null
  const meta = file && await exists(path.join(root, file + '.meta')) ? (await source(root, file + '.meta')).digest : null
  return { token: randomUUID(), root, name, files, skipped, total, file, meta }
}

export type RenamePlan = Awaited<ReturnType<typeof planRename>>
export async function applyRename(plan: RenamePlan, next: string, selected: number[], move: boolean, preserve = false) {
  const { root, name, files, file } = plan
  if (!validName(next) || next === name || !selected.length) throw Error('Invalid rename')
  const ids = new Set(selected)
  if (ids.size !== selected.length || selected.some(id => !Number.isInteger(id) || id < 0 || id >= plan.total)) throw Error('Invalid selection')
  const changes: Change[] = []
  for (const f of files) {
    const hits = f.rows.filter(h => ids.has(h.id))
    if (!hits.length) continue
    const original = await source(root, f.path)
    if (original.digest !== f.digest) throw Error('Preview expired: ' + f.path)
    const lines = replaceHits(original.text.split('\n'), hits, next)
    if (preserve) for (const h of hits) {
      if (!h.serialized) continue
      const line = lines[h.line - 1]
      const pad = /^[ \t]*/.exec(line)![0]
      lines[h.line - 1] = pad + '[UnityEngine.Serialization.FormerlySerializedAs("' + name + '")]' +
        (original.text.includes('\r\n') ? '\r\n' : '\n') + line
    }
    const result = lines.join('\n')
    changes.push({ ...original, result, path: f.path })
  }
  const moved = move && file ? path.join(path.dirname(file), next + '.cs').replace(/\\/g, '/') : null
  if (move && (!file || !moved || !files.find(f => f.path === file)?.rows.some(h => h.declaration && ids.has(h.id))))
    throw Error('Select the type declaration to move its file')
  const moves: [string, string][] = []
  if (file && moved) {
    if (!plan.meta && /(^|\/)Assets\//i.test(file)) throw Error('Unity metadata is missing. Import the script in Unity before moving it.')
    for (const suffix of ['', '.meta']) {
      const dest = path.join(root, moved + suffix)
      if (await exists(dest)) throw Error('Already exists: ' + moved + suffix)
      const src = path.join(root, file + suffix)
      if (suffix) {
        const digest = await exists(src) ? (await source(root, file + suffix)).digest : null
        if (digest !== plan.meta) throw Error('Metadata changed since preview')
        if (!digest) continue
      }
      moves.push([src, dest])
    }
  }
  await transaction(changes, moves)
  const revert = async () => {
    const reverse: Change[] = []
    for (const c of changes) {
      const current = moved && c.path === file ? moved : c.path
      const original = await source(root, current)
      if (original.text !== c.result) throw Error('Cannot undo. Changed since rename: ' + current)
      reverse.push({ ...original, path: current, result: c.text })
    }
    if (moved && file) {
      const meta = await exists(path.join(root, moved + '.meta')) ? (await source(root, moved + '.meta')).digest : null
      if (meta !== plan.meta || await exists(path.join(root, file)) || await exists(path.join(root, file + '.meta')))
        throw Error('Cannot undo. File or metadata changed.')
    }
    await transaction(reverse, moves.map(([src, dest]) => [dest, src]))
    return moved ? file : null
  }
  return { files: changes.length, matches: ids.size, renamed: moved, failed: [] as string[], revert }
}

type Change = { path: string; text: string; full: string; digest: string; result: string }
async function transaction(changes: Change[], moves: [string, string][]) {
  const undo: (() => Promise<void>)[] = []
  try {
    for (const c of changes) {
      if (hash(await fs.readFile(c.full)) !== c.digest) throw Error('File changed: ' + c.full)
      let complete = false
      undo.push(async () => {
        if (complete && await fs.readFile(c.full, 'utf8') !== c.result) throw Error('Concurrent edit: ' + c.path)
        await fs.writeFile(c.full, c.text)
      })
      await fs.writeFile(c.full, c.result)
      complete = true
    }
    for (const [src, dest] of moves) {
      if (await exists(dest)) throw Error('Destination appeared: ' + dest)
      await fs.rename(src, dest)
      undo.push(async () => {
        if (await exists(src)) throw Error('Cannot restore over new file: ' + src)
        await fs.rename(dest, src)
      })
    }
  } catch (e) {
    const errors = []
    for (const restore of undo.reverse()) {
      try { await restore() } catch (error) { errors.push(String(error)) }
    }
    if (errors.length) throw Error(String(e) + ' • Rollback incomplete: ' + errors.join(', '))
    throw e
  }
}
