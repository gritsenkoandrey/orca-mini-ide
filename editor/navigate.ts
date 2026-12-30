// Getting around in the reader, Rider-style but without a compiler: find in file (Ctrl+F),
// highlighting a word's other mentions, the file's structure (Ctrl+F12), go to declaration
// (F12, Ctrl+click) and Git change marks in the gutter.
import { braceFolds, codeOnly, declarationsOf, indentFolds, docAbove, foldRanges, isTypePosition, outline, signatureAt, wordAt, type CsSymbol, type Fold, type SymbolKind } from '../src/lib/csharp'
import type { Declaration, ReaderLocation, ReaderMarks } from '../src/protocol'
import type { HierMark, HierTarget } from '../src/lib/hierarchy'
import { memberEnds, mentions, UNITY_MESSAGES, VISION_KINDS } from '../src/lib/vision'
import { findAll, indentLevels, indentUnit, matchBracket, nearest, replaceHits, type Hit } from './find'
import { matchedIndices, rank } from '../src/lib/fuzzy'
import { languageOfPath, type Language } from '../src/lib/languages'
import { diffLines, hunkAt, marksOf, type Hunk } from '../src/lib/diff'
import type { Binding } from '../src/lib/inspector'
import { usesSummary, type Problem, type UnityUse } from '../src/lib/unity'
import { declarationBlock } from '../src/lib/csharp'
import { accessOf, isPrivateHere, fileIcon, iconEl, svg, symbolIcon, type Access, type IconName } from './icons'
import type { Point } from './selection'
import { installDecor, type DecorOption } from './decorview'

export type ReaderContext = {
  lines(): readonly string[]
  /** The file's language: declarations, hierarchy and hints work in C# only. */
  language(): Language
  location(): ReaderLocation | null
  scrollBox: HTMLElement
  codeBox: HTMLElement
  lineDiv(n: number): HTMLElement | null
  /** Whether hints above types and members are on. */
  visionEnabled(): boolean
  /** Bracket colors and color swatches: each has a setting. */
  decorEnabled(option: DecorOption): boolean
  /** Makes a line current and scrolls it into the upper third, with a flash. */
  reveal(line: number): void
  setCurrent(line: number): void
  pointOf(node: Node, offset: number): Point | null
  toast(text: string): void
  /** Code colored in the current theme; the file's language unless `language` (a Shiki id) says. */
  colorize(code: string, language?: string): DocumentFragment
  /** Where navigation puts its header buttons and status bar items. */
  headerSlot: HTMLElement
  statusSlot: HTMLElement
  /** Adds lines `from`–`to` to the chat card with `question` filled in, and opens it. */
  askAgent(from: number, to: number, question: string): void
  /** Replaces lines `from`–`to` (to = from − 1 inserts) in the document; false when refused. */
  replaceLines(from: number, to: number, lines: readonly string[]): Promise<boolean>
  /** The whole text as new lines, with the caret at `caret`; false when the file is read-only. */
  edit(lines: string[], caret: Point): boolean
}

export type Navigation = {
  /** After the code was drawn again: highlights and marks point at new nodes. */
  afterRender(): void
  /** A new document text. */
  onDocument(): void
  /** The worker told which file this is. */
  onLocation(): void
  /** Handles a key; true when it was ours. */
  onKey(e: KeyboardEvent): boolean
  /** Opens any fold hiding `line`. */
  unfoldAt(line: number): void
  /** Opens "go to anything". */
  goTo(): void
  /** Opens "find in project" (Ctrl+Shift+F). */
  searchProject(): void
  /** Opens "go to line" (Ctrl+G). */
  goToLine(): void
  eventCount(name: string): number
  /** Blocks of the file as it is now. */
  folds(): readonly Fold[]
  /** The class and members around a line, outermost first. */
  scopeAt(line: number): CsSymbol[]
  /** Where the person last clicked or jumped. */
  caret(): Point | null
  setCaret(p: Point): void
}

const KIND_GLYPH: Record<SymbolKind, [string, string]> = {
  namespace: ['{}', 'var(--reader-muted)'],
  class: ['C', '#C191FF'],
  struct: ['S', '#C191FF'],
  interface: ['I', '#C191FF'],
  enum: ['E', '#C191FF'],
  record: ['R', '#C191FF'],
  method: ['m', '#56A8F5'],
  constructor: ['c', '#56A8F5'],
  property: ['p', '#C77DBB'],
  field: ['f', '#C77DBB'],
  event: ['e', '#CF8E6D'],
  enumMember: ['v', '#C77DBB']
}
const TYPE_KINDS = new Set<SymbolKind>(['class', 'struct', 'interface', 'enum', 'record'])

export const NAVIGATION_CSS = `
  ::highlight(mini-find) { background-color: var(--reader-find); }
  ::highlight(mini-find-cur) { background-color: var(--reader-find-cur); }
  ::highlight(mini-usage) { background-color: var(--reader-usage); }
  ::highlight(mini-link) { text-decoration: underline; color: var(--reader-accent); }
  #code.linking { cursor: pointer; }
  .cv { display: block; white-space: pre; padding-left: var(--code-left); user-select: none; -webkit-user-select: none;
    color: var(--reader-muted); font: 11px/1.7 var(--orca-font-sans, system-ui); opacity: .85; }
  .cv .pad { font-family: var(--reader-font); font-size: var(--reader-size); line-height: 1; visibility: hidden; }
  .cv .part { display: inline-flex; align-items: center; gap: 4px; vertical-align: top; }
  .cv .part + .part { margin-left: 14px; }
  .cv .part .ic { opacity: .8; }
  .cv .av { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; border-radius: 50%;
    font: bold 7.5px/1 var(--orca-font-sans, system-ui); color: #fff; }
  .cv .link { cursor: pointer; }
  .cv .link:hover { color: var(--reader-accent); text-decoration: underline; }
  .cv .dot { color: var(--mark-mod); }
  .ln::after { content: ''; position: absolute; left: calc(var(--gutter) + 11px); top: 0; bottom: 0; width: 3px; }
  .ln.hidden, .cv.hidden { display: none; }
  .ln.foldable { background-repeat: no-repeat; background-size: 10px 10px; background-position: calc(var(--gutter) + 17px) center; }
  #code.gutter-hover .ln.foldable { background-image: var(--fold-open); }
  .ln.foldable.folded, #code.gutter-hover .ln.foldable.folded { background-image: var(--fold-closed); }
  .fold-ph { display: inline-block; margin-left: 6px; padding: 0 5px; border-radius: 4px; line-height: 1.25; cursor: pointer;
    user-select: none; -webkit-user-select: none; background: var(--reader-usage); color: var(--reader-muted); font: 11px var(--orca-font-sans, system-ui); }
  .fold-ph:hover { color: var(--reader-fg); }
  .sticky { position: sticky; top: 0; left: 0; height: 0; z-index: 4; }
  .sticky .in { position: absolute; top: 0; left: 0; background: var(--reader-bg); box-shadow: 0 4px 6px -4px rgba(0,0,0,.55);
    font-family: var(--reader-font); font-size: var(--reader-size); line-height: var(--reader-lh); color: var(--reader-fg); }
  .sticky .in:empty { display: none; }
  .sticky .ln { cursor: pointer; overflow: hidden; }
  .sticky .ln:hover { background: var(--reader-cur); }
  .ig { position: absolute; left: var(--code-left); top: 0; bottom: 0; pointer-events: none;
    background-image: repeating-linear-gradient(to right, var(--reader-guide) 0 1px, transparent 1px 4ch); }
  ::highlight(mini-bracket) { background-color: var(--reader-bracket); }
  .hier { position: absolute; left: calc(var(--gutter) + 29px); top: 0; bottom: 0; width: 13px; display: flex; align-items: center; justify-content: center;
    cursor: pointer; user-select: none; -webkit-user-select: none; font: bold 11px var(--orca-font-sans, system-ui); }
  .hier::before { content: attr(data-g); }
  .hier.up { color: #5fb865; } .hier.down { color: #4a9eda; } .hier.both { color: #c191ff; }
  .hier:hover { filter: brightness(1.3); }
  .ruler { position: fixed; z-index: 3; pointer-events: none; }
  .ruler i { position: absolute; display: block; min-height: 2px; }
  .ruler .add { left: 0; width: 3px; background: var(--mark-add); }
  .ruler .mod { left: 0; width: 3px; background: var(--mark-mod); }
  .ruler .del { left: 0; width: 3px; background: var(--mark-del); }
  .ruler .scope { right: 0; width: 3px; background: var(--reader-accent); opacity: .45; }
  .ruler .hit { left: 3px; right: 3px; background: var(--reader-find-cur); }
  .ruler .cur { left: 0; right: 0; height: 2px; background: var(--reader-fg); opacity: .6; }
  @keyframes drop-in { from { opacity: 0; transform: translate(-50%, -6px); } to { opacity: 1; transform: translate(-50%, 0); } }
  @keyframes spin { to { transform: rotate(360deg); } }
  .quick { position: fixed; z-index: 8; display: none; max-width: min(640px, 90vw); padding: 8px 10px; border-radius: 8px;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); box-shadow: 0 6px 20px rgba(0,0,0,.4);
    font: 12px var(--orca-font-sans, system-ui); pointer-events: none; }
  .quick.open { display: block; animation: pop-in .1s ease-out; }
  .quick .sig { display: flex; gap: 6px; align-items: flex-start; }
  .quick .sig .sym { margin-top: 1px; }
  .quick .sig { font-family: var(--reader-font); font-size: calc(var(--reader-size) - 1px); white-space: pre-wrap; overflow-wrap: anywhere; }
  .quick .doc { margin-top: 6px; line-height: 1.45; }
  .quick .where { margin-top: 6px; color: var(--reader-muted); font-size: 11px; }
  .diffpop { position: fixed; z-index: 8; display: none; max-width: min(720px, 92vw); max-height: 50vh; overflow: auto; border-radius: 6px;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); box-shadow: 0 6px 20px rgba(0,0,0,.4);
    font: 12px var(--orca-font-sans, system-ui); }
  .diffpop.open { display: block; animation: pop-in .1s ease-out; }
  .diffpop .head { padding: 5px 10px; color: var(--reader-muted); border-bottom: 1px solid var(--reader-border); font-size: 11px; position: sticky; top: 0; background: var(--reader-pop); }
  .diffpop pre { margin: 0; padding: 4px 0; font-family: var(--reader-font); font-size: calc(var(--reader-size) - 1px); }
  .diffpop .old { display: block; padding: 0 10px; background: rgba(240, 80, 80, .16); white-space: pre; }
  .diffpop .new { display: block; padding: 0 10px; background: rgba(90, 200, 110, .14); white-space: pre; }
  .diffpop .none { padding: 6px 10px; color: var(--reader-muted); }
  .hb { position: relative; }
  .hb .badge { position: absolute; top: 1px; right: 0; min-width: 12px; height: 12px; padding: 0 3px; box-sizing: border-box; border-radius: 6px;
    font: bold 8.5px/12px var(--orca-font-sans, system-ui); text-align: center; color: #fff; background: var(--reader-accent); pointer-events: none; }
  .hb .badge.err { background: #e5534b; }
  .hb[hidden] { display: none; }
  .ln.p-err { background-color: rgba(229, 83, 75, .09); }
  .ln.p-warn { background-color: rgba(214, 178, 58, .07); }
  ::highlight(mini-err) { text-decoration: underline wavy #e5534b; text-decoration-skip-ink: none; }
  ::highlight(mini-warn) { text-decoration: underline wavy #d6b23a; text-decoration-skip-ink: none; }
  .lens { display: inline-flex; align-items: center; gap: 4px; margin-left: 18px; padding: 0 6px; border-radius: 4px; vertical-align: top; cursor: pointer;
    user-select: none; -webkit-user-select: none; font: 11.5px var(--orca-font-sans, system-ui); line-height: inherit; white-space: nowrap; }
  .lens.err { color: #f07b74; background: rgba(229, 83, 75, .12); }
  .lens.warn { color: #d6b23a; background: rgba(214, 178, 58, .1); }
  .lens:hover { filter: brightness(1.2); }
  .probpop { position: fixed; z-index: 8; display: none; max-width: min(620px, 92vw); border-radius: 8px; padding: 8px 10px;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); box-shadow: 0 8px 24px rgba(0,0,0,.45); font: 12px var(--orca-font-sans, system-ui); }
  .probpop.open { display: block; animation: pop-in .1s ease-out; }
  .probpop .msg { display: flex; gap: 6px; align-items: flex-start; margin-bottom: 6px; line-height: 1.45; }
  .probpop .msg .ic { margin-top: 2px; }
  .probpop .msg .where { color: var(--reader-muted); }
  .probpop .acts { display: flex; gap: 6px; justify-content: flex-end; }
  .probpop button, .difftool button { display: inline-flex; align-items: center; gap: 5px; font: 12px var(--orca-font-sans, system-ui); padding: 3px 9px; border-radius: 6px;
    border: 1px solid var(--reader-border); background: transparent; color: var(--reader-fg); cursor: pointer; }
  .probpop button.primary { background: var(--reader-accent); border-color: var(--reader-accent); color: #fff; }
  .probpop button:hover, .difftool button:hover { filter: brightness(1.15); }
  .sev-error .ic, .ic.sev-error, .ic.sev-exception { color: #e5534b; }
  .ic.sev-warning { color: #d6b23a; }
  .ln.d-add { background-color: rgba(90, 200, 110, .13); }
  .ln.d-mod { background-color: rgba(70, 130, 220, .14); }
  .dl { display: block; white-space: pre; padding-left: var(--code-left); padding-right: 24px; min-height: var(--reader-lh); position: relative;
    background: rgba(229, 83, 75, .13); opacity: .85; user-select: none; -webkit-user-select: none; }
  .dl::before { content: '−'; position: absolute; left: calc(var(--gutter) + 30px); color: #e5534b; }
  .difftool { position: fixed; top: 38px; right: 18px; z-index: 6; display: none; align-items: center; gap: 4px; padding: 4px 4px 4px 10px;
    background: var(--reader-pop); border: 1px solid var(--reader-border); border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.35); color: var(--reader-fg);
    font: 12px var(--orca-font-sans, system-ui); }
  .difftool.open { display: flex; animation: pop-in .1s ease-out; }
  .difftool .t { color: var(--reader-muted); margin-right: 4px; white-space: nowrap; }
  .difftool button.ib2 { padding: 3px 5px; border-color: transparent; color: var(--reader-muted); }
  .find.open ~ .difftool.open { top: 74px; }
  .ruler .err { left: 3px; right: 3px; background: #e5534b; }
  .ruler .warn { left: 3px; right: 3px; background: #d6b23a; }
  .stp { display: inline-flex; align-items: center; gap: 3px; margin-right: 6px; }
  .ln.g-add::after { background: var(--mark-add); }
  .ln.g-mod::after { background: var(--mark-mod); }
  .ln.g-del::after, .ln.g-del-top::after { width: 0; height: 0; top: auto; bottom: -4px; border: 4px solid transparent; border-left: 6px solid var(--mark-del); }
  .ln.g-del-top::after { top: -4px; bottom: auto; }
  .find { position: fixed; top: 38px; right: 18px; z-index: 6; display: none; align-items: center; gap: 2px; padding: 4px;
    background: var(--reader-pop); border: 1px solid var(--reader-border); border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.35); color: var(--reader-fg); }
  .find.open { display: flex; animation: pop-in .1s ease-out; }
  .find input { width: 220px; background: var(--reader-bg); color: var(--reader-fg); border: 1px solid var(--reader-border); border-radius: 4px; padding: 3px 6px; font: 12px var(--orca-font-sans, system-ui); }
  .find input:focus { outline: 1px solid var(--reader-accent); }
  .find button { display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 22px; background: transparent; color: var(--reader-muted);
    border: 1px solid transparent; border-radius: 5px; padding: 0 4px; cursor: pointer; font: 600 11px var(--orca-font-sans, system-ui); }
  .find button:hover { background: var(--reader-hover); color: var(--reader-fg); }
  .find button.on { background: var(--reader-sel); border-color: var(--reader-accent); }
  .find { flex-wrap: wrap; max-width: 470px; }
  .find .more svg { transition: transform .12s; transform: rotate(-90deg); }
  .find.replace .more svg { transform: none; }
  .find .rrow { display: none; flex-basis: 100%; align-items: center; gap: 2px; padding-left: 26px; }
  .find.replace .rrow { display: flex; }
  .find .rrow button { font: 11px var(--orca-font-sans, system-ui); padding: 0 6px; }
  .find .count { min-width: 70px; text-align: center; color: var(--reader-muted); font-size: 11px; }
  .picker { position: fixed; top: 38px; left: 50%; transform: translateX(-50%); width: min(640px, 92vw); z-index: 7; display: none; flex-direction: column;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); border-radius: 10px; box-shadow: 0 12px 36px rgba(0,0,0,.5); overflow: hidden; }
  .peekpop { position: fixed; z-index: 8; left: 48px; right: 24px; display: none; flex-direction: column; border-radius: 8px; overflow: hidden; outline: none;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-accent); box-shadow: 0 8px 24px #0006; }
  .peekpop.open { display: flex; }
  .peekpop .head { display: flex; align-items: center; gap: 6px; padding: 4px 8px 4px 12px; font: 11px var(--orca-font-sans, system-ui); color: var(--reader-muted); border-bottom: 1px solid var(--reader-border); }
  .peekpop .where { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--reader-fg); }
  .peekpop button { display: inline-flex; border: 0; border-radius: 5px; background: transparent; color: inherit; font: inherit; padding: 3px 6px; cursor: pointer; }
  .peekpop button:hover { background: var(--reader-sel); color: var(--reader-fg); }
  .peekpop pre { margin: 0; display: flex; max-height: min(46vh, 380px); overflow: auto; background: var(--reader-bg); font-family: var(--reader-font); font-size: var(--reader-size); line-height: 1.5; user-select: text; }
  .peekpop .nums { flex: none; position: sticky; left: 0; padding: 6px 10px; text-align: right; color: var(--reader-ln); background: var(--reader-bg); white-space: pre; user-select: none; }
  .peekpop code { padding: 6px 12px 6px 0; font: inherit; white-space: pre; }
  .picker.open { display: flex; animation: drop-in .12s ease-out; }
  .picker .title { padding: 8px 12px 2px; color: var(--reader-muted); font-size: 11px; display: flex; align-items: center; gap: 6px; }
  .picker.busy .title::after { content: ''; width: 9px; height: 9px; border: 2px solid var(--reader-muted); border-top-color: transparent; border-radius: 50%; animation: spin .7s linear infinite; }
  .picker input { margin: 6px 10px 6px; background: var(--reader-bg); color: var(--reader-fg); border: 1px solid var(--reader-border); border-radius: 6px; padding: 6px 8px; font: 13px var(--orca-font-sans, system-ui); }
  .picker .foot { display: flex; align-items: center; gap: 4px; padding: 5px 12px; border-top: 1px solid var(--reader-border); color: var(--reader-muted); font-size: 11px; }
  .picker .foot kbd { margin-left: 6px; }
  .picker .foot kbd + kbd { margin-left: 0; }
  .picker .name mark { background: none; color: var(--reader-accent); font-weight: 700; }
  .picker input:focus { outline: 1px solid var(--reader-accent); }
  .picker ul { list-style: none; margin: 0; padding: 0 0 6px; max-height: 60vh; overflow: auto; }
  .picker ul { padding: 0 4px 6px; }
  .picker li { display: flex; align-items: center; gap: 7px; padding: 3px 8px; cursor: pointer; white-space: nowrap; border-radius: 5px; }
  .picker li:hover { background: var(--reader-hover); }
  .picker li.active { background: var(--reader-sel); }
  .picker .name { font-family: var(--reader-font); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .picker li.file { margin-top: 4px; }
  .picker li.file .name { font-family: var(--orca-font-sans, system-ui); font-weight: 600; }
  .picker .line { flex: none; color: var(--reader-muted); font-size: 11px; min-width: 32px; text-align: right; }
  .picker .detail { color: var(--reader-muted); overflow: hidden; text-overflow: ellipsis; min-width: 0; font-size: 11px; }
  .picker .empty { padding: 6px 10px 10px; color: var(--reader-muted); white-space: normal; }
  .picker .empty:hover { background: none; }
`

type PickerItem = {
  label: string
  detail?: string
  kind?: SymbolKind
  glyph?: [string, string]
  depth?: number
  /** What the filter matches; the label by default. */
  filter?: string
  /** The label is code: colored, with `line` in front. */
  code?: boolean
  line?: number
  file?: boolean
  access?: Access
  /** For files: the icon follows the extension; for code lines: the coloring. */
  path?: string
  severity?: Problem['severity']
  run(): void
}
type Match = { path: string; line: number; column: number; preview: string }
const FILE_GLYPH: [string, string] = ['#', '#8b8e96']

export function installNavigation(ctx: ReaderContext): Navigation {
  const isCsharp = () => ctx.language().id === 'csharp'
  // The CSS Custom Highlight API (Chromium 105+): ranges styled without touching the DOM.
  type Registry = { set(name: string, h: Highlight): void; delete(name: string): void }
  const registry = (globalThis as unknown as { CSS?: { highlights?: Registry } }).CSS?.highlights
  let symbols: CsSymbol[] = []
  let code: string[] = []
  let marks: ReaderMarks | null = null
  let marksTimer: ReturnType<typeof setTimeout> | undefined
  let caret: Point | null = null
  /** Places in a file outside any project; the worker keeps the others. */
  const back: number[] = []
  let folds: Fold[] = []
  const folded = new Set<number>()
  let firstDocument = true
  type VisionItem = { line: number; parts: { text: string; title?: string; usages?: string; icon?: IconName; avatar?: string; unity?: boolean; bindings?: Binding[] }[] }
  let vision: VisionItem[] = []
  let visionTimer: ReturnType<typeof setTimeout> | undefined
  let visionToken = 0

  // ------------------------------------------------------------ highlights

  function domPoint(div: HTMLElement, col: number): [Node, number] | null {
    const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT)
    let seen = 0
    let node: Node | null
    let last: Node | null = null
    while ((node = walker.nextNode())) {
      const length = node.textContent?.length ?? 0
      if (seen + length >= col) return [node, col - seen]
      seen += length
      last = node
    }
    return last ? [last, last.textContent?.length ?? 0] : null
  }

  function rangeOf(hit: Hit): Range | null {
    const div = ctx.lineDiv(hit.line)
    if (!div) return null
    const start = domPoint(div, hit.col)
    const end = domPoint(div, hit.col + hit.length)
    if (!start || !end) return null
    const range = document.createRange()
    range.setStart(start[0], start[1])
    range.setEnd(end[0], end[1])
    return range
  }

  const shown: Record<string, Hit[]> = {}
  function highlight(name: string, hits: Hit[]): void {
    shown[name] = hits
    if (!registry) return
    if (!hits.length) {
      registry.delete(name)
      return
    }
    const ranges = hits.map(rangeOf).filter((r): r is Range => r !== null)
    registry.set(name, new Highlight(...ranges))
  }

  function highlightAndRuler(name: string, hits: Hit[]): void {
    highlight(name, hits)
    scheduleRuler()
  }

  const decor = installDecor({
    lines: () => ctx.lines(),
    code: () => code,
    languageId: () => ctx.language().id,
    cLike: () => ctx.language().cLike,
    lineDiv: (n) => ctx.lineDiv(n),
    codeBox: ctx.codeBox,
    highlight,
    enabled: (option) => ctx.decorEnabled(option),
    toast: (text) => ctx.toast(text)
  })

  function ensureVisible(line: number): void {
    unfoldAt(line)
    const div = ctx.lineDiv(line)
    if (!div) return
    const box = ctx.scrollBox
    if (div.offsetTop < box.scrollTop + 20 || div.offsetTop > box.scrollTop + box.clientHeight - 60) {
      box.scrollTop = div.offsetTop - box.clientHeight / 3
    }
  }

  // ------------------------------------------------------------ find in file

  const find = document.createElement('div')
  find.className = 'find'
  find.innerHTML = `<button data-k="more" class="more" title="Replace (Ctrl+H)">${svg('down', 13)}</button><input placeholder="Find in file" spellcheck="false"><button data-k="case" title="Match case">Aa</button><button data-k="word" title="Whole word"><u>ab</u></button><span class="count"></span><button data-k="prev" title="Previous (Shift+Enter)">${svg('up')}</button><button data-k="next" title="Next (Enter)">${svg('down')}</button><button data-k="close" title="Close (Esc)">${svg('close', 13)}</button><div class="rrow"><input class="rep" placeholder="Replace with" spellcheck="false"><button data-k="one" title="Replace this one and go to the next (Enter)">${svg('replace')}</button><button data-k="all" title="Replace all in the file (Ctrl+Alt+Enter)">All</button></div>`
  document.body.append(find)
  const replaceInput = find.querySelector('input.rep') as HTMLInputElement
  const findInput = find.querySelector('input')!
  const findCount = find.querySelector('.count') as HTMLElement
  const findState = { caseSensitive: false, wholeWord: false, hits: [] as Hit[], index: -1 }

  function runFind(fromLine: number): void {
    findState.hits = findAll(ctx.lines(), findInput.value, findState)
    findState.index = nearest(findState.hits, fromLine)
    showFind(false)
  }

  function showFind(move: boolean): void {
    const { hits, index } = findState
    highlightAndRuler('mini-find', hits)
    highlight('mini-find-cur', index >= 0 ? [hits[index]] : [])
    findCount.textContent = !findInput.value ? '' : hits.length ? `${index + 1} of ${hits.length}${hits.length >= 5000 ? '+' : ''}` : 'No results'
    if (move && index >= 0) {
      ctx.setCurrent(hits[index].line)
      ensureVisible(hits[index].line)
    } else if (index >= 0) {
      ensureVisible(hits[index].line)
    }
  }

  function step(backwards: boolean): void {
    const n = findState.hits.length
    if (!n) return
    findState.index = (findState.index + (backwards ? n - 1 : 1)) % n
    showFind(true)
  }

  function replaceOne(): void {
    const { hits, index } = findState
    if (index < 0 || !hits[index]) return
    const hit = hits[index]
    if (!ctx.edit(replaceHits(ctx.lines(), [hit], replaceInput.value), { line: hit.line, col: hit.col + replaceInput.value.length })) return
    // The next match after the replaced one.
    findState.hits = findAll(ctx.lines(), findInput.value, findState)
    const after = findState.hits.findIndex((h) => h.line > hit.line || (h.line === hit.line && h.col >= hit.col + replaceInput.value.length))
    findState.index = findState.hits.length ? (after === -1 ? 0 : after) : -1
    showFind(true)
  }

  function replaceAll(): void {
    const { hits } = findState
    if (!hits.length) return
    const first = hits[0]
    if (!ctx.edit(replaceHits(ctx.lines(), hits, replaceInput.value), { line: first.line, col: first.col })) return
    ctx.toast(`Replaced ${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`)
    runFind(first.line)
  }

  function openReplace(): void {
    find.classList.add('replace')
    openFind()
    if (findInput.value) {
      replaceInput.focus()
      replaceInput.select()
    }
  }

  function openFind(): void {
    const selected = document.getSelection()?.toString() ?? ''
    if (selected && !selected.includes('\n')) findInput.value = selected
    else if (caret) {
      const w = wordAt(ctx.lines()[caret.line - 1] ?? '', caret.col)
      if (w && !findInput.value) findInput.value = w.word
    }
    find.classList.add('open')
    findInput.focus()
    findInput.select()
    runFind(caret?.line ?? 1)
  }

  function closeFind(): void {
    find.classList.remove('open', 'replace')
    highlightAndRuler('mini-find', [])
    highlight('mini-find-cur', [])
  }

  findInput.addEventListener('input', () => runFind(caret?.line ?? 1))
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'F3') {
      e.preventDefault()
      step(e.shiftKey)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeFind()
    }
  })
  replaceInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey && e.altKey) {
      e.preventDefault()
      replaceAll()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      replaceOne()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeFind()
    }
  })
  find.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest?.('button') as HTMLElement | null
    const k = button?.dataset.k
    if (k === 'more') {
      find.classList.toggle('replace')
      if (find.classList.contains('replace')) replaceInput.focus()
    } else if (k === 'one') replaceOne()
    else if (k === 'all') replaceAll()
    else if (k === 'case' || k === 'word') {
      const key = k === 'case' ? 'caseSensitive' : 'wholeWord'
      findState[key] = !findState[key]
      button!.classList.toggle('on', findState[key])
      runFind(caret?.line ?? 1)
      findInput.focus()
    } else if (k === 'prev' || k === 'next') step(k === 'prev')
    else if (k === 'close') closeFind()
  })

  // ------------------------------------------------------------ picker (structure, declarations)

  const picker = document.createElement('div')
  picker.className = 'picker'
  // Takes the focus itself when its field is hidden (a short list).
  picker.tabIndex = -1
  picker.style.outline = 'none'
  picker.innerHTML = `<div class="title"></div><input spellcheck="false"><ul></ul><div class="foot"><kbd>↑</kbd><kbd>↓</kbd> navigate <kbd>Enter</kbd> open <kbd>Esc</kbd> close</div>`
  document.body.append(picker)
  const pickerTitle = picker.querySelector('.title') as HTMLElement
  const pickerInput = picker.querySelector('input')!
  const pickerList = picker.querySelector('ul')!
  let pickerItems: PickerItem[] = []
  let pickerVisible: PickerItem[] = []
  let pickerActive = 0
  /** Set while a "go to" list is open: it ranks items itself as the query changes. */
  let pickerSearch: ((query: string) => PickerItem[]) | null = null
  let pickerHint = ''
  /** An asynchronous search is running: "nothing found" would be early. */
  let pickerBusy = false

  function drawPicker(): void {
    const q = pickerInput.value.trim().toLowerCase()
    picker.classList.toggle('busy', pickerBusy)
    pickerVisible = pickerSearch ? pickerSearch(pickerInput.value.trim()) : q ? pickerItems.filter((i) => (i.filter ?? i.label).toLowerCase().includes(q)) : pickerItems
    pickerActive = Math.min(pickerActive, Math.max(0, pickerVisible.length - 1))
    pickerList.replaceChildren()
    if (!pickerVisible.length) {
      const li = document.createElement('li')
      li.className = 'empty'
      li.textContent = pickerSearch && !pickerInput.value.trim() ? pickerHint : pickerBusy ? 'Searching…' : 'Nothing found'
      pickerList.append(li)
      return
    }
    pickerVisible.forEach((item, i) => {
      const li = document.createElement('li')
      li.classList.toggle('active', i === pickerActive)
      li.classList.toggle('file', !!item.file)
      li.style.paddingLeft = `${10 + (item.depth ?? 0) * 14}px`
      if (item.glyph === FILE_GLYPH) {
        const lang = languageOfPath(item.path ?? item.label)
        li.append(fileIcon(lang.badge, lang.color, 16))
      }
      else if (item.kind) li.append(symbolIcon(item.kind, item.access ?? null))
      else if (item.severity) {
        const icon = iconEl(item.severity === 'warning' ? 'warning' : 'error', 14)
        icon.classList.add(`sev-${item.severity}`)
        li.append(icon)
      }
      if (item.line !== undefined) {
        const n = document.createElement('span')
        n.className = 'line'
        n.textContent = String(item.line)
        li.append(n)
      }
      const name = document.createElement('span')
      name.className = 'name'
      if (item.code) name.append(ctx.colorize(item.label, item.path ? languageOfPath(item.path).id : undefined))
      else name.append(marked(item.label, pickerInput.value.trim().replace(/:\d*$/, '')))
      li.append(name)
      if (item.detail) {
        const d = document.createElement('span')
        d.className = 'detail'
        d.textContent = item.detail
        li.append(d)
      }
      li.addEventListener('mousedown', (e) => {
        e.preventDefault()
        choose(i)
      })
      pickerList.append(li)
    })
    ;(pickerList.children[pickerActive] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
  }

  /** The label with the letters the query matched in <mark>. */
  function marked(label: string, query: string): DocumentFragment {
    const out = document.createDocumentFragment()
    const hits = new Set(query ? matchedIndices(query, label) : [])
    let run = ''
    let inMark = false
    const flush = () => {
      if (!run) return
      if (inMark) {
        const m = document.createElement('mark')
        m.textContent = run
        out.append(m)
      } else out.append(run)
      run = ''
    }
    for (let i = 0; i < label.length; i++) {
      if (hits.has(i) !== inMark) {
        flush()
        inMark = hits.has(i)
      }
      run += label[i]
    }
    flush()
    return out
  }

  function openPicker(title: string, items: PickerItem[], active = 0, filterable = true, search: typeof pickerSearch = null, hint = ''): void {
    pickerSearch = search
    pickerHint = hint
    pickerBusy = false
    pickerTitle.textContent = title
    pickerItems = items
    pickerActive = active
    pickerInput.value = ''
    pickerInput.style.display = filterable ? '' : 'none'
    picker.classList.add('open')
    drawPicker()
    ;(filterable ? pickerInput : picker).focus({ preventScroll: true })
  }

  function closePicker(): void {
    if (!picker.classList.contains('open')) return
    picker.classList.remove('open')
    ctx.scrollBox.focus({ preventScroll: true })
  }

  function choose(i: number): void {
    const item = pickerVisible[i]
    closePicker()
    item?.run()
  }

  pickerInput.addEventListener('input', () => {
    pickerActive = 0
    drawPicker()
  })
  function pickerKey(e: KeyboardEvent): boolean {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const n = pickerVisible.length
      if (n) pickerActive = (pickerActive + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
      drawPicker()
    } else if (e.key === 'Enter') choose(pickerActive)
    else if (e.key === 'Escape') closePicker()
    else return false
    return true
  }
  // On the page, before everything else: an open list has these keys wherever the focus went.
  document.addEventListener(
    'keydown',
    (e) => {
      if (!picker.classList.contains('open')) return
      const at = e.target as HTMLElement
      if (!picker.contains(at) && at.closest?.('input, textarea, select')) return
      if (!pickerKey(e)) return
      e.preventDefault()
      e.stopPropagation()
    },
    true
  )
  document.addEventListener('mousedown', (e) => {
    if (!picker.contains(e.target as Node)) closePicker()
  })
  picker.addEventListener('focusout', () => setTimeout(() => !picker.contains(document.activeElement) && closePicker(), 100))

  /** Remembers where a jump started (and ended, in this file) for Alt+←/→. */
  function visited(...lines: number[]): void {
    const loc = ctx.location()
    if (loc) void orca.plugin.request('nav.visit', { workspaceId: loc.workspaceId, places: lines.map((line) => ({ path: loc.path, line })) }).catch(() => undefined)
  }

  function jumpLocal(line: number): void {
    const from = caret?.line ?? 1
    if (ctx.location()) visited(from, line)
    else if (ctx.lines().length) back.push(from)
    land(line)
  }

  function land(line: number): void {
    caret = { line, col: 0 }
    ctx.reveal(line)
    showBracket()
    scheduleRuler()
  }

  /** Alt+← and Alt+→, through all files of the project. */
  async function travel(delta: -1 | 1): Promise<void> {
    const loc = ctx.location()
    if (!loc) {
      const line = delta === -1 ? back.pop() : undefined
      if (line) land(line)
      return
    }
    const { place } = await orca.plugin.request('nav.go', { workspaceId: loc.workspaceId, delta, now: { path: loc.path, line: caret?.line ?? 1 } })
    if (!place) ctx.toast(delta === -1 ? 'No earlier place' : 'No later place')
    else if (place.path === loc.path) land(Math.min(place.line, ctx.lines().length))
    else await orca.plugin.request('file.openAt', { workspaceId: loc.workspaceId, path: place.path, line: place.line, column: 1 })
  }

  async function openPlaces(): Promise<void> {
    const loc = ctx.location()
    if (!loc) return ctx.toast('File not found in the project')
    const { places } = await orca.plugin.request('nav.places', { workspaceId: loc.workspaceId })
    const others = places.filter((p) => p.path !== loc.path || Math.abs(p.line - (caret?.line ?? 1)) >= 5)
    if (!others.length) return ctx.toast('No recent places yet')
    openPicker('Recent places', others.map((p) => ({
      label: p.text || '(empty line)', detail: `${fileName(p.path)} · ${folderOf(p.path)}`, code: true, line: p.line,
      filter: `${p.path} ${p.text}`, path: p.path, run: () => void openFile(p.path, p.line)
    })))
  }

  function openStructure(): void {
    if (!symbols.length) {
      ctx.toast('No classes or members in this file')
      return
    }
    const line = caret?.line ?? 1
    let active = 0
    symbols.forEach((s, i) => {
      if (s.line <= line) active = i
    })
    const minDepth = Math.min(...symbols.map((s) => s.depth))
    openPicker(
      'File structure',
      symbols.map((s) => ({
        label: s.name,
        detail: `${s.line}`,
        kind: s.kind,
        access: accessOf(ctx.lines()[s.line - 1] ?? '', s.col, s.kind),
        depth: s.depth - minDepth,
        run: () => jumpLocal(s.line)
      })),
      active
    )
  }

  // ------------------------------------------------------------ go to anything (Ctrl+T), recent files (Ctrl+E)

  type GoIndex = { files: string[]; types: { name: string; kind: SymbolKind; path: string; line: number }[] }
  let goIndex: { workspaceId: string; index: GoIndex } | null = null

  async function loadGoIndex(): Promise<GoIndex | null> {
    const loc = ctx.location()
    if (!loc) return null
    if (goIndex?.workspaceId === loc.workspaceId) return goIndex.index
    const answer = await orca.plugin.request('project.items', { workspaceId: loc.workspaceId })
    const index: GoIndex = {
      files: answer.files ? answer.files.split('\n') : [],
      types: answer.types
        ? answer.types.split('\n').map((row) => {
            const [name, kind, path, line] = row.split('\t')
            return { name, kind: kind as SymbolKind, path, line: Number(line) }
          })
        : []
    }
    goIndex = { workspaceId: loc.workspaceId, index }
    return index
  }

  async function openFile(path: string, line?: number): Promise<void> {
    const loc = ctx.location()
    if (!loc) return
    if (path === loc.path) {
      if (line) jumpLocal(line)
      return
    }
    visited(caret?.line ?? 1)
    try {
      if (line) await orca.plugin.request('file.openAt', { workspaceId: loc.workspaceId, path, line, column: 1 })
      else await orca.plugin.request('file.open', { workspaceId: loc.workspaceId, path })
    } catch (error) {
      ctx.toast((error as Error).message)
    }
  }

  const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
  const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

  function fileItem(path: string): PickerItem {
    return { label: fileName(path), detail: folderOf(path), glyph: FILE_GLYPH, path, run: () => void openFile(path) }
  }

  async function openGoTo(filesOnly: boolean): Promise<void> {
    if (!ctx.location()) {
      ctx.toast('File not found in the project: nowhere to search')
      return
    }
    let index: GoIndex | null
    try {
      index = await loadGoIndex()
    } catch (error) {
      ctx.toast((error as Error).message)
      return
    }
    if (!index) return
    const { files, types } = index
    const here = ctx.lines()
    const members = filesOnly ? [] : symbols.filter((s) => s.kind !== 'namespace' && s.kind !== 'enumMember')
    const search = (query: string): PickerItem[] => {
      if (!query) return []
      // "Player.cs:40" or "Player:40" jumps to a line.
      const at = /^(.*?):(\d+)$/.exec(query)
      const q = at ? at[1] : query
      const line = at ? Number(at[2]) : undefined
      const out: { score: number; item: PickerItem }[] = []
      if (!filesOnly) {
        for (const r of rank(q, types, (t) => t.name, 40)) {
          const t = r.item
          out.push({ score: r.score + 5, item: { label: t.name, detail: `${fileName(t.path)}:${t.line} — ${folderOf(t.path)}`, kind: t.kind, run: () => void openFile(t.path, line ?? t.line) } })
        }
        for (const r of rank(q, members, (m) => m.name, 20)) {
          const m = r.item
          out.push({ score: r.score, item: { label: m.name, detail: `this file:${m.line} — ${(here[m.line - 1] ?? '').trim().slice(0, 80)}`, kind: m.kind, access: accessOf(here[m.line - 1] ?? '', m.col, m.kind), run: () => jumpLocal(m.line) } })
        }
      }
      for (const r of rank(q.replace(/\.cs$/i, ''), files, (p) => fileName(p).replace(/\.cs$/i, ''), 40)) {
        const item = fileItem(r.item)
        if (line) item.run = () => void openFile(r.item, line)
        out.push({ score: r.score, item })
      }
      return out.sort((a, b) => b.score - a.score).slice(0, 60).map((o) => o.item)
    }
    openPicker(
      filesOnly ? `Go to file · ${files.length}` : `Go to · ${types.length} types, ${files.length} files · "Name:line" opens at a line`,
      [],
      0,
      true,
      search,
      'Type a type, member or file name. Capitals match word starts: PlCo → PlayerController'
    )
  }

  async function openRecent(): Promise<void> {
    const loc = ctx.location()
    if (!loc) {
      ctx.toast('File not found in the project')
      return
    }
    const { paths } = await orca.plugin.request('project.recent', { workspaceId: loc.workspaceId })
    const others = paths.filter((p) => p !== loc.path)
    if (!others.length) {
      ctx.toast('No recent files yet')
      return
    }
    const items = others.map(fileItem)
    openPicker('Recent files', items, 0, true, (q) => (q ? rank(q, others, fileName).map((r) => fileItem(r.item)) : items))
  }

  function openGoToLine(): void {
    const total = ctx.lines().length
    openPicker(
      `Go to line · 1–${total}`,
      [],
      0,
      true,
      (q) => {
        const n = Number(q.replace(/^:/, ''))
        if (!Number.isInteger(n) || n < 1) return []
        const line = Math.min(n, total)
        return [{ label: `Line ${line}`, detail: (ctx.lines()[line - 1] ?? '').trim().slice(0, 100), run: () => jumpLocal(line) }]
      },
      'Line number'
    )
  }

  // ------------------------------------------------------------ old text of a change (gutter mark)

  const diffPop = document.createElement('div')
  diffPop.className = 'diffpop'
  document.body.append(diffPop)

  function hideDiff(): void {
    diffPop.classList.remove('open')
  }

  async function showHunk(line: number, anchor: HTMLElement): Promise<void> {
    const loc = ctx.location()
    if (!loc) return
    const hunk = hunkAt(hunks, line)
    diffPop.replaceChildren()
    const head = document.createElement('div')
    head.className = 'head'
    const pre = document.createElement('pre')
    if (!hunk) {
      head.textContent = 'No change here: the file is not saved yet or already committed'
    } else if (!hunk.oldLines.length) {
      head.textContent = `New lines ${hunk.newStart}–${hunk.newStart + hunk.newCount - 1}: not in the last commit`
    } else {
      head.textContent = hunk.newCount
        ? `In the last commit (lines ${hunk.oldStart}–${hunk.oldStart + hunk.oldLines.length - 1}), now ${hunk.newCount} ${hunk.newCount === 1 ? 'line' : 'lines'}`
        : `${hunk.oldLines.length} ${hunk.oldLines.length === 1 ? 'line' : 'lines'} deleted after line ${hunk.newStart}`
      for (const old of hunk.oldLines) {
        const row = document.createElement('span')
        row.className = 'old'
        row.append(ctx.colorize(old || ' '))
        pre.append(row)
      }
    }
    diffPop.append(head)
    if (pre.childNodes.length) diffPop.append(pre)
    diffPop.classList.add('open')
    const rect = anchor.getBoundingClientRect()
    const top = rect.bottom + 4
    const height = diffPop.offsetHeight
    diffPop.style.top = `${top + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 4) : top}px`
    diffPop.style.left = `${Math.max(8, rect.left + 20)}px`
  }

  document.addEventListener('mousedown', (e) => {
    if (diffPop.classList.contains('open') && !diffPop.contains(e.target as Node)) hideDiff()
  })

  // ------------------------------------------------------------ go to declaration

  async function openDeclaration(d: Declaration): Promise<void> {
    const loc = ctx.location()
    if (loc && d.path === loc.path) {
      jumpLocal(d.line)
      return
    }
    if (!loc) return
    visited(caret?.line ?? 1)
    try {
      const answer = await orca.plugin.request('file.openAt', { workspaceId: loc.workspaceId, path: d.path, line: d.line, column: d.column })
      if (!answer.opened) ctx.toast(`Could not open ${d.path}`)
    } catch (error) {
      ctx.toast((error as Error).message)
    }
  }

  /**
   * `clicked`: Ctrl+click, which lists the usages of a field or property, or of a name clicked at
   * its own declaration, and otherwise goes to the declaration like F12.
   */
  async function goToDeclaration(at: Point, clicked = false): Promise<void> {
    if (!isCsharp()) {
      ctx.toast(`Go to declaration works in C# files; this is ${ctx.language().name}`)
      return
    }
    const lines = ctx.lines()
    const w = wordAt(lines[at.line - 1] ?? '', at.col)
    if (!w) return
    const here = (s: CsSymbol) => s.line === at.line && s.col === w.start
    const local = declarationsOf(w.word, symbols)
    const isValue = (d: { kind: string }) => d.kind === 'field' || d.kind === 'property'
    const asType = isTypePosition(code[at.line - 1] ?? '', w.start, w.word)
    if (clicked && (local.some(here) || (!asType && local.length > 0 && local.every(isValue)))) {
      usagesAt(at)
      return
    }
    if (local.some(here)) {
      ctx.toast(`This is the declaration of ${w.word}`)
      return
    }
    // A member of this file wins, as a call to it is what a reader most often follows.
    const member = local.find((s) => !TYPE_KINDS.has(s.kind) && s.kind !== 'namespace')
    const type = local.find((s) => TYPE_KINDS.has(s.kind))
    // In `Health Health;` the first one is the class, wherever it is, not this field.
    if (type || (member && !asType)) {
      jumpLocal((type ?? member)!.line)
      return
    }
    const loc = ctx.location()
    if (!loc) {
      ctx.toast('File not found in the project: nowhere to look for the declaration')
      return
    }
    ctx.toast(`Looking for ${w.word}…`)
    try {
      const answer = await orca.plugin.request('reader.declarations', { workspaceId: loc.workspaceId, name: w.word })
      const found = answer.declarations
      if (!found.length) {
        ctx.toast(`${w.word} is not declared in the project's scripts: probably Unity or .NET`)
        return
      }
      if (clicked && !asType && found.every(isValue)) {
        usagesAt(at)
        return
      }
      const types = found.filter((d) => TYPE_KINDS.has(d.kind as SymbolKind))
      const best = types.length === 1 ? [types[0]] : found
      if (best.length === 1) {
        void openDeclaration(best[0])
        return
      }
      openPicker(
        `Declarations of ${w.word} · ${found.length}`,
        found.map((d) => ({
          label: `${d.path.split('/').pop()}:${d.line}`,
          detail: `${d.preview} — ${d.path}`,
          kind: d.kind as SymbolKind,
          run: () => void openDeclaration(d)
        })),
        0,
        found.length > 8
      )
    } catch (error) {
      ctx.toast((error as Error).message)
    }
  }

  // ------------------------------------------------------------ peek at a declaration (Alt+F12)

  const peekPop = document.createElement('div')
  peekPop.className = 'peekpop'
  peekPop.tabIndex = -1
  document.body.append(peekPop)
  let peekToken = 0

  function closePeek(): void {
    peekToken++
    if (!peekPop.classList.contains('open')) return
    peekPop.classList.remove('open')
    ctx.scrollBox.focus({ preventScroll: true })
  }

  /** The declaration of the name at a place in a window over the code, without leaving the file. */
  async function peekDeclaration(at: Point): Promise<void> {
    if (!isCsharp()) return ctx.toast(`Peek works in C# files; this is ${ctx.language().name}`)
    const w = wordAt(ctx.lines()[at.line - 1] ?? '', at.col)
    if (!w || KEYWORDS.has(w.word)) return ctx.toast('Put the caret on a name')
    const loc = ctx.location()
    const token = ++peekToken
    const asType = isTypePosition(code[at.line - 1] ?? '', w.start, w.word)
    const near = declarationsOf(w.word, symbols).filter((s) => s.kind !== 'namespace' && (!asType || TYPE_KINDS.has(s.kind)))
    type Found = { path: string | null; line: number }
    let found: Found[] = near.map((s) => ({ path: null, line: s.line }))
    if (!found.length && loc) {
      try {
        const { declarations } = await orca.plugin.request('reader.declarations', { workspaceId: loc.workspaceId, name: w.word })
        const types = declarations.filter((d) => TYPE_KINDS.has(d.kind as SymbolKind))
        found = (types.length ? types : declarations).slice(0, 50).map((d) => ({ path: d.path, line: d.line }))
      } catch (error) {
        return ctx.toast((error as Error).message)
      }
    }
    if (token !== peekToken) return
    if (!found.length) return ctx.toast(`${w.word} is not declared in the project's scripts: probably Unity, .NET or a local variable`)
    let index = 0
    const show = async (): Promise<void> => {
      const mine = ++peekToken
      const { path, line } = found[index]
      let start: number
      let lines: string[]
      try {
        if (path === null || path === loc?.path) {
          const block = declarationBlock(ctx.lines(), line)
          start = block.start
          lines = ctx.lines().slice(block.start - 1, block.end)
        } else ({ start, lines } = await orca.plugin.request('reader.code', { workspaceId: loc!.workspaceId, path, line }))
      } catch (error) {
        return ctx.toast((error as Error).message)
      }
      if (mine !== peekToken) return
      const head = document.createElement('div')
      head.className = 'head'
      const where = document.createElement('span')
      where.className = 'where'
      where.textContent = `${path ?? 'this file'}:${line}`
      const button = (icon: IconName, title: string, run: () => void) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.title = title
        b.append(iconEl(icon, 13))
        b.addEventListener('click', run)
        return b
      }
      const move = (by: number) => {
        index = (index + by + found.length) % found.length
        void show()
      }
      const open = () => {
        closePeek()
        if (path === null || !loc) jumpLocal(line)
        else void openFile(path, line)
      }
      head.append(where)
      if (found.length > 1) head.append(`${index + 1} of ${found.length}`, button('up', 'Previous (←)', () => move(-1)), button('down', 'Next (→)', () => move(1)))
      const go = document.createElement('button')
      go.type = 'button'
      go.textContent = 'Open'
      go.title = 'Open (Enter)'
      go.addEventListener('click', open)
      head.append(go, button('close', 'Close (Esc)', closePeek))
      const pre = document.createElement('pre')
      const nums = document.createElement('div')
      nums.className = 'nums'
      nums.textContent = lines.map((_, i) => start + i).join('\n')
      const body = document.createElement('code')
      body.append(ctx.colorize(lines.join('\n')))
      pre.append(nums, body)
      peekPop.replaceChildren(head, pre)
      peekPop.onkeydown = (e) => {
        if (e.key === 'Escape') closePeek()
        else if (e.key === 'Enter' || e.key === 'F12') open()
        else if (found.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) move(e.key === 'ArrowLeft' ? -1 : 1)
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') pre.scrollTop += e.key === 'ArrowDown' ? 40 : -40
        else if (e.ctrlKey || e.metaKey) return // copying a piece of it
        else return e.stopPropagation()
        e.preventDefault()
        e.stopPropagation()
      }
      peekPop.classList.add('open')
      const row = ctx.lineDiv(at.line)?.getBoundingClientRect()
      const height = peekPop.offsetHeight
      const below = (row?.bottom ?? 60) + 4
      peekPop.style.top = `${below + height <= window.innerHeight - 8 ? below : Math.max(8, (row?.top ?? 60) - height - 4)}px`
      peekPop.focus({ preventScroll: true })
    }
    await show()
  }
  document.addEventListener('mousedown', (e) => {
    if (!peekPop.contains(e.target as Node)) closePeek()
  })

  // ------------------------------------------------------------ usages

  async function findUsages(name: string): Promise<void> {
    const loc = ctx.location()
    if (!loc) {
      ctx.toast('File not found in the project: nowhere to look for usages')
      return
    }
    try {
      const answer = await orca.plugin.request('reader.usages', { workspaceId: loc.workspaceId, name })
      if (!answer.matches.length) {
        ctx.toast(`${name} is not used anywhere else`)
        return
      }
      const more = answer.matchCount > answer.matches.length ? ` (showing ${answer.matches.length})` : ''
      const items = groupedItems(answer.matches)
      const here = items.findIndex((i) => !i.file && i.filter?.startsWith(`${loc.path}\n`) && (i.line ?? 0) >= (caret?.line ?? 1))
      const files = items.filter((i) => i.file).length
      openPicker(`Usages of ${name} · ${answer.matchCount}${more} in ${files} ${files === 1 ? 'file' : 'files'}`, items, Math.max(0, here), answer.matches.length > 8)
    } catch (error) {
      ctx.toast((error as Error).message)
    }
  }

  /** Usages of the name at a place: a private member's only in this file, others' in all scripts. */
  function usagesAt(at: Point): void {
    const lines = ctx.lines()
    const w = wordAt(lines[at.line - 1] ?? '', at.col)
    if (!w || (isCsharp() && KEYWORDS.has(w.word))) return
    const path = ctx.location()?.path
    if (!path || !isCsharp() || !isPrivateHere(code, symbols, w.word, at.line, w.start)) {
      void findUsages(w.word)
      return
    }
    const matches = findAll(lines, w.word, { caseSensitive: true, wholeWord: true, limit: 2000 }).map((h) => ({
      path,
      line: h.line,
      column: h.col + 1,
      preview: (lines[h.line - 1] ?? '').trim()
    }))
    const items = groupedItems(matches)
    const here = items.findIndex((i) => !i.file && (i.line ?? 0) >= at.line)
    openPicker(`Usages of ${w.word} · ${matches.length} in this file (private)`, items, Math.max(0, here), matches.length > 8)
  }

  /** Matches as a list under file headers, the current file first. */
  function groupedItems(matches: readonly Match[]): PickerItem[] {
    const loc = ctx.location()
    const byFile = new Map<string, Match[]>()
    for (const m of matches) {
      const list = byFile.get(m.path)
      if (list) list.push(m)
      else byFile.set(m.path, [m])
    }
    const paths = [...byFile.keys()].sort((a, b) => Number(b === loc?.path) - Number(a === loc?.path))
    const items: PickerItem[] = []
    for (const path of paths) {
      const list = byFile.get(path)!
      const open = (m: Match) => () => void openDeclaration({ path: m.path, line: m.line, column: m.column, kind: 'usage', preview: m.preview })
      items.push({ label: fileName(path), detail: `${folderOf(path)} · ${list.length}`, glyph: FILE_GLYPH, file: true, filter: path, path, run: open(list[0]) })
      for (const m of list) {
        items.push({ label: m.preview.trim(), code: true, line: m.line, depth: 1, filter: `${path}\n${m.preview}`, path, run: open(m) })
      }
    }
    return items
  }

  // ------------------------------------------------------------ find in project (Ctrl+Shift+F)

  function openProjectSearch(): void {
    const loc = ctx.location()
    if (!loc) {
      ctx.toast('File not found in the project: nowhere to search')
      return
    }
    const selected = document.getSelection()?.toString() ?? ''
    const w = caret && wordAt(ctx.lines()[caret.line - 1] ?? '', caret.col)
    const initial = selected && !selected.includes('\n') ? selected.trim() : w?.word ?? ''
    let results: PickerItem[] = []
    let asked = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const title = 'Find in project'
    const run = async (query: string) => {
      pickerBusy = true
      try {
        const answer = await orca.plugin.request('search.text', { workspaceId: loc.workspaceId, query, caseSensitive: false, wholeWord: false, changedOnly: false, limit: 500 })
        if (query !== asked || !picker.classList.contains('open') || pickerSearch !== search) return
        if (answer.status !== 'ok') {
          results = []
          pickerTitle.textContent = `${title} · ${answer.reason}`
        } else {
          results = groupedItems(answer.matches)
          const shown = answer.matchCount > answer.matches.length ? ` (showing ${answer.matches.length})` : ''
          pickerTitle.textContent = `${title} · ${answer.matchCount}${shown} in ${answer.fileCount} ${answer.fileCount === 1 ? 'file' : 'files'}, ${answer.ms} ms`
        }
      } catch (error) {
        if (query !== asked) return
        results = []
        pickerTitle.textContent = `${title} · ${(error as Error).message}`
      }
      pickerBusy = false
      pickerActive = 0
      drawPicker()
    }
    const search = (query: string): PickerItem[] => {
      if (query !== asked) {
        asked = query
        clearTimeout(timer)
        results = []
        if (query.length >= 2) {
          pickerBusy = true
          timer = setTimeout(() => void run(query), 250)
        } else pickerBusy = false
      }
      return results
    }
    openPicker(title, [], 0, true, search, "Text to find in all of the project's scripts, 2 characters or more. Case-insensitive")
    if (initial) {
      pickerInput.value = initial
      pickerInput.select()
      drawPicker()
    }
  }

  // ------------------------------------------------------------ inheritors, overrides (gutter icons)

  let hierMarks: HierMark[] = []
  let hierTimer: ReturnType<typeof setTimeout> | undefined

  function openTarget(t: HierTarget): void {
    void openDeclaration({ path: t.path, line: t.line, column: 1, kind: t.kind, preview: t.label })
  }

  function pickTargets(title: string, targets: readonly HierTarget[]): void {
    if (targets.length === 1) {
      openTarget(targets[0])
      return
    }
    openPicker(
      `${title} · ${targets.length}`,
      targets.map((t) => ({
        label: t.label,
        detail: `${t.detail ? `${t.detail} — ` : ''}${fileName(t.path)}:${t.line} — ${folderOf(t.path)}`,
        kind: (KIND_GLYPH as Record<string, unknown>)[t.kind] ? (t.kind as SymbolKind) : undefined,
        filter: `${t.label} ${t.path}`,
        run: () => openTarget(t)
      })),
      0,
      targets.length > 8
    )
  }

  function showHier(mark: HierMark): void {
    if (mark.up.length && mark.down.length) {
      openPicker('Hierarchy', [
        { label: `↑ ${mark.up.length === 1 ? mark.up[0].label : `${mark.up.length} bases`}`, detail: mark.up[0].detail, run: () => pickTargets('Bases', mark.up) },
        { label: `↓ ${mark.down.length === 1 ? mark.down[0].label : `${mark.down.length} inheritors and implementations`}`, detail: mark.down.length === 1 ? mark.down[0].detail : '', run: () => setTimeout(() => pickTargets('Inheritors and implementations', mark.down), 0) }
      ], 0, false)
      return
    }
    if (mark.up.length) pickTargets('Overrides / implements', mark.up)
    else pickTargets('Inheritors and implementations', mark.down)
  }

  function applyHier(): void {
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.hier'))) el.remove()
    for (const mark of hierMarks) {
      const div = ctx.lineDiv(mark.line)
      if (!div) continue
      const icon = document.createElement('span')
      const both = mark.up.length > 0 && mark.down.length > 0
      icon.className = `hier ${both ? 'both' : mark.up.length ? 'up' : 'down'}`
      icon.dataset.g = both ? '↕' : mark.up.length ? '↑' : '↓'
      const up = mark.up.length ? `Overrides or implements: ${mark.up.map((t) => t.label).slice(0, 5).join(', ')}` : ''
      const down = mark.down.length ? `Inheritors and implementations (${mark.down.length}): ${mark.down.map((t) => t.label).slice(0, 5).join(', ')}${mark.down.length > 5 ? '…' : ''}` : ''
      icon.title = [up, down].filter(Boolean).join('\n') + '\nFrom base lists in the text, without a compiler. Click to go there'
      icon.contentEditable = 'false'
      icon.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        showHier(mark)
      })
      div.append(icon)
    }
  }

  function refreshHier(delay: number): void {
    clearTimeout(hierTimer)
    hierTimer = setTimeout(async () => {
      const loc = ctx.location()
      if (!loc || !isCsharp()) {
        hierMarks = []
        applyHier()
        return
      }
      try {
        hierMarks = (await orca.plugin.request('reader.hierarchy', { workspaceId: loc.workspaceId, path: loc.path })).marks
      } catch {
        hierMarks = []
      }
      applyHier()
    }, delay)
  }

  /** Ctrl+Alt+B: who implements or overrides the word at the caret. */
  async function goToInheritors(): Promise<void> {
    if (!isCsharp()) {
      ctx.toast('Inheritors work in C# files')
      return
    }
    const loc = ctx.location()
    const line = caret?.line ?? 0
    const w = caret && wordAt(ctx.lines()[caret.line - 1] ?? '', caret.col)
    const mark = hierMarks.find((m) => m.line === line)
    if (mark?.down.length && (!w || symbols.some((s) => s.line === line && s.name === w.word))) {
      pickTargets('Inheritors and implementations', mark.down)
      return
    }
    if (!w || !loc) return
    try {
      const { targets } = await orca.plugin.request('reader.inheritors', { workspaceId: loc.workspaceId, name: w.word })
      if (!targets.length) ctx.toast(`No inheritors of ${w.word} in the project's scripts`)
      else pickTargets(`Inheritors and implementations of ${w.word}`, targets)
    } catch (error) {
      ctx.toast((error as Error).message)
    }
  }

  // ------------------------------------------------------------ code vision

  function drawVision(): void {
    const box = ctx.scrollBox
    // Keep the first visible line where it is while hint lines come and go above it.
    const anchor = ctx.lineDiv(firstVisibleLine())
    const before = anchor?.offsetTop ?? 0
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.cv'))) el.remove()
    const lines = ctx.lines()
    for (const item of withUnity(vision)) {
      const div = ctx.lineDiv(item.line)
      if (!div) continue
      const cv = document.createElement('div')
      cv.className = 'cv'
      const pad = document.createElement('span')
      pad.className = 'pad'
      pad.textContent = /^[ \t]*/.exec(lines[item.line - 1] ?? '')![0]
      cv.append(pad)
      for (const part of item.parts) {
        const span = document.createElement('span')
        span.className = part.usages || part.unity || part.bindings ? 'part link' : 'part'
        if (part.icon) span.append(iconEl(part.icon, 11))
        if (part.avatar) span.append(avatarOf(part.avatar))
        span.append(part.text)
        if (part.title) span.title = part.title
        if (part.bindings) {
          const rows = part.bindings
          span.addEventListener('mousedown', e => {
            e.preventDefault()
            openPicker(rows[0].name + (unityUses?.partial ? ' · partial results' : ''), rows.map(r => ({
              label: r.value + ' · ' + r.object, detail: r.path + ':' + r.line, glyph: FILE_GLYPH,
              filter: [r.value, r.object, r.path].join(' '), run: () => void openFile(r.path, r.line)
            })), 0, rows.length > 6)
          })
        }
        if (part.unity) {
          span.addEventListener('mousedown', (e) => {
            e.preventDefault()
            openUnityUses()
          })
        }
        if (part.usages) {
          const name = part.usages
          span.addEventListener('mousedown', (e) => {
            e.preventDefault()
            void findUsages(name)
          })
        }
        cv.append(span)
      }
      div.before(cv)
    }
    if (anchor) box.scrollTop += anchor.offsetTop - before
    scheduleRuler()
  }

  /** Initials in a circle colored by the name, for git blame authors. */
  function avatarOf(name: string): HTMLElement {
    const span = document.createElement('span')
    span.className = 'av'
    const words = name.trim().split(/[\s._-]+/).filter(Boolean)
    span.textContent = ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase()
    let hash = 0
    for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) | 0
    span.style.background = `hsl(${Math.abs(hash) % 360} 45% 45%)`
    return span
  }

  /** The first line on screen. Folded lines are skipped: hidden, they report offsetTop 0. */
  function firstVisibleLine(): number {
    const lines = ctx.lines().length
    const top = ctx.scrollBox.scrollTop
    for (let n = 1; n <= lines; n++) {
      const div = ctx.lineDiv(n)
      if (!div || div.offsetParent === null) continue
      if (div.offsetTop + div.offsetHeight > top) return n
    }
    return 1
  }

  function refreshVision(delay: number): void {
    clearTimeout(visionTimer)
    const token = ++visionToken
    visionTimer = setTimeout(async () => {
      const loc = ctx.location()
      if (!ctx.visionEnabled() || !loc || !isCsharp()) {
        vision = []
        drawVision()
        return
      }
      const lines = ctx.lines()
      const ends = memberEnds(symbols, lines.length)
      const members = symbols.map((s, i) => ({ s, from: s.line, to: ends[i] })).filter((m) => VISION_KINDS.has(m.s.kind))
      if (!members.length) {
        vision = []
        drawVision()
        return
      }
      try {
        const answer = await orca.plugin.request('reader.vision', {
          workspaceId: loc.workspaceId,
          path: loc.path,
          members: members.map((m) => ({ name: m.s.name, from: m.from, to: m.to }))
        })
        if (token !== visionToken) return
        const declaredHere = new Map<string, number>()
        for (const s of symbols) declaredHere.set(s.name, (declaredHere.get(s.name) ?? 0) + 1)
        vision = members.map((m, i) => {
          const parts: VisionItem['parts'] = []
          if (m.s.kind === 'method' && UNITY_MESSAGES.has(m.s.name)) {
            parts.push({ text: 'Unity message', icon: 'zap', title: 'Unity calls this method by name' })
          } else if (m.s.kind !== 'constructor') {
            const n = Math.max(0, (answer.mentions[m.s.name] ?? 0) - (declaredHere.get(m.s.name) ?? 1))
            parts.push({ text: mentions(n), icon: 'refs', title: "Counted in the scripts' text, without a compiler. Click for the list", usages: n ? m.s.name : undefined })
          }
          const who = answer.authors?.[i]
          if (who?.author) {
            parts.push({ text: `${who.author}${who.others ? ` +${who.others}` : ''}`, avatar: who.author, title: 'Changed last by (git blame)' })
          }
          if (who?.uncommitted) parts.push({ text: 'uncommitted', icon: 'dot', title: 'This member has uncommitted lines' })
          return { line: m.s.line, parts }
        })
        drawVision()
      } catch (error) {
        console.warn('vision failed', error)
      }
    }, delay)
  }

  // ------------------------------------------------------------ marks

  function applyMarks(): void {
    for (const div of Array.from(ctx.codeBox.querySelectorAll('.g-add, .g-mod, .g-del, .g-del-top'))) {
      div.classList.remove('g-add', 'g-mod', 'g-del', 'g-del-top')
    }
    if (!marks) return
    for (const n of marks.added) ctx.lineDiv(n)?.classList.add('g-add')
    for (const n of marks.modified) ctx.lineDiv(n)?.classList.add('g-mod')
    for (const n of marks.deleted) (n === 0 ? ctx.lineDiv(1) : ctx.lineDiv(n))?.classList.add(n === 0 ? 'g-del-top' : 'g-del')
    scheduleRuler()
  }

  /** The file in HEAD, diffed here against the document so marks follow unsaved edits. */
  let base: { path: string; lines: string[] | null; git: boolean } | null = null
  let hunks: Hunk[] = []

  /** `reload`: ask Git for HEAD again (a commit, a new location); else diff the text again. */
  function refreshMarks(delay: number, reload = true): void {
    clearTimeout(marksTimer)
    marksTimer = setTimeout(async () => {
      const loc = ctx.location()
      if (!loc) {
        base = null
        recomputeDiff()
        return
      }
      if (reload || base?.path !== loc.path) {
        try {
          const answer = await orca.plugin.request('reader.base', { workspaceId: loc.workspaceId, path: loc.path })
          base = { path: loc.path, git: answer.git, lines: answer.text === null ? null : answer.text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n') }
        } catch {
          base = null
        }
      }
      recomputeDiff()
    }, delay)
  }

  function recomputeDiff(): void {
    if (!base || !base.git) {
      hunks = []
      marks = null
    } else {
      // A file Git does not have yet: every line is new.
      const found = diffLines(base.lines ?? [], ctx.lines() as string[])
      hunks = found ?? []
      marks = found ? marksOf(found) : null
    }
    applyMarks()
    applyDiff()
    updateDiffButton()
  }

  // ------------------------------------------------------------ changes view (diff against HEAD)

  let diffOn = false
  let diffIndex = 0
  const diffButton = document.createElement('button')
  diffButton.className = 'ib hb'
  diffButton.type = 'button'
  diffButton.innerHTML = `${svg('diff', 15)}<span class="badge" hidden></span>`
  diffButton.addEventListener('click', () => toggleDiff())
  const diffBadge = diffButton.querySelector('.badge') as HTMLElement
  ctx.headerSlot.append(diffButton)

  const diffTool = document.createElement('div')
  diffTool.className = 'difftool'
  diffTool.innerHTML = `<span class="t"></span><button class="ib2" data-k="prev" title="Previous change (Shift+F7)">${svg('up')}</button><button class="ib2" data-k="next" title="Next change (F7)">${svg('down')}</button><button data-k="revert" title="Put back what this change replaced">${svg('revert', 13)}Revert</button><button class="ib2" data-k="close" title="Close (Esc)">${svg('close', 13)}</button>`
  document.body.append(diffTool)
  const diffTitle = diffTool.querySelector('.t') as HTMLElement
  diffTool.addEventListener('mousedown', (e) => e.preventDefault())
  diffTool.addEventListener('click', (e) => {
    const k = ((e.target as HTMLElement).closest('button') as HTMLElement | null)?.dataset.k
    if (k === 'prev' || k === 'next') stepChange(k === 'prev')
    else if (k === 'revert') void revertChange()
    else if (k === 'close') toggleDiff(false)
  })

  function updateDiffButton(): void {
    const n = hunks.length
    diffBadge.hidden = n === 0
    diffBadge.textContent = n > 99 ? '99+' : String(n)
    diffButton.classList.toggle('on', diffOn)
    diffButton.title = !base?.git ? 'Changes against the last commit (no Git here)' : n ? `${n} ${n === 1 ? 'change' : 'changes'} against the last commit, saved or not. Click to review` : 'No changes against the last commit'
    diffTool.classList.toggle('open', diffOn)
    diffIndex = Math.min(diffIndex, Math.max(0, n - 1))
    diffTitle.textContent = n ? `Change ${diffIndex + 1} of ${n}` : 'No changes'
  }

  function toggleDiff(on = !diffOn): void {
    diffOn = on
    if (on && !base?.git) ctx.toast('No Git history for this file')
    if (on && hunks.length) {
      const line = caret?.line ?? 1
      const after = hunks.findIndex((h) => h.newStart + Math.max(0, h.newCount - 1) >= line)
      diffIndex = after < 0 ? 0 : after
    }
    applyDiff()
    updateDiffButton()
    if (on && hunks.length) showChange()
  }

  function showChange(): void {
    const h = hunks[diffIndex]
    if (!h) return
    const line = Math.max(1, h.newCount ? h.newStart : h.newStart + 1)
    jumpLocal(Math.min(line, ctx.lines().length))
    updateDiffButton()
  }

  function stepChange(back: boolean): void {
    if (!hunks.length) {
      ctx.toast('No changes against the last commit')
      return
    }
    if (!diffOn) toggleDiff(true)
    const line = caret?.line ?? 0
    if (back) {
      const before = hunks.map((h, i) => [h, i] as const).filter(([h]) => h.newStart < line).pop()
      diffIndex = before ? before[1] : hunks.length - 1
    } else {
      const after = hunks.findIndex((h) => (h.newCount ? h.newStart : h.newStart + 1) > line)
      diffIndex = after < 0 ? 0 : after
    }
    showChange()
  }

  async function revertChange(): Promise<void> {
    const h = hunks[diffIndex]
    if (!h) return
    const from = h.newCount ? h.newStart : h.newStart + 1
    const to = h.newCount ? h.newStart + h.newCount - 1 : h.newStart
    if (await ctx.replaceLines(from, to, h.oldLines)) ctx.toast(h.oldLines.length ? `Reverted lines ${from}–${from + h.oldLines.length - 1}` : 'Removed the added lines')
  }

  function applyDiff(): void {
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.dl'))) el.remove()
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.d-add, .d-mod'))) el.classList.remove('d-add', 'd-mod')
    if (!diffOn) return
    const total = ctx.lines().length
    const lang = ctx.language().id
    for (const h of hunks) {
      for (let n = h.newStart; h.newCount && n < h.newStart + h.newCount; n++) ctx.lineDiv(n)?.classList.add(h.oldLines.length ? 'd-mod' : 'd-add')
      if (!h.oldLines.length) continue
      const nextLine = h.newCount ? h.newStart : h.newStart + 1
      let anchor: Element | null = nextLine <= total ? ctx.lineDiv(nextLine) : null
      if (anchor?.previousElementSibling?.classList.contains('cv')) anchor = anchor.previousElementSibling
      for (const old of h.oldLines) {
        const ghost = document.createElement('div')
        ghost.className = 'dl'
        ghost.append(ctx.colorize(old || ' ', lang))
        if (anchor) anchor.before(ghost)
        else ctx.codeBox.append(ghost)
      }
    }
    scheduleRuler()
  }

  // ------------------------------------------------------------ Unity: problems from the Editor.log

  let problems: Problem[] = []
  let problemsTimer: ReturnType<typeof setTimeout> | undefined
  const problemsButton = document.createElement('button')
  problemsButton.className = 'ib hb'
  problemsButton.type = 'button'
  problemsButton.hidden = true
  problemsButton.innerHTML = `${svg('error', 15)}<span class="badge err"></span>`
  problemsButton.addEventListener('click', () => openProblems())
  ctx.headerSlot.prepend(problemsButton)
  const problemsStatus = document.createElement('span')
  problemsStatus.className = 'st link'
  problemsStatus.title = 'Unity errors and warnings from the Editor.log'
  problemsStatus.addEventListener('click', () => openProblems())
  ctx.statusSlot.append(problemsStatus)

  const probPop = document.createElement('div')
  probPop.className = 'probpop'
  document.body.append(probPop)
  document.addEventListener('mousedown', (e) => {
    if (probPop.classList.contains('open') && !probPop.contains(e.target as Node)) probPop.classList.remove('open')
  })

  function problemsHere(): Problem[] {
    const loc = ctx.location()
    return loc ? problems.filter((p) => p.path === loc.path) : []
  }

  function refreshProblems(delay: number): void {
    clearTimeout(problemsTimer)
    problemsTimer = setTimeout(async () => {
      const loc = ctx.location()
      if (!loc) return
      try {
        const answer = await orca.plugin.request('unity.problems', { workspaceId: loc.workspaceId })
        problems = answer.problems
      } catch {
        problems = []
      }
      applyProblems()
    }, delay)
  }

  function applyProblems(): void {
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.lens'))) el.remove()
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.p-err, .p-warn'))) el.classList.remove('p-err', 'p-warn')
    const errors = problems.filter((p) => p.severity !== 'warning').length
    const warnings = problems.length - errors
    problemsButton.hidden = problems.length === 0
    const badge = problemsButton.querySelector('.badge') as HTMLElement
    badge.textContent = String(errors || warnings)
    badge.classList.toggle('err', errors > 0)
    problemsButton.title = `Unity: ${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'} in the project`
    problemsStatus.replaceChildren()
    if (problems.length) {
      const e = document.createElement('span')
      e.className = 'stp'
      const ei = iconEl('error', 12)
      ei.classList.add('sev-error')
      e.append(ei, String(errors))
      const w = document.createElement('span')
      w.className = 'stp'
      const wi = iconEl('warning', 12)
      wi.classList.add('sev-warning')
      w.append(wi, String(warnings))
      problemsStatus.append(e, w)
    }
    const here = problemsHere()
    const byLine = new Map<number, Problem[]>()
    for (const p of here) byLine.set(p.line, [...(byLine.get(p.line) ?? []), p])
    const errHits: Hit[] = []
    const warnHits: Hit[] = []
    const lines = ctx.lines()
    for (const [line, list] of byLine) {
      const div = ctx.lineDiv(line)
      if (!div) continue
      const worst = list.find((p) => p.severity !== 'warning') ?? list[0]
      const isErr = worst.severity !== 'warning'
      div.classList.add(isErr ? 'p-err' : 'p-warn')
      const text = lines[line - 1] ?? ''
      for (const p of list) {
        const col = Math.min(Math.max(0, p.column - 1), text.length)
        const w = wordAt(text, col)
        const start = w ? w.start : /^\s*/.exec(text)![0].length
        const length = w ? w.word.length : Math.max(1, text.trimEnd().length - start)
        ;(p.severity === 'warning' ? warnHits : errHits).push({ line, col: start, length })
      }
      const lens = document.createElement('span')
      lens.className = `lens ${isErr ? 'err' : 'warn'}`
      lens.contentEditable = 'false'
      lens.append(iconEl(isErr ? 'error' : 'warning', 11), `${worst.message}${list.length > 1 ? `  (+${list.length - 1})` : ''}`)
      lens.title = 'Click for details and to ask the agent'
      lens.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        showProblem(list, lens)
      })
      div.append(lens)
    }
    highlight('mini-err', errHits)
    highlight('mini-warn', warnHits)
    scheduleRuler()
  }

  /** The member around `line`, or a few lines either side: what the agent needs to see. */
  function contextOf(line: number): [number, number] {
    const total = ctx.lines().length
    const member = folds
      .filter((f) => (f.kind === 'member' || f.kind === 'type') && f.start <= line && line <= f.end && f.end - f.start <= 120)
      .sort((a, b) => a.end - a.start - (b.end - b.start))[0]
    if (member) return [Math.max(1, member.start - 1), member.end]
    return [Math.max(1, line - 6), Math.min(total, line + 6)]
  }

  function questionFor(list: readonly Problem[]): string {
    const says = list.map((p) => `- ${p.severity === 'exception' ? 'Exception' : p.severity === 'error' ? `Error ${p.code ?? ''}`.trim() : `Warning ${p.code ?? ''}`.trim()}: ${p.message} (${p.path}:${p.line}${p.count > 1 ? `, ${p.count} times` : ''})`)
    return `Unity reports:\n${says.join('\n')}\nPlease find the cause and fix it.`
  }

  function showProblem(list: readonly Problem[], anchor: HTMLElement): void {
    probPop.replaceChildren()
    for (const p of list) {
      const row = document.createElement('div')
      row.className = 'msg'
      const icon = iconEl(p.severity === 'warning' ? 'warning' : 'error', 13)
      icon.classList.add(`sev-${p.severity}`)
      const text = document.createElement('span')
      text.textContent = p.message
      const where = document.createElement('span')
      where.className = 'where'
      where.textContent = `  ${p.code && p.severity !== 'exception' ? `${p.code} · ` : ''}line ${p.line}${p.count > 1 ? ` · ${p.count} times` : ''}`
      text.append(where)
      row.append(icon, text)
      probPop.append(row)
    }
    const acts = document.createElement('div')
    acts.className = 'acts'
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.textContent = 'Copy'
    copy.addEventListener('click', () => {
      void navigator.clipboard?.writeText(list.map((p) => p.message).join('\n'))
      probPop.classList.remove('open')
    })
    const ask = document.createElement('button')
    ask.type = 'button'
    ask.className = 'primary'
    ask.append(iconEl('chat', 13), 'Ask agent to fix')
    ask.addEventListener('click', () => {
      probPop.classList.remove('open')
      const [from, to] = contextOf(list[0].line)
      ctx.askAgent(from, to, questionFor(list))
    })
    acts.append(copy, ask)
    probPop.append(acts)
    probPop.classList.add('open')
    const rect = anchor.getBoundingClientRect()
    const height = probPop.offsetHeight
    probPop.style.top = `${rect.bottom + height + 8 > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4}px`
    probPop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - probPop.offsetWidth - 8))}px`
  }

  function openProblems(): void {
    if (!problems.length) {
      ctx.toast('No Unity errors or warnings since the last compile')
      return
    }
    const loc = ctx.location()
    const byFile = new Map<string, Problem[]>()
    for (const p of problems) byFile.set(p.path, [...(byFile.get(p.path) ?? []), p])
    const paths = [...byFile.keys()].sort((a, b) => Number(b === loc?.path) - Number(a === loc?.path))
    const items: PickerItem[] = []
    for (const path of paths) {
      const list = byFile.get(path)!
      const go = (p: Problem) => () => void openDeclaration({ path: p.path, line: p.line, column: p.column, kind: 'problem', preview: p.message })
      items.push({ label: fileName(path), detail: `${folderOf(path)} · ${list.length}`, glyph: FILE_GLYPH, file: true, filter: path, path, run: go(list[0]) })
      for (const p of list) {
        items.push({ label: p.message, detail: p.code ?? '', line: p.line, depth: 1, severity: p.severity, filter: `${path}\n${p.message}`, run: go(p) })
      }
    }
    const errors = problems.filter((p) => p.severity !== 'warning').length
    openPicker(`Unity problems · ${errors} ${errors === 1 ? 'error' : 'errors'}, ${problems.length - errors} ${problems.length - errors === 1 ? 'warning' : 'warnings'}`, items, 1, true)
  }

  orca.plugin.on('unity.changed', () => refreshProblems(0))

  // The watcher may stay silent on Windows while Unity holds the log open: every few seconds an
  // open, visible reader asks for the log's size and time, and rereads it only when they changed.
  let logStamp: string | null | undefined
  setInterval(async () => {
    if (document.visibilityState !== 'visible' || !ctx.location()) return
    try {
      const { stamp } = await orca.plugin.request('unity.logStamp', {})
      if (logStamp !== undefined && stamp !== logStamp) refreshProblems(0)
      logStamp = stamp
    } catch {
      // the worker restarts; try again next time
    }
  }, 3000)

  // ------------------------------------------------------------ Unity: prefabs and scenes using this script

  let unityRequest = 0
  let unityUses: { path: string; uses: UnityUse[]; details: Binding[]; partial: boolean } | null = null

  async function refreshUnity(): Promise<void> {
    const request = ++unityRequest
    const loc = ctx.location()
    if (!loc || !isCsharp() || !ctx.visionEnabled()) {
      unityUses = null
      return
    }
    try {
      const answer = await orca.plugin.request('unity.uses', { workspaceId: loc.workspaceId, path: loc.path })
      if (request !== unityRequest || ctx.location()?.path !== loc.path) return
      unityUses = answer.guid ? { path: loc.path, uses: answer.uses, details: answer.details, partial: answer.partial } : null
      drawVision()
      void nameAssets(request, loc.workspaceId)
    } catch {
      if (request === unityRequest) unityUses = null
    }
  }

  /** Fields that point to assets get the assets' names; finding them reads .meta files, so later. */
  async function nameAssets(request: number, workspaceId: string): Promise<void> {
    const rows = unityUses?.details.filter((d) => d.asset) ?? []
    if (!rows.length) return
    const guids = [...new Set(rows.map((d) => d.asset!.guid))]
    const answer = await orca.plugin.request('unity.names', { workspaceId, guids }).catch(() => null)
    if (!answer || request !== unityRequest) return
    for (const row of rows) row.value = answer.names[row.asset!.guid] ?? row.value
    drawVision()
  }

  /** The type a Unity script file is about: the one named like the file, else the first class. */
  function mainType(): CsSymbol | undefined {
    const name = fileName(ctx.location()?.path ?? '').replace(/\.cs$/i, '')
    return symbols.find((s) => TYPE_KINDS.has(s.kind) && s.name === name) ?? symbols.find((s) => s.kind === 'class')
  }

  function withUnity(items: VisionItem[]): VisionItem[] {
    const loc = ctx.location()
    const type = mainType()
    if (!ctx.visionEnabled() || !unityUses || !loc || unityUses.path !== loc.path || !type) return items
    const uses = unityUses.uses
    const index = new Map<string, Binding[]>()
    for (const row of unityUses.details) {
      const key = row.kind + ':' + row.name
      if (!index.has(key)) index.set(key, [])
      index.get(key)!.push(row)
    }
    const byLine = new Map(items.map(item => [item.line, item]))
    const end = folds.find(f => f.start === type.line && f.kind === 'type')?.end
    for (const symbol of symbols) {
      if (symbol.depth !== type.depth + 1 || symbol.line <= type.line) continue
      if (end && symbol.line > end) continue
      const rows = index.get(symbol.kind + ':' + symbol.name)
      if (!rows) continue
      const values = new Set(rows.map(r => r.asset ? r.asset.guid + r.asset.id : r.value))
      const text = symbol.kind === 'field'
        ? 'Inspector: ' + (values.size === 1 ? rows[0].value.slice(0, 60) : values.size + ' values')
        : rows.length + (rows.length === 1 ? ' Unity Event' : ' Unity Events')
      const existing = byLine.get(symbol.line)
      const hint = { text: text + (unityUses.partial ? ' …' : ''), bindings: rows, title: 'Saved Unity YAML · click for locations' }
      byLine.set(symbol.line, { line: symbol.line, parts: [hint, ...(existing?.parts ?? [])] })
    }
    items = [...byLine.values()]
    let part: VisionItem['parts'][number] | null = null
    if (uses.length) {
      part = { text: usesSummary(uses), icon: 'cube', title: 'Prefabs, scenes and assets with this script, by its GUID. Click for the list', unity: true }
    } else {
      const head = ctx.lines().slice(type.line - 1, type.line + 2).join(' ')
      if (/:\s*[^{]*\b(MonoBehaviour|NetworkBehaviour|ScriptableObject|StateMachineBehaviour)\b/.test(head)) {
        part = { text: 'not in prefabs or scenes', icon: 'cube', title: "No prefab, scene or asset references this script's GUID; it may still be added from code" }
      }
    }
    if (!part) return items
    const existing = items.find((i) => i.line === type.line)
    if (existing) return items.map((i) => (i === existing ? { ...i, parts: [part!, ...i.parts] } : i))
    return [...items, { line: type.line, parts: [part] }]
  }

  function openUnityUses(): void {
    const uses = unityUses?.uses ?? []
    openPicker(
      `Used in ${usesSummary(uses)}`,
      uses.map((u) => ({
        label: fileName(u.path),
        detail: `${folderOf(u.path)}${u.count > 1 ? ` · ${u.count} components` : ''}`,
        glyph: FILE_GLYPH,
        path: u.path,
        filter: u.path,
        run: () => void openFile(u.path)
      })),
      0,
      uses.length > 8
    )
  }

  // ------------------------------------------------------------ folding

  function hiddenLines(): Set<number> {
    const hidden = new Set<number>()
    for (const f of folds) if (folded.has(f.start) && !hidden.has(f.start)) for (let n = f.start + 1; n <= f.end; n++) hidden.add(n)
    return hidden
  }

  function applyFolds(): void {
    const hidden = hiddenLines()
    const starts = new Map(folds.map((f) => [f.start, f]))
    for (const ph of Array.from(ctx.codeBox.querySelectorAll('.fold-ph'))) ph.remove()
    const lines = ctx.lines()
    for (let n = 1; n <= lines.length; n++) {
      const div = ctx.lineDiv(n)
      if (!div) continue
      div.classList.toggle('hidden', hidden.has(n))
      const fold = starts.get(n)
      div.classList.toggle('foldable', !!fold)
      div.classList.toggle('folded', !!fold && folded.has(n))
      if (fold && folded.has(n) && !hidden.has(n)) {
        const ph = document.createElement('span')
        ph.className = 'fold-ph'
        ph.contentEditable = 'false'
        const count = fold.end - fold.start
        ph.textContent = fold.kind === 'usings' ? `… ${count} more` : fold.kind === 'comment' ? '/// …' : `{ … ${count} ${count === 1 ? 'line' : 'lines'} }`
        ph.title = 'Unfold'
        ph.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
          toggleFold(n)
        })
        div.append(ph)
      }
    }
    for (const cv of Array.from(ctx.codeBox.querySelectorAll('.cv'))) {
      const next = cv.nextElementSibling as HTMLElement | null
      cv.classList.toggle('hidden', !!next?.classList.contains('hidden'))
    }
    scheduleRuler()
  }

  function toggleFold(start: number): void {
    if (folded.has(start)) folded.delete(start)
    else folded.add(start)
    applyFolds()
    stickyKey = ''
    updateSticky()
  }

  /** The innermost fold that contains `line` (its own first line included). */
  function foldAround(line: number): Fold | undefined {
    let best: Fold | undefined
    for (const f of folds) if (f.start <= line && line <= f.end && (!best || f.end - f.start < best.end - best.start)) best = f
    return best
  }

  function unfoldAt(line: number): void {
    let changed = false
    for (const f of folds) {
      if (folded.has(f.start) && f.start < line && line <= f.end) {
        folded.delete(f.start)
        changed = true
      }
    }
    if (changed) applyFolds()
  }

  function foldAll(on: boolean): void {
    folded.clear()
    if (on) for (const f of folds) if (f.kind === 'member' || f.kind === 'comment' || f.kind === 'usings' || f.kind === 'region') folded.add(f.start)
    applyFolds()
    if (caret) unfoldAt(caret.line)
  }

  // ------------------------------------------------------------ sticky scroll (headers of the enclosing class and method)

  const sticky = document.createElement('div')
  sticky.className = 'sticky'
  const stickyIn = document.createElement('div')
  stickyIn.className = 'in'
  sticky.append(stickyIn)
  ctx.scrollBox.prepend(sticky)
  let stickyKey = ''
  const MAX_STICKY = 4

  /** Top of a line in the scroll box; folded (hidden) lines take the next shown line's. */
  function topOf(n: number): number {
    const total = ctx.lines().length
    for (let i = n; i <= total; i++) {
      const div = ctx.lineDiv(i)
      if (div && !div.classList.contains('hidden')) return div.offsetTop
    }
    return ctx.codeBox.offsetTop + ctx.codeBox.offsetHeight
  }

  /** The first line whose bottom is below `y`. */
  function lineAtY(y: number): number {
    let lo = 1
    let hi = ctx.lines().length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (topOf(mid + 1) <= y) lo = mid + 1
      else hi = mid
    }
    return Math.max(1, lo)
  }

  function scopesAt(line: number): CsSymbol[] {
    return folds
      .filter((f) => (f.kind === 'type' || f.kind === 'member') && f.start < line && line <= f.end)
      .sort((a, b) => a.start - b.start)
      .map((f) => symbols.find((s) => s.line === f.start))
      .filter((s): s is CsSymbol => !!s)
      .slice(0, MAX_STICKY)
  }

  function updateSticky(): void {
    const top = ctx.scrollBox.scrollTop
    const lh = ctx.lineDiv(1)?.offsetHeight || 20
    let chain: CsSymbol[] = []
    // The headers cover lines: look again under them until it settles.
    for (let pass = 0; pass < MAX_STICKY + 1; pass++) {
      const next = scopesAt(lineAtY(top + chain.length * lh + 1))
      const same = next.length === chain.length && next.every((s, i) => s === chain[i])
      chain = next
      if (same) break
    }
    stickyIn.style.width = `${ctx.scrollBox.clientWidth}px`
    const key = chain.map((s) => s.line).join(',')
    if (key === stickyKey) return
    stickyKey = key
    stickyIn.replaceChildren()
    for (const s of chain) {
      const src = ctx.lineDiv(s.line)
      if (!src) continue
      const row = src.cloneNode(true) as HTMLElement
      row.classList.remove('cur', 'flash', 'foldable', 'folded', 'hidden', 'g-add', 'g-mod', 'g-del', 'g-del-top')
      for (const el of Array.from(row.querySelectorAll('.hier, .fold-ph'))) el.remove()
      row.title = `Line ${s.line}`
      row.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        jumpLocal(s.line)
      })
      stickyIn.append(row)
    }
  }

  // ------------------------------------------------------------ indent guides, matching bracket

  function applyGuides(): void {
    for (const el of Array.from(ctx.codeBox.querySelectorAll('.ig'))) el.remove()
    const unit = indentUnit(ctx.lines())
    const levels = indentLevels(ctx.lines(), unit)
    levels.forEach((level, i) => {
      if (level <= 0) return
      const div = ctx.lineDiv(i + 1)
      if (!div) return
      const guide = document.createElement('span')
      guide.className = 'ig'
      guide.style.width = `${level * unit}ch`
      if (unit !== 4) guide.style.backgroundImage = `repeating-linear-gradient(to right, var(--reader-guide) 0 1px, transparent 1px ${unit}ch)`
      div.prepend(guide)
    })
  }

  function showBracket(): void {
    const pair = caret && matchBracket(code, caret.line, caret.col)
    highlight('mini-bracket', pair ? [pair.a, pair.b] : [])
  }

  // ------------------------------------------------------------ marks on the scrollbar

  const ruler = document.createElement('div')
  ruler.className = 'ruler'
  document.body.append(ruler)
  let rulerFrame = 0

  function scheduleRuler(): void {
    if (rulerFrame) return
    rulerFrame = requestAnimationFrame(() => {
      rulerFrame = 0
      drawRuler()
    })
  }

  function drawRuler(): void {
    const box = ctx.scrollBox
    const rect = box.getBoundingClientRect()
    const barWidth = box.offsetWidth - box.clientWidth
    const width = Math.max(barWidth, 10)
    const height = box.clientHeight
    Object.assign(ruler.style, { left: `${rect.right - width}px`, top: `${rect.top}px`, width: `${width}px`, height: `${height}px` })
    ruler.replaceChildren()
    const total = box.scrollHeight
    if (!total || !ctx.lines().length) return
    // Leave room for the scrollbar's arrow buttons, when it has them.
    const pad = barWidth ? Math.min(barWidth, 14) : 0
    const track = height - 2 * pad
    const scale = track / total
    const lh = ctx.lineDiv(1)?.offsetHeight || 20
    const add = (cls: string, from: number, to: number) => {
      const i = document.createElement('i')
      i.className = cls
      const y = pad + topOf(from) * scale
      i.style.top = `${Math.round(y)}px`
      i.style.height = `${Math.max(2, Math.round((topOf(to) + lh) * scale + pad - y))}px`
      ruler.append(i)
    }
    const runs = (lines: number[], cls: string) => {
      const sorted = [...lines].sort((a, b) => a - b)
      for (let i = 0; i < sorted.length; ) {
        let j = i
        while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
        add(cls, sorted[i], sorted[j])
        i = j + 1
      }
    }
    const f = caret && foldAround(caret.line)
    const scope = caret && folds.filter((x) => (x.kind === 'member' || x.kind === 'type') && x.start <= caret!.line && caret!.line <= x.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0]
    if (scope ?? f) add('scope', (scope ?? f)!.start, (scope ?? f)!.end)
    if (marks) {
      runs(marks.added, 'add')
      runs(marks.modified, 'mod')
      for (const n of marks.deleted) add('del', Math.max(1, n), Math.max(1, n))
    }
    for (const p of problemsHere()) add(p.severity === 'warning' ? 'warn' : 'err', p.line, p.line)
    const hits = shown['mini-find'] ?? []
    let lastY = -1
    for (const h of hits) {
      const y = Math.round(topOf(h.line) * scale)
      if (y === lastY) continue
      lastY = y
      add('hit', h.line, h.line)
    }
    if (caret) {
      const i = document.createElement('i')
      i.className = 'cur'
      i.style.top = `${Math.round(pad + topOf(caret.line) * scale)}px`
      ruler.append(i)
    }
  }

  let scrollFrame = 0
  ctx.scrollBox.addEventListener('scroll', () => {
    hideQuick()
    if (scrollFrame) return
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0
      updateSticky()
    })
  })
  window.addEventListener('resize', () => {
    updateSticky()
    scheduleRuler()
  })
  new ResizeObserver(scheduleRuler).observe(ctx.scrollBox)

  // ------------------------------------------------------------ quick info on hover

  const quick = document.createElement('div')
  quick.className = 'quick'
  document.body.append(quick)
  let quickTimer: ReturnType<typeof setTimeout> | undefined
  let quickWord = ''
  let quickToken = 0
  const KEYWORDS = new Set(('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while var async await get set value nameof dynamic yield where partial record init required when').split(' '))

  function hideQuick(): void {
    clearTimeout(quickTimer)
    quickToken++
    quickWord = ''
    quick.classList.remove('open')
  }

  function showQuick(info: { kind?: SymbolKind; signature: string; doc?: string; where: string }, rect: DOMRect): void {
    quick.replaceChildren()
    const sig = document.createElement('div')
    sig.className = 'sig'
    const code = document.createElement('span')
    code.append(ctx.colorize(info.signature))
    if (info.kind) sig.append(symbolIcon(info.kind, null, 15))
    sig.append(code)
    quick.append(sig)
    if (info.doc) {
      const doc = document.createElement('div')
      doc.className = 'doc'
      doc.textContent = info.doc
      quick.append(doc)
    }
    const where = document.createElement('div')
    where.className = 'where'
    where.textContent = info.where
    quick.append(where)
    quick.classList.add('open')
    const below = rect.bottom + 6
    const height = quick.offsetHeight
    quick.style.top = `${below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below}px`
    quick.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - quick.offsetWidth - 8))}px`
  }

  async function quickInfo(at: Point, rect: DOMRect): Promise<void> {
    if (!isCsharp()) return
    const lines = ctx.lines()
    const w = wordAt(lines[at.line - 1] ?? '', at.col)
    if (!w || KEYWORDS.has(w.word)) return
    if (!(code[at.line - 1] ?? '').slice(w.start, w.start + w.word.length).trim()) return
    const token = ++quickToken
    const local = declarationsOf(w.word, symbols).filter((s) => s.kind !== 'namespace')
    const loc = ctx.location()
    if (local.length) {
      const s = local[0]
      if (s.line === at.line) return // the declaration itself
      showQuick({ kind: s.kind, signature: signatureAt(lines, s.line), doc: docAbove(lines, s.line), where: `${loc?.path.split('/').pop() ?? 'this file'}:${s.line}${local.length > 1 ? ` · ${local.length - 1} more` : ''}` }, rect)
      return
    }
    if (!loc || !/^[A-Z]/.test(w.word)) return // locals and parameters are declared in this file
    try {
      const answer = await orca.plugin.request('reader.declarations', { workspaceId: loc.workspaceId, name: w.word })
      if (token !== quickToken || !answer.declarations.length) return
      const d = answer.declarations[0]
      const more = answer.declarations.length - 1
      showQuick({ kind: d.kind as SymbolKind, signature: d.signature ?? d.preview, doc: d.doc, where: `${d.path}:${d.line}${more ? ` · ${more} more` : ''}` }, rect)
    } catch {
      // no quick info is fine
    }
  }

  // ------------------------------------------------------------ mouse

  /** Ctrl or Cmd held: a click goes to the declaration or lists the usages. */
  const linkKey = (e: MouseEvent) => e.ctrlKey || e.metaKey

  function pointFromMouse(e: MouseEvent): Point | null {
    const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null }
    const range = doc.caretRangeFromPoint?.(e.clientX, e.clientY)
    if (!range || !ctx.codeBox.contains(range.startContainer)) return null
    return ctx.pointOf(range.startContainer, range.startOffset)
  }

  function showUsages(at: Point): void {
    const line = ctx.lines()[at.line - 1] ?? ''
    const w = wordAt(line, at.col)
    // Words in comments and strings are blank in `code`: no highlight there.
    if (!w || !(code[at.line - 1] ?? '').slice(w.start, w.start + w.word.length).trim()) {
      highlight('mini-usage', [])
      return
    }
    highlight('mini-usage', findAll(code, w.word, { caseSensitive: true, wholeWord: true, limit: 2000 }))
  }

  ctx.scrollBox.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    hideQuick()
    const target = e.target as HTMLElement
    if (target.classList?.contains('ln')) {
      const left = parseFloat(getComputedStyle(target).paddingLeft)
      if (e.offsetX < left) {
        // The gutter (numbers, change marks, fold arrows): never start a selection.
        const gutter = left - 46
        const line = Number(target.dataset.n)
        const marked = target.classList.contains('g-add') || target.classList.contains('g-mod') || target.classList.contains('g-del') || target.classList.contains('g-del-top')
        if (marked && e.offsetX >= gutter + 4 && e.offsetX < gutter + 16) void showHunk(target.classList.contains('g-del-top') ? 0 : line, target)
        else if (target.classList.contains('foldable') && e.offsetX >= gutter + 14 && e.offsetX < gutter + 30) toggleFold(line)
        e.preventDefault()
        return
      }
    }
    const at = pointFromMouse(e)
    if (!at) return
    caret = at
    if (linkKey(e)) {
      e.preventDefault()
      highlight('mini-link', [])
      // After this event: its other listeners close an open list.
      setTimeout(() => void goToDeclaration(at, true), 0)
    }
  })
  ctx.scrollBox.addEventListener('mouseup', () => {
    const selection = document.getSelection()
    if (caret && (!selection || selection.isCollapsed)) showUsages(caret)
    else highlight('mini-usage', [])
    showBracket()
    scheduleRuler()
  })
  ctx.scrollBox.addEventListener('mousemove', (e) => {
    const t = e.target as HTMLElement
    const inGutter = !!t.classList?.contains('ln') && e.offsetX < parseFloat(getComputedStyle(t).paddingLeft)
    ctx.codeBox.classList.toggle('gutter-hover', inGutter || !!t.classList?.contains('hier'))
    const linking = linkKey(e) && isCsharp()
    ctx.codeBox.classList.toggle('linking', linking)
    if (!linking) {
      if (shown['mini-link']?.length) highlight('mini-link', [])
      if (e.buttons || picker.classList.contains('open')) return hideQuick()
      const at = pointFromMouse(e)
      const w = at && wordAt(ctx.lines()[at.line - 1] ?? '', at.col)
      const key = at && w ? `${at.line}:${w.start}` : ''
      if (key === quickWord) return
      hideQuick()
      quickWord = key
      if (!at || !w) return
      const hit = { line: at.line, col: w.start, length: w.word.length }
      quickTimer = setTimeout(() => {
        const rect = rangeOf(hit)?.getBoundingClientRect()
        if (rect) void quickInfo(at, rect)
      }, 550)
      return
    }
    hideQuick()
    const at = pointFromMouse(e)
    const w = at && wordAt(ctx.lines()[at.line - 1] ?? '', at.col)
    highlight('mini-link', at && w ? [{ line: at.line, col: w.start, length: w.word.length }] : [])
  })
  // Shift pressed twice, alone (Rider's "search everywhere"); Orca keeps Ctrl+T for terminals.
  let lastShift = 0
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Shift') {
      lastShift = 0
      return
    }
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
    const now = Date.now()
    if (now - lastShift < 400) {
      lastShift = 0
      if (!picker.classList.contains('open')) void openGoTo(false)
    } else lastShift = now
  })
  ctx.scrollBox.addEventListener('mouseleave', () => {
    hideQuick()
    ctx.codeBox.classList.remove('gutter-hover')
  })
  ctx.scrollBox.addEventListener('scroll', hideDiff)

  // Files changed on disk: marks, hints and the "go to" list may be out of date.
  orca.plugin.on('project.changed', ({ workspaceId, paths, git, assets }) => {
    const loc = ctx.location()
    if (!loc || loc.workspaceId !== workspaceId) return
    if (git) refreshMarks(200)
    if (paths.some(p => /\.(unity|prefab|asset|cs\.meta)$/i.test(p))) void refreshUnity()
    if (assets) return
    goIndex = null
    refreshHier(1500)
    refreshVision(1200)
  })
  document.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      ctx.codeBox.classList.remove('linking')
      highlight('mini-link', [])
    }
  })

  // ------------------------------------------------------------ api

  return {
    afterRender() {
      applyGuides()
      decor.afterRender()
      drawVision()
      applyFolds()
      applyHier()
      stickyKey = ''
      updateSticky()
      for (const [name, hits] of Object.entries(shown)) highlight(name, hits)
      applyMarks()
      applyDiff()
      applyProblems()
      scheduleRuler()
    },
    onDocument() {
      const lines = ctx.lines()
      const lang = ctx.language()
      code = lang.cLike ? codeOnly(lines) : lines.slice()
      symbols = lang.id === 'csharp' ? outline(lines) : []
      decor.onDocument()
      folds = lang.id === 'csharp' ? foldRanges(lines, symbols) : lang.braces ? braceFolds(code) : indentFolds(lines)
      if (lang.id !== 'csharp') {
        hierMarks = []
        vision = []
      }
      const starts = new Set(folds.map((f) => f.start))
      for (const start of Array.from(folded)) if (!starts.has(start)) folded.delete(start)
      if (firstDocument) {
        // As in Rider: the usings start folded.
        for (const f of folds) if (f.kind === 'usings') folded.add(f.start)
        firstDocument = false
      }
      if (find.classList.contains('open')) runFind(caret?.line ?? 1)
      highlight('mini-usage', [])
      highlight('mini-bracket', [])
      refreshMarks(150, false)
      refreshVision(800)
      refreshHier(1500)
    },
    onLocation() {
      refreshMarks(0)
      refreshVision(0)
      refreshProblems(0)
      void refreshUnity()
      refreshHier(0)
    },
    unfoldAt,
    goTo: () => void openGoTo(false),
    searchProject: openProjectSearch,
    goToLine: openGoToLine,
    caret: () => caret,
    setCaret(p) {
      caret = p
    },
    eventCount(name) {
      return unityUses?.details.filter(d => d.kind === 'method' && d.name === name).length ?? 0
    },
    folds: () => folds,
    scopeAt(line) {
      return folds
        .filter((f) => (f.kind === 'type' || f.kind === 'member') && f.start <= line && line <= f.end)
        .sort((a, b) => a.start - b.start)
        .map((f) => symbols.find((s) => s.line === f.start))
        .filter((s): s is CsSymbol => !!s)
    },
    onKey(e) {
      const ctrl = e.ctrlKey || e.metaKey
      hideQuick()
      if (e.key === 'Escape' && diffPop.classList.contains('open')) {
        hideDiff()
      } else if (ctrl && !e.altKey && e.code === 'KeyN') {
        void openGoTo(e.shiftKey)
      } else if (ctrl && !e.shiftKey && !e.altKey && e.code === 'KeyE') {
        void openRecent().catch((error: Error) => ctx.toast(error.message))
      } else if (e.altKey && !ctrl && !e.shiftKey && e.code === 'KeyE') {
        void openPlaces().catch((error: Error) => ctx.toast(error.message))
      } else if (ctrl && !e.shiftKey && !e.altKey && e.code === 'KeyG') {
        openGoToLine()
      } else if (ctrl && !e.shiftKey && !e.altKey && e.code === 'KeyF') {
        openFind()
      } else if (ctrl && !e.shiftKey && !e.altKey && e.code === 'KeyH') {
        openReplace()
      } else if (ctrl && e.shiftKey && !e.altKey && e.code === 'KeyH') {
        ctx.toast('Replace in all scripts: the Scripts panel → search text → Replace')
      } else if (ctrl && e.shiftKey && !e.altKey && e.code === 'KeyF') {
        openProjectSearch()
      } else if (ctrl && e.altKey && !e.shiftKey && e.code === 'KeyB') {
        void goToInheritors()
      } else if (ctrl && e.shiftKey && (e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        foldAll(true)
      } else if (ctrl && e.shiftKey && (e.code === 'Equal' || e.code === 'NumpadAdd')) {
        foldAll(false)
      } else if (ctrl && e.shiftKey && e.code === 'BracketLeft') {
        const f = caret && foldAround(caret.line)
        if (f) {
          folded.add(f.start)
          applyFolds()
          ctx.setCurrent(f.start)
        }
      } else if (ctrl && e.shiftKey && e.code === 'BracketRight') {
        const f = caret && foldAround(caret.line)
        if (f && folded.has(f.start)) toggleFold(f.start)
      } else if (ctrl && e.key === 'F12') {
        openStructure()
      } else if ((e.key === 'F12' && e.shiftKey && !ctrl) || (e.key === 'F7' && e.altKey)) {
        if (caret) usagesAt(caret)
      } else if (e.key === 'F12' && e.altKey && !ctrl) {
        if (caret) void peekDeclaration(caret)
      } else if (e.key === 'F12' && !ctrl) {
        if (caret) void goToDeclaration(caret)
      } else if (e.key === 'F7' && !ctrl && !e.altKey) {
        stepChange(e.shiftKey)
      } else if (e.key === 'Escape' && probPop.classList.contains('open')) {
        probPop.classList.remove('open')
      } else if (e.key === 'F3') {
        if (!find.classList.contains('open')) openFind()
        else step(e.shiftKey)
      } else if (e.altKey && !ctrl && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        void travel(e.key === 'ArrowLeft' ? -1 : 1).catch((error: Error) => ctx.toast(error.message))
      } else if (e.key === 'Escape' && find.classList.contains('open')) {
        closeFind()
      } else if (e.key === 'Escape' && diffOn) {
        toggleDiff(false)
      } else if (e.key === 'Escape' && (shown['mini-usage']?.length ?? 0) > 0) {
        highlight('mini-usage', [])
      } else {
        return false
      }
      e.preventDefault()
      return true
    }
  }
}
