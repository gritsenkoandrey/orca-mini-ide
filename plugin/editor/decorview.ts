// Draws decor.ts on the page: bracket colors as CSS highlights (the line DOM stays as it is) and
// color swatches as small inline boxes between token spans. Each can be turned off in the settings.
import { bracketLevels, colorsIn, cssOf, hexOf, RAINBOW, type ColorMatch } from './decor'
import type { Hit } from './find'

export type DecorOption = 'rainbow' | 'swatches'

export type DecorDeps = {
  lines(): readonly string[]
  /** The lines with strings and comments blanked (or the lines themselves for other languages). */
  code(): readonly string[]
  languageId(): string
  /** Brackets are colored only where strings and comments are known (C-like languages). */
  cLike(): boolean
  lineDiv(n: number): HTMLElement | null
  codeBox: HTMLElement
  highlight(name: string, hits: Hit[]): void
  enabled(option: DecorOption): boolean
  toast(text: string): void
}

export type Decor = {
  onDocument(): void
  afterRender(): void
}

const STYLE = `
  ::highlight(rb0) { color: var(--rb0); }
  ::highlight(rb1) { color: var(--rb1); }
  ::highlight(rb2) { color: var(--rb2); }
  .sw { display: inline-block; box-sizing: border-box; width: 0.8em; height: 0.8em; margin: 0 3px 0 1px; vertical-align: -0.08em;
    border: 1px solid var(--reader-border); border-radius: 2px; cursor: pointer; user-select: none; -webkit-user-select: none;
    background-image: linear-gradient(var(--sw), var(--sw)), repeating-conic-gradient(#a0a0a0 0 25%, #ffffff 0 50%);
    background-size: auto, 6px 6px; }
  .sw:hover { outline: 1px solid var(--reader-accent); }
`

/** Token spans and text of a line, as main.ts draws them (not hints, icons or swatches). */
const isToken = (n: Node) => n.nodeType === Node.TEXT_NODE || (n instanceof HTMLSpanElement && /^[ibu ]*$/.test(n.className))

/** Puts `el` before column `col` of a line, splitting the token there if needed. */
function insertAt(div: HTMLElement, col: number, el: HTMLElement): boolean {
  let seen = 0
  for (const child of Array.from(div.childNodes)) {
    if (!isToken(child)) continue
    const length = child.textContent?.length ?? 0
    if (col === seen) {
      div.insertBefore(el, child)
      return true
    }
    if (col < seen + length) {
      const at = col - seen
      if (child.nodeType === Node.TEXT_NODE) {
        const rest = (child as Text).splitText(at)
        div.insertBefore(el, rest)
      } else {
        const span = child as HTMLSpanElement
        const tail = span.cloneNode(false) as HTMLSpanElement
        const text = span.textContent ?? ''
        span.textContent = text.slice(0, at)
        tail.textContent = text.slice(at)
        div.insertBefore(tail, span.nextSibling)
        div.insertBefore(el, tail)
      }
      return true
    }
    seen += length
  }
  return false
}

export function installDecor(d: DecorDeps): Decor {
  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)

  let colors = new Map<number, ColorMatch[]>()

  function brackets(): void {
    const levels = d.enabled('rainbow') && d.cLike() ? bracketLevels(d.code()) : Array.from({ length: RAINBOW }, () => [] as Hit[])
    levels.forEach((hits, i) => d.highlight(`rb${i}`, hits))
  }

  function findColors(): void {
    colors = new Map()
    if (!d.enabled('swatches')) return
    const lines = d.lines()
    const code = d.code()
    const csharp = d.languageId() === 'csharp'
    lines.forEach((line, i) => {
      if (line.length > 2000 || !/[Cc]olor|#[0-9a-fA-F]{3}|rgb|\{r:/.test(line)) return
      const found = colorsIn(line, code[i] ?? line, csharp)
      if (found.length) colors.set(i + 1, found)
    })
  }

  function drawSwatches(): void {
    for (const el of Array.from(d.codeBox.querySelectorAll('.sw'))) el.remove()
    for (const [line, found] of colors) {
      const div = d.lineDiv(line)
      if (!div) continue
      for (const c of [...found].reverse()) {
        const sw = document.createElement('span')
        sw.className = 'sw'
        sw.style.setProperty('--sw', cssOf(c.rgba))
        sw.title = `${hexOf(c.rgba)} · click to copy`
        sw.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
          void navigator.clipboard?.writeText(hexOf(c.rgba)).then(() => d.toast(`Copied ${hexOf(c.rgba)}`))
        })
        insertAt(div, c.col, sw)
      }
    }
  }

  return {
    onDocument() {
      brackets()
      findColors()
    },
    afterRender() {
      drawSwatches()
    }
  }
}
