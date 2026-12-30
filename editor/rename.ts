// Rename (F2 / Shift+F6): a C# name in every script of the project, with a preview of what
// changes, and the script named after a type renamed with its .meta (Unity keeps the GUID).
import type { ReaderLocation } from '../src/protocol'
import { codeOnly, localScope, outline, wordAt } from '../src/lib/csharp'
import { validName } from '../src/lib/rename'
import { isPrivateHere } from './icons'
import type { Point } from './selection'

export const RENAME_CSS = `
  .renpop { position: fixed; z-index: 9; width: min(540px, 90vw); padding: 10px; border-radius: 8px; display: none; flex-direction: column; gap: 8px;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); box-shadow: 0 8px 24px #0006;
    font: 12px var(--orca-font-sans, system-ui); }
  .renpop.open { display: flex; animation: pop-in .1s ease-out; }
  .renpop .t { color: var(--reader-muted); }
  .renpop input[type=text] { background: var(--reader-bg); color: var(--reader-fg); border: 1px solid var(--reader-accent); border-radius: 4px;
    padding: 4px 6px; font: 13px var(--reader-font); outline: none; }
  .renpop input.bad { border-color: #f48771; }
  .renpop .files > * { flex: none; }
  .renpop .files { max-height: min(32vh, 280px); overflow: auto; display: flex; flex-direction: column; gap: 1px; color: var(--reader-muted); }
  .renpop .files span b { color: var(--reader-fg); font-weight: 500; }
  .renpop label[hidden] { display: none; }
  .renpop .files label { font: 12px var(--reader-font); white-space: pre; }
  .renpop .skipped { color: #d7a13b; max-height: 5em; overflow: auto; overflow-wrap: anywhere; }
  .renpop .skipped:empty { display: none; }
  .renpop .files ins { color: #50b885; }
  .renpop label { display: flex; align-items: center; gap: 6px; }
  .renpop .row { display: flex; justify-content: flex-end; gap: 6px; }
  .renpop button { border: 1px solid var(--reader-border); background: transparent; color: var(--reader-fg); border-radius: 5px; padding: 3px 10px; font: inherit; cursor: pointer; }
  .renpop button.go { background: var(--reader-accent); border-color: var(--reader-accent); color: #fff; }
  .renpop button:disabled { opacity: .5; cursor: default; }
`

export type RenameContext = {
  lines(): readonly string[]
  caret(): Point | null
  location(): ReaderLocation | null
  eventCount(name: string): number
  isCsharp(): boolean
  lineTop(line: number): number | null
  toast(text: string): void
  /** Edits in the reader that Orca has not saved yet. */
  dirty(): boolean

}

export function installRename(ctx: RenameContext): { open(): void } {
  const pop = document.createElement('div')
  pop.className = 'renpop'
  pop.innerHTML = `<div class="t"></div><input type="text" spellcheck="false"><div class="sum t"></div><div class="files"></div><div class="skipped"></div><label hidden><input type="checkbox" checked><span></span></label><div class="row"><button class="no" type="button">Cancel</button><button class="go" type="button">Rename</button></div>`
  document.body.append(pop)
  const title = pop.querySelector('.t') as HTMLElement
  const input = pop.querySelector('input[type=text]') as HTMLInputElement
  const sum = pop.querySelector('.sum') as HTMLElement
  const list = pop.querySelector('.files') as HTMLElement
  const skipped = pop.querySelector('.skipped') as HTMLElement
  const fileRow = pop.querySelector('label') as HTMLLabelElement
  const fileBox = fileRow.querySelector('input') as HTMLInputElement
  const preserve = document.createElement('input')
  preserve.type = 'checkbox'
  const fieldRow = document.createElement('label')
  fieldRow.append(preserve, 'Add [FormerlySerializedAs] to selected serialized fields')
  fileRow.after(fieldRow)
  const fields = new Set<number>()
  const go = pop.querySelector('.go') as HTMLButtonElement
  let name = ''
  let file: string | null = null
  let busy = false
  let token = '', generation = 0
  const selected = new Set<number>()
  let declaration = -1

  function close(): void {
    pop.classList.remove('open')
  }

  function check(): void {
    const next = input.value.trim()
    const ok = validName(next) && next !== name
    input.classList.toggle('bad', !!next && !validName(next))
    fileBox.disabled = !selected.has(declaration)
    fieldRow.hidden = ![...fields].some(i => selected.has(i))
    go.disabled = !ok || busy || !token || !selected.size
    for (const ins of Array.from(list.querySelectorAll('ins'))) ins.textContent = next
  }

  async function open(): Promise<void> {
    const loc = ctx.location()
    const at = ctx.caret()
    if (!ctx.isCsharp()) {
      ctx.toast('Rename works in C# files')
      return
    }
    if (!loc) {
      ctx.toast('This file is not in an open project')
      return
    }
    const w = at && wordAt(ctx.lines()[at.line - 1] ?? '', at.col)
    if (!w || !validName(w.word)) {
      ctx.toast('Put the caret on a name to rename')
      return
    }
    if (busy) return
    if (ctx.dirty()) return ctx.toast('Save this file first (Ctrl+S)')
    const id = ++generation
    token = ''
    fields.clear()
    preserve.checked = false
    selected.clear()
    declaration = -1
    name = w.word
    file = null
    title.textContent = `Rename ${name}`
    input.value = name
    sum.textContent = 'Counting…'
    list.replaceChildren()
    skipped.textContent = ''
    fileRow.hidden = true
    const top = ctx.lineTop(at!.line) ?? 80
    pop.style.top = `${Math.max(40, Math.min(top + 24, window.innerHeight * .65 - 220))}px`
    pop.style.left = `${Math.max(12, Math.min(80, window.innerWidth - 580))}px`
    pop.classList.add('open')
    input.focus()
    input.select()
    check()
    try {
      const p = await orca.plugin.request('rename.preview', { workspaceId: loc.workspaceId, name })
      if (!pop.classList.contains('open') || id !== generation) return
      token = p.token
      sum.textContent = p.total ? p.total + ' text matches. Check unrelated names and Unity Events. Only selected code on disk changes.' : 'No matches'
      const count = ctx.eventCount(name)
      if (count) sum.append(' ⚠ ' + count + ' Unity Event binding(s) must be updated in Unity.')
      if (p.skipped.length) skipped.textContent = `⚠ Not changed, not plain UTF-8 files: ${p.skipped.join(', ')}`
      // Start with what the name can mean: a local in its method, a private member in this file.
      const lines = ctx.lines()
      const code = codeOnly(lines)
      const symbols = outline(lines)
      const local = localScope(code, symbols, name, at!.line, w.start)
      const own = !!local || isPrivateHere(code, symbols, name, at!.line, w.start)
      const starts = (path: string, line: number, before: string) =>
        !own || (path === loc.path && (!local || (line >= local.start && line <= local.end && !/\.\s*$/.test(before))))
      const all = document.createElement('input')
      const sync = () => {
        all.checked = selected.size === p.total
        all.indeterminate = !!selected.size && !all.checked
      }
      for (const f of p.files) {
        const heading = document.createElement('b')
        heading.textContent = f.path
        list.append(heading)
        for (const h of f.rows) {
          const label = document.createElement('label')
          const box = document.createElement('input')
          box.type = 'checkbox'
          box.checked = starts(f.path, h.line, h.before)
          if (box.checked) selected.add(h.id)
          if (h.declaration && f.path === p.file) declaration = h.id
          if (h.serialized) fields.add(h.id)
          box.onchange = () => { if (box.checked) selected.add(h.id); else selected.delete(h.id); sync(); check() }
          const del = document.createElement('del')
          del.textContent = name
          label.append(box, h.line + '  ' + h.before, del, '→', document.createElement('ins'), h.after)
          list.append(label)
        }
      }
      all.type = 'checkbox'
      sync()
      all.onchange = () => {
        selected.clear()
        for (const h of p.files.flatMap(f => f.rows)) if (all.checked) selected.add(h.id)
        for (const box of Array.from(list.querySelectorAll('input'))) box.checked = all.checked
        check()
      }
      if (p.total) sum.prepend(all, ' All · ')
      check()
      file = p.file
      if (file) {
        fileRow.hidden = false
        fileBox.checked = true
        ;(fileRow.querySelector('span') as HTMLElement).textContent = `Also rename ${file.split('/').pop()} and its .meta`
      }
    } catch (error) {
      sum.textContent = (error as Error).message
    }
  }

  async function apply(): Promise<void> {
    const loc = ctx.location()
    const next = input.value.trim()
    if (go.disabled || !loc || !validName(next) || next === name || busy) return
    if (ctx.dirty()) {
      ctx.toast('Save this file first (Ctrl+S): rename changes the scripts on disk')
      return
    }
    busy = true
    check()
    try {
      const renameFile = !!file && fileBox.checked && !fileBox.disabled
      const r = await orca.plugin.request('rename.apply', { workspaceId: loc.workspaceId, name, newName: next, renameFile, token, selected: [...selected], preserve: !fieldRow.hidden && preserve.checked })
      close()
      const failed = r.failed.length ? `; could not change ${r.failed.join(', ')}` : ''
      ctx.toast(`Renamed ${name} → ${next}: ${r.matches} in ${r.files} ${r.files === 1 ? 'script' : 'scripts'}${r.renamed ? `, file ${r.renamed.split('/').pop()}` : ''}${failed}`)
      // This file moved: open it under the new name (the old tab can be closed).
      if (r.renamed && file === loc.path) {
        await orca.plugin.request('file.openAt', { workspaceId: loc.workspaceId, path: r.renamed, line: ctx.caret()?.line ?? 1 }).catch(() => undefined)
      }
    } catch (error) {
      ctx.toast(`Rename failed: ${(error as Error).message}`)
    } finally {
      busy = false
      check()
    }
  }

  pop.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.key === 'Escape') close()
  })
  input.addEventListener('input', check)
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      void apply()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })
  go.addEventListener('click', () => void apply())
  pop.querySelector('.no')!.addEventListener('click', close)
  document.addEventListener('mousedown', (e) => {
    if (pop.classList.contains('open') && !pop.contains(e.target as Node)) close()
  })
  return { open: () => void open() }
}
