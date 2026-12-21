// Rename (F2 / Shift+F6): a C# name in every script of the project, with a preview of what
// changes, and the script named after a type renamed with its .meta (Unity keeps the GUID).
import type { ReaderLocation } from '../src/protocol'
import { wordAt } from '../src/lib/csharp'
import { validName } from '../src/lib/rename'
import type { Point } from './selection'

export const RENAME_CSS = `
  .renpop { position: fixed; z-index: 9; width: 340px; padding: 10px; border-radius: 8px; display: none; flex-direction: column; gap: 8px;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); box-shadow: 0 8px 24px #0006;
    font: 12px var(--orca-font-sans, system-ui); }
  .renpop.open { display: flex; animation: pop-in .1s ease-out; }
  .renpop .t { color: var(--reader-muted); }
  .renpop input[type=text] { background: var(--reader-bg); color: var(--reader-fg); border: 1px solid var(--reader-accent); border-radius: 4px;
    padding: 4px 6px; font: 13px var(--reader-font); outline: none; }
  .renpop input.bad { border-color: #f48771; }
  .renpop .files { max-height: 140px; overflow: auto; display: flex; flex-direction: column; gap: 1px; color: var(--reader-muted); }
  .renpop .files span b { color: var(--reader-fg); font-weight: 500; }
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
  isCsharp(): boolean
  lineTop(line: number): number | null
  toast(text: string): void
  /** Edits in the reader that Orca has not saved yet. */
  dirty(): boolean
  flush(): Promise<void>
}

export function installRename(ctx: RenameContext): { open(): void } {
  const pop = document.createElement('div')
  pop.className = 'renpop'
  pop.innerHTML = `<div class="t"></div><input type="text" spellcheck="false"><div class="sum t"></div><div class="files"></div><label hidden><input type="checkbox" checked><span></span></label><div class="row"><button class="no" type="button">Cancel</button><button class="go" type="button">Rename</button></div>`
  document.body.append(pop)
  const title = pop.querySelector('.t') as HTMLElement
  const input = pop.querySelector('input[type=text]') as HTMLInputElement
  const sum = pop.querySelector('.sum') as HTMLElement
  const list = pop.querySelector('.files') as HTMLElement
  const fileRow = pop.querySelector('label') as HTMLLabelElement
  const fileBox = fileRow.querySelector('input') as HTMLInputElement
  const go = pop.querySelector('.go') as HTMLButtonElement
  let name = ''
  let file: string | null = null
  let busy = false

  function close(): void {
    pop.classList.remove('open')
  }

  function check(): void {
    const next = input.value.trim()
    const ok = validName(next) && next !== name
    input.classList.toggle('bad', !!next && !validName(next))
    go.disabled = !ok || busy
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
    name = w.word
    file = null
    title.textContent = `Rename ${name}`
    input.value = name
    sum.textContent = 'Counting…'
    list.replaceChildren()
    fileRow.hidden = true
    const top = ctx.lineTop(at!.line) ?? 80
    pop.style.top = `${Math.max(40, Math.min(top + 24, window.innerHeight - 280))}px`
    pop.style.left = `${Math.max(12, Math.min(80, window.innerWidth - 360))}px`
    pop.classList.add('open')
    input.focus()
    input.select()
    check()
    try {
      const p = await orca.plugin.request('rename.preview', { workspaceId: loc.workspaceId, name })
      if (!pop.classList.contains('open') || name !== w.word) return
      sum.textContent = p.total ? `${p.total} ${p.total === 1 ? 'place' : 'places'} in ${p.files.length} ${p.files.length === 1 ? 'script' : 'scripts'} (code only; comments and strings stay)` : 'No uses found in code'
      for (const f of p.files.slice(0, 40)) {
        const row = document.createElement('span')
        const base = f.path.split('/').pop()!
        row.innerHTML = `<b></b> ×${f.count}`
        row.querySelector('b')!.textContent = base
        row.title = f.path
        list.append(row)
      }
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
    if (!loc || !validName(next) || next === name || busy) return
    await ctx.flush()
    if (ctx.dirty()) {
      ctx.toast('Save this file first (Ctrl+S): rename changes the scripts on disk')
      return
    }
    busy = true
    check()
    try {
      const renameFile = !!file && fileBox.checked
      const r = await orca.plugin.request('rename.apply', { workspaceId: loc.workspaceId, name, newName: next, renameFile })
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
