// The autocomplete popup at the caret: opens while a word is typed (or on Ctrl+Space), ↑/↓ pick,
// Enter or Tab accepts, Esc closes. Candidates come from src/lib/completion.ts.
import { complete, type Completion } from '../src/lib/completion'
import type { Template } from '../src/lib/templates'
import { svg, type IconName } from './icons'

export const COMPLETE_CSS = `
  .cmp { position: fixed; z-index: 9; min-width: 220px; max-width: 420px; max-height: 240px; overflow: auto; display: none; padding: 3px;
    background: var(--reader-pop); border: 1px solid var(--reader-border); border-radius: 6px; box-shadow: 0 6px 18px #0005;
    font: var(--reader-size) var(--reader-font); }
  .cmp.open { display: block; }
  .cmp div { display: flex; align-items: center; gap: 6px; padding: 1px 6px; border-radius: 4px; white-space: nowrap; cursor: pointer; }
  .cmp div.on { background: var(--reader-sel); }
  .cmp .k { width: 14px; display: inline-flex; color: var(--reader-muted); flex: none; }
  .cmp .k.template { color: #e0a23c; } .cmp .k.message { color: #4ec9b0; } .cmp .k.type { color: #c191ff; } .cmp .k.api { color: #dcdcaa; } .cmp .k.word { color: #9cdcfe; }
  .cmp b { color: var(--reader-accent); font-weight: 600; }
  .cmp .d { color: var(--reader-muted); margin-left: auto; padding-left: 12px; font-size: .9em; }
`

const KIND_ICON: Record<Completion['kind'], IconName> = { template: 'edit', message: 'zap', type: 'cube', api: 'dot', word: 'refs', keyword: 'structure' }

export type CompleteContext = {
  /** The caret in window coordinates. */
  caretRect(): { left: number; top: number; height: number } | null
  /** The word before the caret and whether `void ` stands before it. */
  prefix(): { word: string; afterVoid: boolean } | null
  words(): readonly string[]
  types(): Iterable<string>
  /** The code templates that fit where the word starts. */
  templates(word: string): readonly Template[]
  accept(item: Completion, prefix: string): void
}

export function installComplete(ctx: CompleteContext): { update(force?: boolean): void; close(): void; isOpen(): boolean; onKey(e: KeyboardEvent): boolean } {
  const pop = document.createElement('div')
  pop.className = 'cmp'
  document.body.append(pop)
  let items: Completion[] = []
  let active = 0
  let current = ''

  function close(): void {
    pop.classList.remove('open')
    items = []
  }

  function draw(): void {
    pop.replaceChildren()
    items.forEach((item, i) => {
      const row = document.createElement('div')
      row.className = i === active ? 'on' : ''
      const k = document.createElement('span')
      k.className = `k ${item.kind}`
      k.innerHTML = svg(KIND_ICON[item.kind], 12)
      const label = document.createElement('span')
      const n = item.label.toLowerCase().startsWith(current.toLowerCase()) ? current.length : 0
      const strong = document.createElement('b')
      strong.textContent = item.label.slice(0, n)
      label.append(strong, item.label.slice(n))
      row.append(k, label)
      if (item.detail || item.kind !== 'word') {
        const d = document.createElement('span')
        d.className = 'd'
        d.textContent = item.detail ?? item.kind
        row.append(d)
      }
      row.addEventListener('mousedown', (e) => {
        e.preventDefault()
        active = i
        accept()
      })
      pop.append(row)
    })
    ;(pop.children[active] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
  }

  function update(force = false): void {
    const p = ctx.prefix()
    if (!p || (!force && p.word.length < 2)) {
      close()
      return
    }
    current = p.word
    items = complete(p.word, { words: ctx.words(), types: ctx.types(), templates: ctx.templates(p.word) }, p.afterVoid)
    if (!items.length) {
      close()
      return
    }
    active = 0
    const at = ctx.caretRect()
    if (!at) {
      close()
      return
    }
    draw()
    pop.classList.add('open')
    const below = at.top + at.height + 2
    const height = pop.offsetHeight
    pop.style.top = `${below + height > window.innerHeight - 30 ? Math.max(4, at.top - height - 2) : below}px`
    pop.style.left = `${Math.max(4, Math.min(at.left - 22, window.innerWidth - pop.offsetWidth - 8))}px`
  }

  function accept(): void {
    const item = items[active]
    const word = current
    close()
    if (item) ctx.accept(item, word)
  }

  function onKey(e: KeyboardEvent): boolean {
    if (!pop.classList.contains('open')) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
      draw()
      return true
    }
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      active = Math.max(0, Math.min(items.length - 1, active + (e.key === 'PageDown' ? 8 : -8)))
      draw()
      return true
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      accept()
      return true
    }
    if (e.key === 'Escape') {
      close()
      return true
    }
    return false
  }

  document.addEventListener('mousedown', (e) => {
    if (!pop.contains(e.target as Node)) close()
  })
  return { update, close, isOpen: () => pop.classList.contains('open'), onKey }
}
