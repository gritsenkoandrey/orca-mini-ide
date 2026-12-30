// Mini IDE code reader: code in VS Code's or Rider's colors, edited in place, and "add to chat"
// for a selection, as in Cursor. Orca gives this frame the document but no path, so the worker
// finds the file by the text's fingerprint (src/lib/fingerprint.ts).
import { fingerprint } from '../src/lib/fingerprint'
import { lineRange, sameSnippet, snippetsMessage, type Snippet } from '../src/lib/snippet'
import type { ChatTargetInfo, ReaderLocation } from '../src/protocol'
import type { JsonValue } from 'orca'
import { installNavigation, NAVIGATION_CSS } from './navigate'
import type { DecorOption } from './decorview'
import { installUnityBar, UNITY_BAR_CSS } from './unitybar'
import { postfix } from '../src/lib/postfix'
import { installRename, RENAME_CSS } from './rename'
import { installComplete, COMPLETE_CSS } from './complete'
import { insertionOf, wordsOf } from '../src/lib/completion'
import { actions, aiActionsDialog, historyDialog, ACTION_CSS } from './actions'
import { DEFAULT_AI_ACTIONS, fillPrompt, parseAiActions } from '../src/lib/aiactions'
import { expandSelection } from './smartselect'
import { codeOnly, declarationHead, outline, foldRanges, wordAt } from '../src/lib/csharp'
import { expandTemplate, loopVariable, shiftRanges, templatesAt, type Range as TextRange } from '../src/lib/templates'
import { KEYWORD_SAMPLE, keywordStyles, pullParens, putParensBack, repairKeywords, type KeywordStyles } from './keywords'
import { kindOf, type TypeKind } from '../src/lib/typekinds'
import { dedent, pick, type Picked, type Point } from './selection'
import * as te from './textedit'
import type { Sel } from './textedit'
import { ALL_THEMES, THEME_CHOICES, themeFor, tokenColor } from './themes'
import { fileIcon, iconEl, svg, symbolIcon } from './icons'
import { LANGUAGES, languageOfPath, sniffLanguage, type Language } from '../src/lib/languages'
import * as shiki from './vendor/shiki.js'
import { createHighlighterCore, createJavaScriptRegexEngine, langCsharp, type HighlighterCore, type ThemedToken } from './vendor/shiki.js'

/** Grammars by Shiki id, loaded when a file of that language first opens. */
const GRAMMARS: Record<string, unknown> = {
  csharp: shiki.langCsharp,
  shaderlab: shiki.langShaderlab,
  hlsl: shiki.langHlsl,
  glsl: shiki.langGlsl,
  json: shiki.langJson,
  jsonc: shiki.langJsonc,
  xml: shiki.langXml,
  yaml: shiki.langYaml,
  css: shiki.langCss,
  markdown: shiki.langMarkdown,
  javascript: shiki.langJavascript,
  typescript: shiki.langTypescript,
  python: shiki.langPython,
  shellscript: shiki.langShellscript,
  powershell: shiki.langPowershell,
  bat: shiki.langBat,
  ini: shiki.langIni,
  rust: shiki.langRust,
  go: shiki.langGo,
  c: shiki.langC,
  cpp: shiki.langCpp,
  java: shiki.langJava,
  kotlin: shiki.langKotlin,
  swift: shiki.langSwift,
  dart: shiki.langDart,
  zig: shiki.langZig,
  tsx: shiki.langTsx,
  jsx: shiki.langJsx,
  html: shiki.langHtml,
  lua: shiki.langLua,
  gdscript: shiki.langGdscript,
  sql: shiki.langSql,
  toml: shiki.langToml,
  proto: shiki.langProto,
  graphql: shiki.langGraphql
}

/** Whether `id` can color now; starts loading its grammar when not. */
function grammarReady(id: string): boolean {
  if (!highlighter || id === 'text') return false
  if (highlighter.getLoadedLanguages().includes(id)) return true
  const grammar = GRAMMARS[id]
  if (grammar && !loadingGrammars.has(id)) {
    loadingGrammars.add(id)
    void highlighter
      .loadLanguage(grammar)
      .then(() => {
        if (state.language.id === id) void render(true)
      })
      .catch((e) => console.warn('grammar failed', id, e))
  }
  return false
}
const loadingGrammars = new Set<string>()
/** Above this many lines the file shows uncolored first and gets its colors a moment later. */
const QUICK_LINES = 1500
const CHAT_KEY = 'reader.chat'
/** Fragments waiting to go to a chat, shared by every reader tab (Cursor's context chips). */
const FRAGMENTS_KEY = 'reader.fragments'
const MAX_FRAGMENTS = 12
const QUESTION_MAX = 4000

type Typography = { cssFontFamily: string; fontSize: number; lineHeight: number; fontLigatures: boolean; wordWrap: 'on' | 'off' }

const state = {
  text: '',
  lines: [] as string[],
  location: null as ReaderLocation | null,
  scheme: 'dark' as 'light' | 'dark',
  themeChoice: 'auto' as unknown,
  fontSize: 0,
  typography: null as Typography | null,
  current: 0,
  fragments: [] as Snippet[],
  chats: [] as ChatTargetInfo[],
  renderToken: 0,
  language: LANGUAGES.csharp as Language,
  /** The last document version Orca sent; edits are made against it. */
  version: 0,
  readOnly: false,
  /** Hints above types and members (the readerCodeVision setting). */
  vision: true,
  /** Bracket colors and color swatches (settings). */
  decor: { rainbow: true, swatches: true } as Record<DecorOption, boolean>
}

let highlighter: HighlighterCore | null = null
const highlighterReady = createHighlighterCore({
  themes: ALL_THEMES,
  langs: [langCsharp],
  engine: createJavaScriptRegexEngine({ forgiving: true })
}).then((h) => (highlighter = h))

// ---------------------------------------------------------------- page

const style = document.createElement('style')
style.textContent = `
  :root { color-scheme: dark; }
  html, body { margin: 0; height: 100%; }
  body { display: flex; flex-direction: column; font-family: var(--orca-font-sans, system-ui); font-size: 12px; background: var(--reader-bg); }
  .icon { display: block; flex: none; }
  .ic, .sym { display: inline-flex; align-items: center; justify-content: center; flex: none; }
  header { display: flex; align-items: center; gap: 6px; padding: 3px 6px 3px 10px; min-height: 30px; box-sizing: border-box;
    border-bottom: 1px solid var(--reader-border); background: var(--reader-bg); color: var(--reader-muted); flex: none; }
  header .path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
  header .path.known { direction: rtl; }
  header .path b { color: var(--reader-fg); font-weight: 600; }
  header .path .slash { opacity: .5; margin: 0 3px; }
  header .tools { display: flex; align-items: center; gap: 2px; flex: none; }
  header .sep { width: 1px; height: 16px; background: var(--reader-border); margin: 0 4px; }
  .ib { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 24px; padding: 0; border: 0; border-radius: 5px;
    background: transparent; color: var(--reader-muted); cursor: pointer; transition: background-color .12s, color .12s; }
  .ib:hover { background: var(--reader-hover); color: var(--reader-fg); }
  .ib.on { background: var(--reader-hover); color: var(--reader-accent); }
  header .theme { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 2px 0 6px; border-radius: 5px; cursor: pointer; }
  header .theme:hover { background: var(--reader-hover); color: var(--reader-fg); }
  header select, .bar select { background: transparent; color: inherit; border: 0; font: inherit; padding: 1px 2px; cursor: pointer; outline: none; }
  header select option, .bar select option, .bar select optgroup { background: var(--reader-pop); color: var(--reader-fg); }
  @media (max-width: 640px) { header .theme select { width: 18px; } }
  #scroll:focus { outline: none; }
  #scroll { flex: 1; overflow: auto; background: var(--reader-bg); position: relative; }
  #code { font-family: var(--reader-font); font-size: var(--reader-size); line-height: var(--reader-lh);
    color: var(--reader-fg); padding: 6px 0 40vh; min-width: max-content; tab-size: 4;
    font-variant-ligatures: var(--reader-liga); }
  #code.wrap { min-width: 0; }
  #code, .sticky .in { --code-left: calc(var(--gutter) + 46px); }
  .ln { display: block; white-space: pre; padding-left: var(--code-left); padding-right: 24px; position: relative; min-height: var(--reader-lh); }
  #code.wrap .ln { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ln::before { content: attr(data-n); position: absolute; left: 0; width: calc(var(--gutter) + 8px); text-align: right;
    color: var(--reader-ln); user-select: none; -webkit-user-select: none; }
  .ln.cur { background: var(--reader-cur); }
  .ln.cur::before { color: var(--reader-ln-cur); }
  .ln.bm::before { color: #fff; background: color-mix(in srgb, #3794ff 70%, transparent); border-radius: 3px; }
  .ln.flash { animation: flash 1.4s ease-out; }
  @keyframes flash { 0% { background-color: var(--reader-sel); } 100% { background-color: transparent; } }
  #code ::selection { background: var(--reader-sel); }
  .i { font-style: italic; } .b { font-weight: bold; } .u { text-decoration: underline; }
  #add { position: absolute; z-index: 5; display: none; align-items: center; gap: 6px; padding: 4px 6px 4px 8px; border-radius: 7px;
    border: 1px solid var(--reader-border); background: var(--reader-pop); color: var(--reader-fg); font: 12px var(--orca-font-sans, system-ui);
    cursor: pointer; box-shadow: 0 6px 18px rgba(0,0,0,.35); animation: pop-in .12s ease-out; }
  #add:hover { border-color: var(--reader-accent); }
  #add .ic { color: var(--reader-accent); }
  kbd { font: 10.5px var(--orca-font-sans, system-ui); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--reader-border);
    background: var(--reader-bg); color: var(--reader-muted); white-space: nowrap; }
  @keyframes pop-in { from { opacity: 0; transform: translateY(-4px) scale(.98); } to { opacity: 1; transform: none; } }
  .bar { flex: none; display: none; padding: 8px 10px 10px; background: var(--reader-bg); }
  .bar.open { display: block; animation: pop-in .14s ease-out; }
  .bar .card { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px; border: 1px solid var(--reader-border);
    background: var(--reader-pop); color: var(--reader-fg); box-shadow: 0 8px 24px rgba(0,0,0,.28); }
  .bar .card:focus-within { border-color: var(--reader-accent); }
  .bar .row { display: flex; align-items: center; gap: 6px; }
  .bar .first { display: flex; align-items: center; gap: 4px; flex: none; color: var(--reader-muted); font-size: 11px; cursor: pointer; }
  .bar .first input { margin: 0; }
  .bar .chips { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
  .bar .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 2px 2px 5px; border-radius: 6px; border: 1px solid var(--reader-border);
    background: var(--reader-bg); font-family: var(--reader-font); font-size: 11px; color: var(--reader-fg); max-width: 100%; cursor: default; }
  .bar .chip:hover { border-color: var(--reader-accent); }
  .bar .chip .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar .chip .lines { color: var(--reader-muted); }
  .bar .chip button { display: inline-flex; border: 0; padding: 2px; border-radius: 4px; background: transparent; color: var(--reader-muted); cursor: pointer; }
  .bar .chip button:hover { color: var(--reader-fg); background: var(--reader-hover); }
  .bar .grow { flex: 1; min-width: 0; }
  .bar textarea { resize: none; min-height: 36px; max-height: 30vh; background: transparent; color: var(--reader-fg); border: 0; outline: none;
    padding: 2px 2px; font: 12.5px/1.45 var(--orca-font-sans, system-ui); }
  .bar textarea::placeholder { color: var(--reader-muted); }
  .bar .agent { display: inline-flex; align-items: center; gap: 4px; max-width: 55%; padding: 2px 4px 2px 7px; border-radius: 6px;
    border: 1px solid var(--reader-border); color: var(--reader-muted); }
  .bar .agent:hover { color: var(--reader-fg); }
  .bar .agent select { min-width: 0; max-width: 100%; text-overflow: ellipsis; }
  .bar button.ghost { font: inherit; padding: 3px 8px; border-radius: 6px; border: 0; background: transparent; color: var(--reader-muted); cursor: pointer; }
  .bar button.ghost:hover { color: var(--reader-fg); background: var(--reader-hover); }
  .bar button.send { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; border: 0;
    background: var(--reader-accent); color: #fff; cursor: pointer; transition: transform .1s, opacity .1s; }
  .bar button.send:hover { transform: scale(1.06); }
  .bar button:disabled { opacity: .45; cursor: default; transform: none; }
  .bar .note { color: var(--reader-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar .note.bad { color: #f14c4c; }
  .peek { position: fixed; z-index: 9; display: none; max-width: min(640px, 90vw); max-height: 40vh; overflow: hidden; border-radius: 8px;
    background: var(--reader-pop); border: 1px solid var(--reader-border); box-shadow: 0 8px 24px rgba(0,0,0,.4); pointer-events: none; }
  .peek.open { display: block; animation: pop-in .1s ease-out; }
  .peek .head { padding: 4px 10px; color: var(--reader-muted); border-bottom: 1px solid var(--reader-border); font-size: 11px; }
  .peek pre { margin: 0; padding: 6px 10px; font-family: var(--reader-font); font-size: calc(var(--reader-size) - 1px); color: var(--reader-fg); background: var(--reader-bg); }
  footer { flex: none; display: flex; align-items: center; gap: 2px; height: 22px; padding: 0 6px; border-top: 1px solid var(--reader-border);
    background: var(--reader-bg); color: var(--reader-muted); font-size: 11px; white-space: nowrap; overflow: hidden; }
  footer .st { display: inline-flex; align-items: center; gap: 4px; padding: 0 6px; height: 100%; border-radius: 3px; }
  footer .st:empty { display: none; }
  footer .st.link { cursor: pointer; }
  footer .st.link:hover { background: var(--reader-hover); color: var(--reader-fg); }
  .slot { display: inline-flex; align-items: center; gap: 2px; }
  .slot:empty + .sep { display: none; }
  #caret { position: absolute; width: 2px; margin-left: -1px; background: var(--reader-caret); pointer-events: none; z-index: 4; display: none; }
  #caret.on { display: block; animation: blink 1.1s steps(1) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
  #code { cursor: text; }
  footer .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  footer .scope .sym { margin-right: 1px; }
  footer .scope .sepr { opacity: .5; margin: 0 2px; }
  .keyspop { position: fixed; z-index: 9; top: 34px; right: 8px; display: none; padding: 10px 12px; border-radius: 10px; width: min(460px, 92vw);
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); box-shadow: 0 10px 30px rgba(0,0,0,.45); }
  .keyspop.open { display: block; animation: pop-in .12s ease-out; }
  .keyspop h4 { margin: 0 0 6px; font-size: 11px; font-weight: 600; color: var(--reader-muted); text-transform: uppercase; letter-spacing: .04em; }
  .keyspop dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; align-items: center; }
  .keyspop dt { text-align: right; }
  .keyspop dd { margin: 0; color: var(--reader-fg); }
  #toast { position: fixed; right: 12px; bottom: 32px; display: none; align-items: center; gap: 8px; padding: 7px 12px; border-radius: 8px;
    background: var(--reader-pop); color: var(--reader-fg); border: 1px solid var(--reader-border); z-index: 10; box-shadow: 0 8px 24px rgba(0,0,0,.35);
    max-width: min(520px, 80vw); }
  #toast.open { display: flex; animation: pop-in .14s ease-out; }
  #toast .ic { color: var(--reader-accent); }
`
style.textContent += NAVIGATION_CSS + UNITY_BAR_CSS + RENAME_CSS + COMPLETE_CSS + ACTION_CSS
document.head.append(style)

const SHORTCUTS: [string, string][] = [
  ['Alt+Enter', 'Quick Actions · Local History'],
  ['.null / .log + Tab', 'C# postfix templates'],
  ['Shift Shift · Ctrl+N', 'Go to type, member or file'],
  ['Ctrl+Shift+N', 'Go to file'],
  ['Ctrl+E', 'Recent files'],
  ['Ctrl+F · F3', 'Find in file'],
  ['Ctrl+Shift+F', 'Find in project'],
  ['F12', 'Go to declaration'],
  ['Ctrl+click', 'Field: usages, class or method: declaration'],
  ['Shift+F12 · Alt+F7', 'Find usages'],
  ['Ctrl+Alt+B', 'Inheritors and implementations'],
  ['Alt+← · Alt+→', 'Back / forward, across files'],
  ['Alt+E', 'Recent places'],
  ['Alt+F12', 'Peek at the declaration here'],
  ['Shift+Alt+→ · Shift+Alt+←', 'Select more / less by meaning'],
  ['Ctrl+F12', 'File structure'],
  ['Ctrl+L', 'Add selection to chat'],
  ['Ctrl+Shift+[ · ]', 'Fold / unfold block'],
  ['Ctrl+Shift+− · =', 'Fold / unfold all'],
  ['Ctrl+= · Ctrl+− · Ctrl+0', 'Font size'],
  ['Type anywhere', 'Edit the file; Ctrl+S saves'],
  ['Ctrl+Z · Ctrl+Y', 'Undo / redo'],
  ['Tab · Shift+Tab', 'Indent / outdent the selected lines'],
  ['Ctrl+D', 'Duplicate the line or the selection'],
  ['Ctrl+Space', 'Complete the word (opens by itself while typing)'],
  ['Ctrl+H', 'Replace in the file'],
  ['F2 · Shift+F6', 'Rename in all scripts (and the file with its .meta)'],
  ['Ctrl+/', 'Comment or uncomment the lines'],
  ['Alt+↑ · Alt+↓', 'Move the lines up or down'],
  ['F11 · Shift+F11', 'Set a bookmark / go to the next one (also Ctrl+Alt+K / L)'],
  ['F7 · Shift+F7', 'Next / previous change against the last commit'],
  ['Click a gutter mark', 'What the change replaced']
]

document.body.innerHTML = `
  <header>
    <span id="fileIcon"></span>
    <span class="path" id="path">…</span>
    <span class="tools">
      <span class="slot" id="navSlot"></span>
      <span class="sep"></span>
      <button class="ib" id="search" type="button" title="Find in project (Ctrl+Shift+F)">${svg('search', 15)}</button>
      <button class="ib" id="goto" type="button" title="Go to type, member or file (Shift twice, Ctrl+N)">${svg('goto', 15)}</button>
      <button class="ib" id="actions" type="button" title="Quick Actions · Local History (Alt+Enter)">${svg('zap', 15)}</button>
      <button class="ib" id="structure" type="button" title="File structure (Ctrl+F12)">${svg('structure', 15)}</button>
      <span class="sep"></span>
      <button class="ib" id="smaller" type="button" title="Smaller text (Ctrl+−, Ctrl+wheel)">${svg('zoomOut', 15)}</button>
      <button class="ib" id="larger" type="button" title="Larger text (Ctrl+=, Ctrl+wheel). Ctrl+0 resets">${svg('zoomIn', 15)}</button>
      <span class="sep"></span>
      <label class="theme" title="Color theme">${svg('palette', 15)}<select id="theme"></select></label>
      <button class="ib" id="keys" type="button" title="Keyboard shortcuts">${svg('keyboard', 16)}</button>
    </span>
  </header>
  <div id="scroll" tabindex="-1"><div id="code"></div><button id="add" type="button">${svg('chat', 13)}<span id="addLabel">Add to chat</span><kbd>Ctrl+L</kbd></button></div>
  <div class="bar" id="bar">
    <div class="card">
      <div class="chips" id="chips"></div>
      <textarea id="question" rows="2" maxlength="${QUESTION_MAX}" placeholder="Ask the agent about this code (optional) · Ctrl+Enter to send · Esc to cancel"></textarea>
      <div class="row">
        <label class="agent" title="Chat">${svg('bot', 14)}<select id="chat"></select></label>
        <label class="first" title="Before sending, keep every file of the repository as it is now. Compare or restore in Scripts → Git → Review"><input type="checkbox" id="checkFirst">Checkpoint first</label>
        <span class="note grow" id="note"></span>
        <button id="cancel" class="ghost" type="button" title="Cancel (Esc)">Cancel</button>
        <button id="send" class="send" type="button" title="Send (Ctrl+Enter)">${svg('send', 16)}</button>
      </div>
    </div>
  </div>
  <footer id="status">
    <span class="st link" id="stBranch" title="Git branch"></span>
    <span class="st grow scope" id="stScope"></span>
    <span class="slot" id="statusSlot"></span>
    <span class="st link" id="stPos" title="Go to line (Ctrl+G)"></span>
    <span class="st" id="stLines"></span>
    <span class="st" id="stEol" title="Line endings"></span>
    <span class="st" id="stEnc" title="Encoding"></span>
    <span class="st" id="stLang" title="Language"></span>
  </footer>
  <div class="peek" id="peek"></div>
  <div class="keyspop" id="keyspop"><h4>Keyboard shortcuts</h4><dl>${SHORTCUTS.map(([k, v]) => `<dt>${k
    .split(' · ')
    .map((x) => `<kbd>${x}</kbd>`)
    .join(' ')}</dt><dd>${v}</dd>`).join('')}</dl></div>
  <div id="toast"></div>
`
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const scrollBox = $<HTMLDivElement>('scroll')
const codeBox = $<HTMLDivElement>('code')
const addButton = $<HTMLButtonElement>('add')
const pathLabel = $<HTMLSpanElement>('path')
const themeSelect = $<HTMLSelectElement>('theme')
const bar = $<HTMLDivElement>('bar')
const chipsBox = $<HTMLDivElement>('chips')
const chatSelect = $<HTMLSelectElement>('chat')
const question = $<HTMLTextAreaElement>('question')
const note = $<HTMLSpanElement>('note')
const checkFirst = $<HTMLInputElement>('checkFirst')
const CHECK_FIRST_KEY = 'checkpointFirst'
const AI_ACTIONS_KEY = 'aiActions'
let aiText = DEFAULT_AI_ACTIONS
async function readChatChoices(): Promise<void> {
  const [first, own] = await Promise.all([CHECK_FIRST_KEY, AI_ACTIONS_KEY].map((k) => orca.storage.get(k).catch(() => null)))
  checkFirst.checked = first === true
  aiText = typeof own === 'string' ? own : DEFAULT_AI_ACTIONS
}
void readChatChoices()
checkFirst.addEventListener('change', () => void orca.storage.set(CHECK_FIRST_KEY, checkFirst.checked).catch(() => undefined))
const sendButton = $<HTMLButtonElement>('send')
const toast = $<HTMLDivElement>('toast')

for (const t of THEME_CHOICES) themeSelect.add(new Option(t.label, t.id))

// ---------------------------------------------------------------- look

function applyLook(): void {
  const theme = themeFor(state.themeChoice, state.scheme)
  themeSelect.value = THEME_CHOICES.some((t) => t.id === state.themeChoice) ? String(state.themeChoice) : 'auto'
  const root = document.documentElement.style
  const t = highlighter?.getTheme(theme)
  const c = t?.colors ?? {}
  const dark = (t?.type ?? (theme.includes('light') ? 'light' : 'dark')) === 'dark'
  const bg = t?.bg ?? (dark ? '#1e1f22' : '#ffffff')
  const fg = t?.fg ?? (dark ? '#bcbec4' : '#1f1f1f')
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  root.setProperty('--reader-bg', bg)
  root.setProperty('--reader-fg', fg)
  root.setProperty('--reader-muted', c['descriptionForeground'] ?? (dark ? '#8b8e96' : '#6a6a6a'))
  root.setProperty('--reader-border', c['editorGroup.border'] ?? c['panel.border'] ?? (dark ? '#393b40' : '#e0e0e0'))
  root.setProperty('--reader-pop', c['editorWidget.background'] ?? c['editorHoverWidget.background'] ?? (dark ? '#2b2d30' : '#f3f3f3'))
  root.setProperty('--reader-sel', c['editor.selectionBackground'] ?? (dark ? '#264f78' : '#add6ff'))
  root.setProperty('--reader-caret', c['editorCursor.foreground'] ?? fg)
  root.setProperty('--reader-cur', c['editor.lineHighlightBackground'] ?? (dark ? '#ffffff0d' : '#0000000a'))
  root.setProperty('--reader-ln', c['editorLineNumber.foreground'] ?? (dark ? '#6e7681' : '#9e9e9e'))
  root.setProperty('--reader-ln-cur', c['editorLineNumber.activeForeground'] ?? fg)
  root.setProperty('--reader-accent', c['focusBorder'] ?? c['button.background'] ?? '#3574f0')
  root.setProperty('--reader-find', c['editor.findMatchHighlightBackground'] ?? (dark ? '#ea5c0055' : '#ea5c0033'))
  root.setProperty('--reader-find-cur', c['editor.findMatchBackground'] ?? (dark ? '#ff9632aa' : '#ff963288'))
  root.setProperty('--reader-guide', c['editorIndentGuide.background1'] ?? c['editorIndentGuide.background'] ?? (dark ? '#ffffff1f' : '#00000019'))
  root.setProperty('--rb0', c['editorBracketHighlight.foreground1'] ?? (dark ? '#ffd700' : '#0431fa'))
  root.setProperty('--rb1', c['editorBracketHighlight.foreground2'] ?? (dark ? '#da70d6' : '#319331'))
  root.setProperty('--rb2', c['editorBracketHighlight.foreground3'] ?? (dark ? '#179fff' : '#7b3814'))
  root.setProperty('--reader-bracket', c['editorBracketMatch.background'] ?? (dark ? '#ffffff30' : '#0000001f'))
  root.setProperty('--reader-hover', dark ? '#ffffff14' : '#0000000d')
  root.setProperty('--reader-usage', c['editor.wordHighlightBackground'] ?? (dark ? '#ffffff22' : '#0000001a'))
  const chevron = (d: string) =>
    `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><path d='${d}' fill='none' stroke='${dark ? '#8b8e96' : '#7a7a7a'}' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/></svg>`)}")`
  root.setProperty('--fold-open', chevron('M2 3.5 L5 6.5 L8 3.5'))
  root.setProperty('--fold-closed', chevron('M3.5 2 L6.5 5 L3.5 8'))
  root.setProperty('--mark-add', c['editorGutter.addedBackground'] ?? (dark ? '#549159' : '#5fb865'))
  root.setProperty('--mark-mod', c['editorGutter.modifiedBackground'] ?? (dark ? '#375fad' : '#6e9eef'))
  root.setProperty('--mark-del', c['editorGutter.deletedBackground'] ?? (dark ? '#868a91' : '#b0b0b0'))
  const ty = state.typography
  const size = state.fontSize > 0 ? state.fontSize : ty?.fontSize || 13
  const lh = ty && ty.lineHeight > 0 ? (ty.lineHeight < 8 ? size * ty.lineHeight : ty.lineHeight) : Math.round(size * 1.6)
  root.setProperty('--reader-font', ty?.cssFontFamily || 'var(--orca-font-mono, Consolas, monospace)')
  root.setProperty('--reader-size', `${size}px`)
  root.setProperty('--reader-lh', `${Math.round(lh)}px`)
  root.setProperty('--reader-liga', ty?.fontLigatures ? 'normal' : 'none')
  codeBox.classList.toggle('wrap', ty?.wordWrap === 'on')
}

// ---------------------------------------------------------------- code

function lineElement(n: number, text: string): HTMLDivElement {
  const div = document.createElement('div')
  div.className = n === state.current ? 'ln cur' : 'ln'
  div.dataset.n = String(n)
  div.textContent = text
  return div
}

/** Draws the text; colors come in a second pass so a large file shows at once. */
/**
 * The first line shown at the top and how far it is scrolled past. Pixels alone are not enough
 * to come back to after a redraw: hint lines and folds are drawn after the code, so the same
 * scrollTop would land lower each time (the view crept while typing).
 */
function scrollAnchor(): { line: number; offset: number } | null {
  const top = scrollBox.scrollTop
  if (top <= 0) return null
  for (let i = 0; i < lineEls.length; i++) {
    const div = lineEls[i]
    if (div.offsetParent === null) continue
    if (div.offsetTop + div.offsetHeight > top) return { line: i + 1, offset: top - div.offsetTop }
  }
  return null
}

function restoreAnchor(anchor: { line: number; offset: number } | null, left: number, top: number): void {
  const div = anchor ? lineDiv(Math.min(anchor.line, lineEls.length)) : null
  if (anchor && div && div.offsetParent !== null) scrollBox.scrollTo(left, div.offsetTop + anchor.offset)
  else scrollBox.scrollTo(left, top)
}

const keywordCache = new Map<string, KeywordStyles>()

/** Tokens of a text. C# gets help with unfinished code and brackets on their own line (see keywords.ts). */
function tokensOf(source: string, lang: string, theme: string): ThemedToken[][] {
  if (lang !== 'csharp') return highlighter!.codeToTokens(source, { lang, theme }).tokens
  const lines = source.split('\n')
  const code = codeOnly(lines)
  const pulled = pullParens(lines, code)
  const tokens = putParensBack(highlighter!.codeToTokens(pulled.lines.join('\n'), { lang, theme }).tokens, pulled.moved, lines)
  let styles = keywordCache.get(theme)
  if (!styles) keywordCache.set(theme, (styles = keywordStyles(highlighter!.codeToTokens(KEYWORD_SAMPLE, { lang, theme }).tokens)))
  return tokens.map((line, i) => repairKeywords(line, code[i] ?? '', styles))
}

async function render(keepScroll: boolean): Promise<void> {
  const token = ++state.renderToken
  const top = scrollBox.scrollTop
  const left = scrollBox.scrollLeft
  const anchor = keepScroll ? scrollAnchor() : null
  codeBox.style.setProperty('--gutter', `${String(state.lines.length).length}ch`)
  document.documentElement.style.setProperty('--gutter', `${String(state.lines.length).length}ch`)
  const lang = state.language.id
  if (lang === 'text' || state.lines.length > QUICK_LINES || !highlighter || !grammarReady(lang)) {
    const plain = document.createDocumentFragment()
    state.lines.forEach((l, i) => plain.append(lineElement(i + 1, l)))
    lineEls = Array.from(plain.children) as HTMLElement[]
    codeBox.replaceChildren(plain)
    if (keepScroll) scrollBox.scrollTo(left, top)
    afterDraw()
    if (keepScroll) restoreAnchor(anchor, left, top)
    // Plain text stays plain; a grammar still loading draws again once loaded.
    if (lang === 'text' || (highlighter && !grammarReady(lang))) return
    await highlighterReady
    await new Promise((r) => setTimeout(r, 0))
    if (token !== state.renderToken || !grammarReady(lang)) return
  }
  const theme = themeFor(state.themeChoice, state.scheme)
  let tokens
  try {
    tokens = tokensOf(state.lines.join('\n'), lang, theme)
  } catch (error) {
    console.warn('highlight failed', error)
    return
  }
  if (token !== state.renderToken) return
  const look = highlighter!.getTheme(theme)
  const kind = (name: string) => (lang === 'csharp' ? kindOf(name, projectTypes) : null)
  const fragment = document.createDocumentFragment()
  tokens.forEach((line, i) => {
    const div = lineElement(i + 1, '')
    for (const t of line) {
      const span = document.createElement('span')
      const color = tokenColor(t.color, t.content, look.colors, look.fg, kind)
      if (color) span.style.color = color
      if (t.fontStyle) span.className = [t.fontStyle & 1 ? 'i' : '', t.fontStyle & 2 ? 'b' : '', t.fontStyle & 4 ? 'u' : ''].join(' ').trim()
      span.textContent = t.content
      div.append(span)
    }
    fragment.append(div)
  })
  // Tokens can drop a trailing empty line; keep one element per source line.
  for (let n = tokens.length + 1; n <= state.lines.length; n++) fragment.append(lineElement(n, state.lines[n - 1]))
  lineEls = Array.from(fragment.children) as HTMLElement[]
  codeBox.replaceChildren(fragment)
  if (keepScroll) scrollBox.scrollTo(left, top)
  afterDraw()
  if (keepScroll) restoreAnchor(anchor, left, top)
}

/** Line elements by line number - 1. Hint lines (`.cv`) sit between them in the DOM. */
let lineEls: HTMLElement[] = []

function lineDiv(n: number): HTMLElement | null {
  return lineEls[n - 1] ?? null
}

function setCurrent(n: number): void {
  lineDiv(state.current)?.classList.remove('cur')
  state.current = n
  lineDiv(n)?.classList.add('cur')
}

function reveal(line: number): void {
  const n = Math.max(1, Math.min(line, state.lines.length))
  nav.unfoldAt(n)
  setCurrent(n)
  // The caret goes along, or typing would go on at the old place and pull the highlight back.
  fill = null
  lastEdit.kind = ''
  const head = te.home(state.lines, { line: n, col: Infinity })
  sel = { anchor: head, head }
  goalCol = null
  drawSelection(false)
  scheduleStatus()
  const div = lineDiv(n)
  if (!div) return
  scrollBox.scrollTop = div.offsetTop - scrollBox.clientHeight / 3
  div.classList.remove('flash')
  void div.offsetWidth
  div.classList.add('flash')
}

// ---------------------------------------------------------------- where is this file

function showLocation(): void {
  const loc = state.location
  pathLabel.classList.toggle('known', !!loc)
  if (!loc) {
    pathLabel.textContent = 'File not found in the project: chat messages get line numbers only'
    pathLabel.title = ''
    return
  }
  const parts = loc.path.split('/')
  const name = parts.pop()!
  pathLabel.innerHTML = ''
  const bdi = document.createElement('bdi')
  for (const part of [loc.workspaceName, ...parts]) {
    const seg = document.createElement('span')
    seg.textContent = part
    const slash = document.createElement('span')
    slash.className = 'slash'
    slash.textContent = '/'
    bdi.append(seg, slash)
  }
  const bold = document.createElement('b')
  bold.textContent = name
  // `direction: rtl` keeps the file name visible when the path is cut; the bdi keeps it readable.
  bdi.append(bold)
  pathLabel.append(bdi)
  pathLabel.title = loc.path
}

async function locate(): Promise<void> {
  const fp = fingerprint(state.text)
  try {
    const context = await orca.host.call('workspace.readContext', {}).catch(() => null)
    const answer = await orca.plugin.request('reader.locate', { ...fp, workspaceId: context?.workspaceId ?? null })
    // The document may have changed while the worker looked.
    if (fingerprint(state.text).hash !== fp.hash) return
    state.location = answer.location
    showLocation()
    if (settleLanguage()) {
      nav.onDocument()
      void render(true)
    }
    nav.onLocation()
    void loadBookmarks()
    unityBar.refresh()
    void loadBranch()
    void loadTypes(answer.location?.workspaceId ?? null)
    if (answer.reveal) reveal(answer.reveal.line)
  } catch (error) {
    console.warn('locate failed', error)
    state.location = null
    showLocation()
  }
}

// ---------------------------------------------------------------- selection → chat

function pointOf(node: Node, offset: number): Point | null {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  let line = el?.closest('.ln') as HTMLElement | null
  if (!line) {
    // The selection ends on the code box itself, between line elements.
    if (node === codeBox) {
      let child = codeBox.children[offset] as HTMLElement | undefined
      while (child && !child.classList.contains('ln')) child = child.nextElementSibling as HTMLElement | undefined
      if (child) return { line: Number(child.dataset.n), col: 0 }
      return { line: state.lines.length, col: state.lines[state.lines.length - 1]?.length ?? 0 }
    }
    return null
  }
  const range = document.createRange()
  range.setStart(line, 0)
  range.setEnd(node, offset)
  const n = Number(line.dataset.n)
  // A fold placeholder at the end of a line adds text the source does not have.
  return { line: n, col: Math.min(range.toString().length, state.lines[n - 1]?.length ?? 0) }
}

function currentPick(): { picked: Picked; rect: DOMRect } | null {
  const sel = document.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!codeBox.contains(range.commonAncestorContainer)) return null
  const a = pointOf(range.startContainer, range.startOffset)
  const b = pointOf(range.endContainer, range.endOffset)
  if (!a || !b) return null
  const picked = pick(state.lines, a, b)
  if (!picked) return null
  const rects = range.getClientRects()
  const rect = rects[rects.length - 1] ?? range.getBoundingClientRect()
  return { picked, rect }
}

function placeAddButton(): void {
  if (bar.classList.contains('open')) return
  const found = currentPick()
  if (!found) {
    addButton.style.display = 'none'
    return
  }
  const box = scrollBox.getBoundingClientRect()
  const left = Math.min(found.rect.right - box.left + scrollBox.scrollLeft + 6, scrollBox.scrollLeft + scrollBox.clientWidth - 170)
  addButton.style.left = `${Math.max(scrollBox.scrollLeft + 4, left)}px`
  addButton.style.top = `${found.rect.bottom - box.top + scrollBox.scrollTop + 4}px`
  $('addLabel').textContent = state.fragments.length ? `Add to request (${state.fragments.length})` : 'Add to chat'
  addButton.style.display = 'flex'
}

const NEW_CHAT = 'new:'
let agents: { id: string; name: string; isDefault: boolean }[] = []

async function loadChats(): Promise<void> {
  chatSelect.replaceChildren(new Option('Loading chats…', ''))
  chatSelect.disabled = true
  const [answer, installed, saved] = await Promise.all([
    orca.plugin.request('chat.list', {}).catch((e: Error) => ({ chats: [] as ChatTargetInfo[], error: e.message })),
    orca.plugin.request('chat.agents', {}).catch(() => ({ agents: [] as typeof agents })),
    orca.storage.get(CHAT_KEY).catch(() => null)
  ])
  state.chats = answer.chats
  agents = installed.agents
  chatSelect.replaceChildren()
  const here = state.location?.workspaceName
  const ordered = [...answer.chats].sort((x, y) => Number(y.workspace === here) - Number(x.workspace === here))
  for (const c of ordered) {
    const mark = c.state === 'working' ? ' ● busy' : ''
    chatSelect.add(new Option(`${c.agent} · ${c.title || 'untitled'} · ${c.workspace}${mark}`, c.id))
  }
  // A new chat starts in this file's project, so it needs the location.
  if (agents.length && state.location) {
    const group = document.createElement('optgroup')
    group.label = 'New chat in this project'
    for (const a of agents) group.append(new Option(`＋ New ${a.name} chat`, NEW_CHAT + a.id))
    chatSelect.append(group)
  }
  const values = Array.from(chatSelect.options).map((o) => o.value)
  if (!values.length) {
    chatSelect.add(new Option(answer.error ? 'Could not list chats' : 'No open chats', ''))
    setNote(answer.error ?? (state.location ? 'Open an agent chat in Orca and press Ctrl+L again' : 'File not found in the project: nowhere to start a chat'), true)
    sendButton.disabled = true
    return
  }
  chatSelect.value = values.includes(String(saved)) ? String(saved) : values[0]
  chatSelect.disabled = false
  sendButton.disabled = false
  describeTarget()
}

/** Says what "send" will do when it starts a new chat. */
function describeTarget(): void {
  const value = chatSelect.value
  if (!value.startsWith(NEW_CHAT)) {
    setNote(state.chats.length ? '' : 'No open chats', false)
    return
  }
  const agent = agents.find((a) => NEW_CHAT + a.id === value)
  setNote(`Starts a new ${agent?.name ?? ''} chat in ${state.location?.workspaceName ?? ''} with these fragments as its first message`, false)
}

function setNote(text: string, bad: boolean): void {
  note.textContent = text
  note.classList.toggle('bad', bad)
}

function drawChips(): void {
  chipsBox.replaceChildren()
  state.fragments.forEach((f, i) => {
    const chip = document.createElement('span')
    chip.className = 'chip'
    const name = document.createElement('span')
    name.className = 'name'
    name.textContent = f.path?.split('/').pop() ?? 'no path'
    const lines = document.createElement('span')
    lines.className = 'lines'
    lines.textContent = `:${lineRange(f)}`
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.title = 'Remove fragment'
    remove.append(iconEl('close', 11))
    remove.addEventListener('click', () => void saveFragments(state.fragments.filter((_, j) => j !== i)))
    const lang = f.path ? languageOfPath(f.path) : LANGUAGES.text
    chip.append(fileIcon(lang.badge, lang.color, 14), name, lines, remove)
    chip.addEventListener('mouseenter', () => showPeek(f, chip))
    chip.addEventListener('mouseleave', hidePeek)
    chipsBox.append(chip)
  })
}

const peek = $<HTMLDivElement>('peek')

/** The fragment's code, colored, above its chip. */
function showPeek(f: Snippet, anchor: HTMLElement): void {
  peek.replaceChildren()
  const head = document.createElement('div')
  head.className = 'head'
  head.textContent = `${f.path ?? 'no path'} · lines ${lineRange(f)}`
  const pre = document.createElement('pre')
  const lines = f.code.split('\n')
  const shown = lines.slice(0, 14).join('\n') + (lines.length > 14 ? `\n… ${lines.length - 14} more` : '')
  pre.append(colorize(shown, f.path ? languageOfPath(f.path).id : 'text'))
  peek.append(head, pre)
  peek.classList.add('open')
  const rect = anchor.getBoundingClientRect()
  peek.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - peek.offsetWidth - 8))}px`
  peek.style.top = `${Math.max(8, rect.top - peek.offsetHeight - 6)}px`
}

function hidePeek(): void {
  peek.classList.remove('open')
}

async function readFragments(): Promise<void> {
  const saved = await orca.storage.get(FRAGMENTS_KEY).catch(() => null)
  state.fragments = Array.isArray(saved) ? (saved as Snippet[]) : []
  drawChips()
  if (!state.fragments.length && bar.classList.contains('open')) closeBar(false)
}

async function saveFragments(next: Snippet[]): Promise<void> {
  state.fragments = next
  drawChips()
  if (!next.length && bar.classList.contains('open')) closeBar(false)
  await orca.storage.set(FRAGMENTS_KEY, next as unknown as JsonValue)
}

/** Adds the selection (or the current line) to the fragments and opens the chat bar. */
async function openBar(): Promise<void> {
  const found = currentPick()
  const picked = found?.picked ?? (state.current ? { startLine: state.current, endLine: state.current, code: state.lines[state.current - 1] ?? '' } : null)
  await readFragments()
  if (picked && picked.code.trim()) {
    const fragment: Snippet = { path: state.location?.path ?? null, startLine: picked.startLine, endLine: picked.endLine, code: dedent(picked.code), language: state.language.fence }
    if (!state.fragments.some((f) => sameSnippet(f, fragment))) {
      if (state.fragments.length >= MAX_FRAGMENTS) {
        showToast(`At most ${MAX_FRAGMENTS} fragments in one request`)
      } else {
        await saveFragments([...state.fragments, fragment])
        if (state.fragments.length > 1) showToast(`${state.fragments.length} fragments in the request`)
      }
    }
  }
  if (!state.fragments.length) return
  document.getSelection()?.removeAllRanges()
  addButton.style.display = 'none'
  bar.classList.add('open')
  question.focus()
  if (!chatSelect.options.length || chatSelect.disabled) void loadChats()
}

/** Closes the bar; `clear` also drops the collected fragments in every tab. */
function closeBar(clear = true): void {
  hidePeek()
  bar.classList.remove('open')
  setNote('', false)
  if (clear && state.fragments.length) void saveFragments([])
}

async function send(): Promise<void> {
  const fragments = state.fragments
  const id = chatSelect.value
  if (!fragments.length || !id || sendButton.disabled) return
  const text = snippetsMessage(fragments, question.value)
  sendButton.disabled = true
  try {
    if (checkFirst.checked) {
      const loc = state.location
      if (!loc) throw new Error('File not found in the project: no checkpoint. Uncheck it to send anyway')
      setNote('Making a checkpoint…', false)
      const made = await orca.plugin.request('check.create', { workspaceId: loc.workspaceId, path: loc.path, label: `Before: ${question.value.trim() || loc.path.split('/').pop()}` }, { timeoutMs: 120_000 })
      if (made.error) throw new Error(`No checkpoint, nothing sent: ${made.error}`)
    }
    setNote(id.startsWith(NEW_CHAT) ? 'Starting a new chat…' : 'Sending…', false)
    if (id.startsWith(NEW_CHAT)) {
      const loc = state.location
      if (!loc) throw new Error('File not found in the project: nowhere to start a chat')
      const agent = id.slice(NEW_CHAT.length)
      const launched = await orca.plugin.request('chat.launch', { workspaceId: loc.workspaceId, agent, prompt: text })
      if (!launched.launched) {
        setNote(launched.reason ?? 'Could not start the chat', true)
        return
      }
      question.value = ''
      closeBar()
      // The new chat appears in the list next time; send there by default.
      chatSelect.replaceChildren()
      showToast(`Started a ${agents.find((a) => a.id === agent)?.name ?? agent} chat with ${fragments.length} fragment${fragments.length === 1 ? '' : 's'}`)
      return
    }
    const answer = await orca.plugin.request('chat.send', { id, text })
    if (!answer.sent) {
      setNote(answer.reason ?? 'The chat did not take the message', true)
      return
    }
    void orca.storage.set(CHAT_KEY, id)
    const chat = state.chats.find((c) => c.id === id)
    question.value = ''
    closeBar()
    const what = fragments.length === 1 ? `${fragments[0].path?.split('/').pop() ?? 'lines'} ${lineRange(fragments[0])}` : `${fragments.length} fragments`
    showToast(`Sent ${what} → ${chat?.title || chat?.agent || 'chat'}`)
  } catch (error) {
    setNote((error as Error).message, true)
  } finally {
    sendButton.disabled = false
  }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
/** C# code colored in the current theme; plain text until the highlighter is ready. */
function colorize(source: string, langId = state.language.id): DocumentFragment {
  const out = document.createDocumentFragment()
  if (!highlighter || !grammarReady(langId)) {
    out.append(source)
    return out
  }
  const theme = themeFor(state.themeChoice, state.scheme)
  const look = highlighter.getTheme(theme)
  const kind = (name: string) => (langId === 'csharp' ? kindOf(name, projectTypes) : null)
  try {
    const tokens = tokensOf(source, langId, theme)
    tokens.forEach((line, i) => {
      if (i) out.append('\n')
      for (const t of line) {
        const span = document.createElement('span')
        const color = tokenColor(t.color, t.content, look.colors, look.fg, kind)
        if (color) span.style.color = color
        if (t.fontStyle && t.fontStyle & 2) span.style.fontWeight = 'bold'
        span.textContent = t.content
        out.append(span)
      }
    })
  } catch {
    out.append(source)
  }
  return out
}

// ---------------------------------------------------------------- project types

/** Kinds of the project's own types, for coloring interfaces, structs and enums. */
let projectTypes = new Map<string, TypeKind>()
let typesOf: string | null = null

async function loadTypes(workspaceId: string | null): Promise<void> {
  if (!workspaceId || workspaceId === typesOf) return
  try {
    const answer = await orca.plugin.request('reader.types', { workspaceId })
    typesOf = workspaceId
    projectTypes = new Map(Object.entries(answer.types))
    void render(true)
  } catch (error) {
    console.warn('types failed', error)
  }
}

// ---------------------------------------------------------------- font size

const MIN_FONT = 8
const MAX_FONT = 40

function effectiveSize(): number {
  return state.fontSize > 0 ? state.fontSize : state.typography?.fontSize || 13
}

/** Changes the reader's font size and saves it (setting readerFontSize; 0 = as in Orca). */
function zoom(step: number | 'reset'): void {
  const next = step === 'reset' ? 0 : Math.max(MIN_FONT, Math.min(MAX_FONT, effectiveSize() + step))
  if (next === state.fontSize) return
  state.fontSize = next
  applyLook()
  void orca.settings.set('readerFontSize', next)
  showToast(next === 0 ? `Font size as in Orca: ${effectiveSize()}` : `Font size: ${next}`)
}

function showToast(text: string): void {
  toast.replaceChildren(iconEl('dot', 12), text)
  toast.classList.remove('open')
  void toast.offsetWidth
  toast.classList.add('open')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove('open'), 3200)
}

// ---------------------------------------------------------------- navigation

const nav = installNavigation({
  lines: () => state.lines,
  language: () => state.language,
  headerSlot: $('navSlot'),
  statusSlot: $('statusSlot'),
  askAgent: (from, to, q) => void askAgent(from, to, q),
  edit: (lines, caret) => {
    if (!editable()) return false
    commit(lines, te.caretAt(te.clamp(lines, caret)), 'replace')
    return true
  },
  replaceLines,
  location: () => state.location,
  scrollBox,
  codeBox,
  lineDiv,
  visionEnabled: () => state.vision,
  decorEnabled: (option) => state.decor[option],
  reveal,
  setCurrent,
  pointOf,
  toast: showToast,
  colorize
})
const rename = installRename({
  lines: () => state.lines,
  caret: () => sel.head,
  location: () => state.location,
  isCsharp: () => state.language.id === 'csharp',
  lineTop: (line) => lineDiv(line)?.getBoundingClientRect().top ?? null,
  toast: showToast,
  dirty: () => dirty,
  eventCount: name => nav.eventCount(name)
})
const unityBar = installUnityBar({ headerSlot: $('navSlot'), statusSlot: $('statusSlot'), location: () => state.location, toast: showToast })
$<HTMLButtonElement>('goto').addEventListener('click', () => nav.goTo())
$<HTMLButtonElement>('search').addEventListener('click', () => nav.searchProject())
/** The file's language: from its path once the worker found it, else a guess from the text. */
function settleLanguage(): boolean {
  const next = state.location ? languageOfPath(state.location.path) : sniffLanguage(state.text)
  // A path with an unknown extension: the text may still tell.
  const language = next.id === 'text' && state.location ? sniffLanguage(state.text) : next
  const changed = language.id !== state.language.id
  state.language = language
  $('fileIcon').replaceChildren(fileIcon(language.badge, language.color, 16))
  $('stLang').textContent = language.name
  return changed
}

// ---------------------------------------------------------------- shortcuts card

const keysPop = $<HTMLDivElement>('keyspop')
const keysButton = $<HTMLButtonElement>('keys')
keysButton.addEventListener('click', () => {
  keysPop.classList.toggle('open')
  keysButton.classList.toggle('on', keysPop.classList.contains('open'))
})
document.addEventListener('mousedown', (e) => {
  if (keysPop.classList.contains('open') && !keysPop.contains(e.target as Node) && !keysButton.contains(e.target as Node)) {
    keysPop.classList.remove('open')
    keysButton.classList.remove('on')
  }
})

// ---------------------------------------------------------------- status bar

const stBranch = $('stBranch')
const stScope = $('stScope')
const stPos = $('stPos')
const stLines = $('stLines')
const stEol = $('stEol')
const stEnc = $('stEnc')
let statusFrame = 0

function scheduleStatus(): void {
  if (statusFrame) return
  statusFrame = requestAnimationFrame(() => {
    statusFrame = 0
    drawStatus()
  })
}

function drawStatus(): void {
  const sel = document.getSelection()
  let at: Point | null = null
  let selected = 0
  if (sel && sel.rangeCount && sel.focusNode && codeBox.contains(sel.focusNode)) {
    at = pointOf(sel.focusNode, sel.focusOffset)
    if (!sel.isCollapsed) selected = currentPick()?.picked.code.length ?? 0
  }
  if (!at && state.current) at = { line: state.current, col: 0 }
  stPos.textContent = at ? `Ln ${at.line}, Col ${at.col + 1}${selected ? ` (${selected} selected)` : ''}` : ''
  stLines.textContent = `${state.lines.length} lines`
  stEol.textContent = state.text.includes('\r\n') ? 'CRLF' : 'LF'
  stEnc.textContent = state.text.startsWith('\uFEFF') ? 'UTF-8 BOM' : 'UTF-8'
  stScope.replaceChildren()
  const chain = at ? nav.scopeAt(at.line) : []
  chain.forEach((s, i) => {
    if (i) {
      const sep = document.createElement('span')
      sep.className = 'sepr'
      sep.textContent = '›'
      stScope.append(sep)
    }
    stScope.append(symbolIcon(s.kind, null, 13), document.createTextNode(` ${s.name}`))
  })
}

async function loadBranch(): Promise<void> {
  const loc = state.location
  stBranch.replaceChildren()
  if (!loc) return
  const { branch } = await orca.plugin.request('reader.branch', { workspaceId: loc.workspaceId }).catch(() => ({ branch: null }))
  if (branch && state.location === loc) stBranch.replaceChildren(iconEl('branch', 12), branch)
}

stPos.addEventListener('click', () => nav.goToLine())
document.addEventListener('selectionchange', scheduleStatus)
$<HTMLButtonElement>('structure').addEventListener('click', () =>
  nav.onKey(new KeyboardEvent('keydown', { key: 'F12', ctrlKey: true }))
)

// ---------------------------------------------------------------- events

document.addEventListener('selectionchange', () => requestAnimationFrame(placeAddButton))
scrollBox.addEventListener('mousedown', (e) => {
  // With Ctrl the click goes to a declaration or lists usages; the caret does not come here.
  if (e.target === addButton || e.ctrlKey || e.metaKey) return
  const line = (e.target as Element).closest?.('.ln') as HTMLElement | null
  if (line) setCurrent(Number(line.dataset.n))
})
addButton.addEventListener('mousedown', (e) => e.preventDefault()) // keep the selection
addButton.addEventListener('click', () => void openBar())
sendButton.addEventListener('click', () => void send())
chatSelect.addEventListener('change', describeTarget)
$<HTMLButtonElement>('cancel').addEventListener('click', () => closeBar())
question.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    void send()
  }
})
$('actions').addEventListener('click', quickActions)
async function quickActions(): Promise<void> {
  if (!state.lines.length) return
  completer.close()
  const loc = state.location
  const lines = state.lines
  const at = sel.head
  const cs = state.language.id === 'csharp'
  const symbols = cs ? outline(lines) : []
  const symbol = symbols.find(s => s.line === at.line)
  const line = lines[at.line - 1]
  const indent = /^\s*/.exec(line)![0]
  const items: [string, () => void][] = []
  function edit(next: string[], caret: Point = at) {
    if (state.lines !== lines) return showToast('Document changed. Reopen Quick Actions.')
    if (editable()) commit(next, te.caretAt(te.clamp(next, caret)), 'action')
  }
  function change(label: string, replacement: string) {
    items.push([label, () => {
      const next = [...lines]
      const rows = replacement.split('\n')
      next.splice(at.line - 1, 1, ...rows)
      edit(next, { line: at.line + rows.length - 1, col: at.col })
    }])
  }
  if (symbol?.kind === 'field') {
    const attributes = declarationHead(codeOnly(lines), symbol.line, symbol.col)
    if (!/\b(static|const|readonly|SerializeField|SerializeReference|NonSerialized|public)\b/.test(attributes))
      change('Add [SerializeField]', indent + '[UnityEngine.SerializeField]\n' + line)
    if (!/\b(const|readonly|volatile|SerializeField|SerializeReference)\b/.test(attributes) && /^\s*private\s+/.test(line))
      change('Make readonly', line.replace(/\bprivate\s+/, 'private readonly '))
    if (/^\s*(private|public)\s+/.test(line)) {
      const access = /^\s*private/.test(line) ? 'public' : 'private'
      change('Make ' + access, line.replace(/\b(private|public)\b/, access))
    }
  }
  if (symbol && ['method', 'class', 'property'].includes(symbol.kind) && !lines[at.line - 2]?.trimStart().startsWith('///'))
    change('Add XML summary', indent + '/// <summary>\n' + indent + '/// \n' + indent + '/// </summary>\n' + line)
  let [a, b] = te.ordered(sel)
  let from = a.line, to = b.line
  if (to > from && !b.col) to--
  if (te.isEmpty(sel) && cs) {
    const scope = foldRanges(lines, symbols).find(f => f.kind === 'member' && f.start <= at.line && at.line <= f.end)
    if (scope) { from = scope.start; to = scope.end }
  } else if (cs && !te.isEmpty(sel)) {
    items.push(['Surround lines with try/catch', () => {
      const pad = /^\s*/.exec(lines[from - 1])![0]
      const unit = indentUnitOf()
      const next = [...lines]
      next.splice(from - 1, to - from + 1, pad + 'try', pad + '{', ...lines.slice(from - 1, to).map(s => unit + s),
        pad + '}', pad + 'catch (System.Exception)', pad + '{', pad + unit + 'throw;', pad + '}')
      edit(next)
    }])
  }
  if (cs && wordAt(line, at.col)) {
    items.push(['Peek at the declaration', () => { nav.setCaret(at); nav.onKey(new KeyboardEvent('keydown', { key: 'F12', altKey: true })) }])
    items.push(['Find usages', () => { nav.setCaret(at); nav.onKey(new KeyboardEvent('keydown', { key: 'F12', shiftKey: true })) }])
    items.push(['Rename…', () => rename.open()])
  }
  if (loc && /\.cs$/i.test(loc.path)) items.push(['Local History…', () => historyDialog(loc, lines, next => edit(next))])
  const about = { name: wordAt(line, at.col)?.word ?? '', file: loc?.path ?? '', lines: from + '–' + to }
  for (const { title, prompt } of parseAiActions(aiText))
    items.push(['AI: ' + title + ' · ' + about.lines + '…', () => void askAgent(from, to, fillPrompt(prompt, about))])
  items.push(['Edit AI actions…', () => aiActionsDialog(aiText, text => {
    aiText = text
    orca.storage.set(AI_ACTIONS_KEY, text).catch((e: Error) => showToast('Not saved: ' + e.message))
  })])
  if (loc && cs) {
    const undo = await orca.plugin.request('rename.latest', { workspaceId: loc.workspaceId }).catch(() => null)
    if (state.lines !== lines || state.location !== loc) return
    if (undo?.token) items.push(['Undo rename ' + undo.old + ' → ' + undo.next, async () => {
      if (dirty) return showToast('Save this file first')
      try {
        const { restored } = await orca.plugin.request('rename.undo', { workspaceId: loc.workspaceId, token: undo.token })
        showToast('Rename undone')
        if (restored && undo.moved === loc.path) await orca.plugin.request('file.openAt', { workspaceId: loc.workspaceId, path: restored, line: at.line })
      } catch (e) { showToast(String(e)) }
    }])
  }
  actions(items)
}

document.addEventListener('keydown', (e) => {
  if (e.altKey && e.key === 'Enter' && !e.ctrlKey && editingTarget(e)) {
    e.preventDefault()
    quickActions()
    return
  }
  if ((e.key === 'F2' || (e.key === 'F6' && e.shiftKey)) && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement).closest?.('input, textarea, select')) {
    e.preventDefault()
    rename.open()
    return
  }
  if (editKey(e)) {
    e.preventDefault()
    return
  }
  // The chat bar's own keys stay with it; everything else may be navigation.
  if (!bar.contains(e.target as Node) && nav.onKey(e)) return
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyL') {
    e.preventDefault()
    void openBar()
  } else if (e.key === 'Escape' && keysPop.classList.contains('open')) {
    e.preventDefault()
    keysPop.classList.remove('open')
    keysButton.classList.remove('on')
  } else if (e.key === 'Escape' && bar.classList.contains('open')) {
    e.preventDefault()
    closeBar()
  }
})
$<HTMLButtonElement>('smaller').addEventListener('click', () => zoom(-1))
$<HTMLButtonElement>('larger').addEventListener('click', () => zoom(1))
scrollBox.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    zoom(e.deltaY < 0 ? 1 : -1)
  },
  { passive: false }
)
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  // Shift+Ctrl with these keys folds (navigate.ts); plain Ctrl zooms.
  if (e.shiftKey) return
  if (e.code === 'Equal' || e.code === 'NumpadAdd') zoom(1)
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') zoom(-1)
  else if (e.code === 'Digit0' || e.code === 'Numpad0') zoom('reset')
  else return
  e.preventDefault()
})
themeSelect.addEventListener('change', () => {
  state.themeChoice = themeSelect.value
  void orca.settings.set('readerTheme', themeSelect.value)
  applyLook()
  void render(true)
})

orca.on('theme', (theme) => {
  state.scheme = theme.colorScheme
  applyLook()
  void render(true)
})
orca.on('editor.typography.changed', (t) => {
  state.typography = t
  applyLook()
})
orca.settings.onDidChange(async (change) => {
  if (change.key === 'readerCodeVision' || change.key === 'readerBracketColors' || change.key === 'readerColorSwatches') {
    await readSettings()
    nav.onDocument()
    if (change.key === 'readerCodeVision') nav.onLocation()
    else void render(true)
    return
  }
  if (change.key !== 'readerTheme' && change.key !== 'readerFontSize') return
  await readSettings()
  applyLook()
  if (change.key === 'readerTheme') void render(true)
})
orca.plugin.on('project.changed', ({ workspaceId, assets }) => {
  if (assets) return
  // A type may have been added or renamed: its color comes from the project's declarations.
  if (workspaceId !== state.location?.workspaceId) return
  typesOf = null
  void loadTypes(workspaceId)
})
orca.storage.onDidChange((change) => {
  if (change.key === FRAGMENTS_KEY) void readFragments()
  else if (change.key === CHECK_FIRST_KEY || change.key === AI_ACTIONS_KEY) void readChatChoices()
})
orca.plugin.on('reader.reveal', (payload) => {
  const loc = state.location
  if (loc && payload.workspaceId === loc.workspaceId && payload.path === loc.path) reveal(payload.line)
})

async function readSettings(): Promise<void> {
  const settings = ((await orca.settings.get().catch(() => ({}))) ?? {}) as Record<string, unknown>
  state.themeChoice = settings.readerTheme ?? 'auto'
  state.fontSize = typeof settings.readerFontSize === 'number' ? settings.readerFontSize : 0
  state.vision = settings.readerCodeVision !== false
  state.decor = {
    rainbow: settings.readerBracketColors !== false,
    swatches: settings.readerColorSwatches !== false
  }
}

// ---------------------------------------------------------------- editing
//
// The text is edited in place: our own caret, the page's selection for selections, and keys turned
// into edits by textedit.ts. Edits show at once and reach Orca a moment later (the tab turns
// unsaved; Ctrl+S saves). The edited line is recolored alone; the whole file after a pause.

/** The document's line ending and BOM, kept when lines are joined back. */
function compose(lines: readonly string[]): string {
  const eol = state.text.includes('\r\n') ? '\r\n' : '\n'
  return (state.text.startsWith('\uFEFF') ? '\uFEFF' : '') + lines.join(eol)
}

let sel: Sel = te.caretAt({ line: 1, col: 0 })
/** The column Up and Down aim for, kept across short lines. */
let goalCol: number | null = null

type Snapshot = { lines: string[]; sel: Sel }
const undoStack: Snapshot[] = []
const redoStack: Snapshot[] = []
let lastEdit = { kind: '', at: 0, line: 0 }

// ------------------------------------------------ sending to Orca

let sendTimer: ReturnType<typeof setTimeout> | undefined
let unsent = false
let sending: Promise<void> = Promise.resolve()

function scheduleSend(): void {
  unsent = true
  clearTimeout(sendTimer)
  sendTimer = setTimeout(() => void flushEdits(), 250)
}

function flushEdits(): Promise<void> {
  clearTimeout(sendTimer)
  if (!unsent) return sending
  unsent = false
  const text = state.text
  sending = sending
    .then(() => orca.document!.applyEdit({ baseVersion: state.version, content: { kind: 'text', text } }))
    .then(
      () => undefined,
      (error) => {
        const code = (error as { code?: string }).code ?? (error as Error).message
        showToast(code === 'conflict' ? 'The file changed outside the Reader; the last edit was not applied' : `Orca refused the edit: ${code}`)
      }
    )
  return sending
}

function dropUnsent(): void {
  clearTimeout(sendTimer)
  clearTimeout(refreshTimer)
  unsent = false
}

/** Edits made here since Orca last saved (a save always flushes first). */
let dirty = false

// Orca saves (Ctrl+S): send what is still waiting first.
orca.on('editor.flush', () =>
  flushEdits().then(() => {
    dirty = false
  })
)

// ------------------------------------------------ applying edits

let refreshTimer: ReturnType<typeof setTimeout> | undefined

function editable(): boolean {
  if (!state.readOnly) return true
  showToast('This file is read-only')
  return false
}

let placeTimer: ReturnType<typeof setTimeout> | undefined
/** An edit by the person: undo history, then the new text. */
function commit(lines: string[], next: Sel, kind: string): void {
  const now = Date.now()
  // Typing (or deleting) along one line is one undo step until a pause.
  const grouped = kind === lastEdit.kind && (kind === 'type' || kind === 'delete') && now - lastEdit.at < 1500 && sel.head.line === lastEdit.line
  if (!grouped) {
    undoStack.push({ lines: state.lines, sel })
    if (undoStack.length > 300) undoStack.shift()
  }
  redoStack.length = 0
  dirty = true
  lastEdit = { kind, at: now, line: next.head.line }
  setLines(lines, next)
  clearTimeout(placeTimer)
  placeTimer = setTimeout(() => {
    const loc = state.location
    if (loc) void orca.plugin.request('nav.visit', { workspaceId: loc.workspaceId, places: [{ path: loc.path, line: sel.head.line }], edit: true }).catch(() => undefined)
  }, 1500)
}

function setLines(lines: string[], next: Sel): void {
  const old = state.lines
  followFill(old, lines)
  if (bookmarks.length && lines.length !== old.length) {
    bookmarks = te.shiftMarks(bookmarks, old, lines)
    void saveBookmarks()
  }
  let changed = -1
  if (lines.length === old.length) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === old[i]) continue
      changed = changed === -1 ? i : -2
      if (changed === -2) break
    }
  }
  state.lines = lines
  state.text = compose(lines)
  sel = next
  goalCol = null
  nav.unfoldAt(next.head.line)
  if (changed >= 0 && patchLine(changed + 1)) {
    // One line changed: the rest of the file refreshes after a pause in typing.
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      nav.onDocument()
      void render(true)
    }, 400)
  } else if (changed !== -1 || lines.length !== old.length) {
    clearTimeout(refreshTimer)
    settleLanguage()
    nav.onDocument()
    void render(true)
  }
  drawSelection(true)
  scheduleSend()
  scheduleStatus()
}

/** Token spans of a line (not hints, icons or messages that navigation adds to it). */
const isToken = (n: Node) => n.nodeType === Node.TEXT_NODE || (n instanceof HTMLSpanElement && /^[ibu ]*$/.test(n.className))

/** Redraws one line's text in place, colored on its own. */
function patchLine(n: number): boolean {
  const div = lineDiv(n)
  if (!div) return false
  for (const child of Array.from(div.childNodes)) if (isToken(child)) child.remove()
  const text = state.lines[n - 1]
  for (const sw of Array.from(div.querySelectorAll('.sw'))) sw.remove()
  const fragment = colorize(text)
  if (!(fragment.textContent ?? '')) fragment.replaceChildren(text)
  div.prepend(fragment)
  return true
}

/** Where column `col` of a line is in its DOM; skips what navigation added to the line. */
function domAt(div: HTMLElement, col: number): [Node, number] {
  let seen = 0
  let last: Text | null = null
  for (const child of Array.from(div.childNodes)) {
    if (!isToken(child)) continue
    const node = child.nodeType === Node.TEXT_NODE ? (child as Text) : (child.firstChild as Text | null)
    if (!node) continue
    const length = node.length
    if (seen + length >= col) return [node, col - seen]
    seen += length
    last = node
  }
  return last ? [last, last.length] : [div, 0]
}

// ------------------------------------------------ caret and selection

const caretEl = document.createElement('div')
caretEl.id = 'caret'
scrollBox.append(caretEl)
let typingFocus = true

/** The DOM selection follows `sel`; the caret is drawn at its head. */
function drawSelection(scroll: boolean): void {
  const active = document.activeElement as HTMLElement | null
  const inInput = !!active?.closest?.('input, textarea, select')
  const head = lineDiv(sel.head.line)
  const anchor = lineDiv(sel.anchor.line)
  if (!inInput && head && anchor) {
    const a = domAt(anchor, sel.anchor.col)
    const h = domAt(head, sel.head.col)
    const dom = document.getSelection()
    if (dom) {
      const same = dom.anchorNode === a[0] && dom.anchorOffset === a[1] && dom.focusNode === h[0] && dom.focusOffset === h[1]
      if (!same) dom.setBaseAndExtent(a[0], a[1], h[0], h[1])
    }
  }
  drawCaret(scroll)
}

function caretBox(p: Point): { left: number; top: number; height: number } | null {
  const div = lineDiv(p.line)
  if (!div || div.offsetParent === null) return null
  const box = scrollBox.getBoundingClientRect()
  const [node, offset] = domAt(div, p.col)
  let rect: DOMRect | undefined
  if (node !== div) {
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
  }
  const line = div.getBoundingClientRect()
  const height = parseFloat(getComputedStyle(div).lineHeight) || line.height
  const left = rect && rect.height ? rect.left : line.left + parseFloat(getComputedStyle(div).paddingLeft)
  const top = rect && rect.height ? rect.top + (rect.height - height) / 2 : line.top
  return { left: left - box.left + scrollBox.scrollLeft, top: top - box.top + scrollBox.scrollTop, height }
}

function drawCaret(scroll: boolean): void {
  const at = caretBox(sel.head)
  const show = !!at && typingFocus && !document.activeElement?.closest?.('input, textarea, select')
  caretEl.classList.remove('on')
  if (!show || !at) return
  caretEl.style.left = `${at.left}px`
  caretEl.style.top = `${at.top}px`
  caretEl.style.height = `${at.height}px`
  void caretEl.offsetWidth // restart the blink
  caretEl.classList.add('on')
  if (state.current !== sel.head.line) setCurrent(sel.head.line)
  nav.setCaret(sel.head)
  if (!scroll) return
  const stickyHeight = (document.querySelector('.sticky') as HTMLElement | null)?.offsetHeight ?? 0
  // Under the sticky headers: leave room for the most they can grow to (4 lines), or the next
  // key would find the caret covered again and scroll once more.
  if (at.top < scrollBox.scrollTop + stickyHeight) scrollBox.scrollTop = at.top - Math.max(stickyHeight, at.height * 4) - at.height
  else if (at.top + at.height > scrollBox.scrollTop + scrollBox.clientHeight) scrollBox.scrollTop = at.top + at.height * 2 - scrollBox.clientHeight
  const gutter = parseFloat(getComputedStyle(lineDiv(sel.head.line)!).paddingLeft)
  if (at.left < scrollBox.scrollLeft + gutter) scrollBox.scrollLeft = Math.max(0, at.left - gutter - 40)
  else if (at.left > scrollBox.scrollLeft + scrollBox.clientWidth - 30) scrollBox.scrollLeft = at.left - scrollBox.clientWidth + 80
}

/** After every full draw: put the selection and the caret back on the new elements. */
function afterDraw(): void {
  nav.afterRender()
  drawBookmarks()
  sel = { anchor: te.clamp(state.lines, sel.anchor), head: te.clamp(state.lines, sel.head) }
  drawSelection(false)
}

// A click, a drag or a double click selects with the page; `sel` follows it.
document.addEventListener('selectionchange', () => {
  const dom = document.getSelection()
  if (!dom || !dom.anchorNode || !dom.focusNode || !codeBox.contains(dom.anchorNode) || !codeBox.contains(dom.focusNode)) return
  const anchor = pointOf(dom.anchorNode, dom.anchorOffset)
  const head = pointOf(dom.focusNode, dom.focusOffset)
  if (!anchor || !head) return
  if (anchor.line === sel.anchor.line && anchor.col === sel.anchor.col && head.line === sel.head.line && head.col === sel.head.col) return
  sel = { anchor, head }
  goalCol = null
  lastEdit.kind = ''
  drawCaret(false)
})
window.addEventListener('blur', () => {
  typingFocus = false
  drawCaret(false)
})
window.addEventListener('focus', () => {
  typingFocus = true
  drawCaret(false)
})
document.addEventListener('focusin', () => drawCaret(false))
document.addEventListener('focusout', () => setTimeout(() => drawCaret(false), 0))
scrollBox.addEventListener('scroll', () => {
  // Folding and hint lines move lines; the caret follows on the next frame.
  if (caretEl.classList.contains('on')) requestAnimationFrame(() => drawCaret(false))
})

/** The next line Up or Down reaches, skipping folded lines. */
function verticalLine(from: number, step: number): number {
  let n = from + step
  while (n >= 1 && n <= state.lines.length && lineDiv(n)?.offsetParent === null) n += step
  return Math.max(1, Math.min(n, state.lines.length))
}

function moveTo(head: Point, extend: boolean, keepGoal = false): void {
  const goal = goalCol
  sel = { anchor: extend ? sel.anchor : head, head }
  lastEdit.kind = ''
  drawSelection(true)
  goalCol = keepGoal ? goal : null
}

// ------------------------------------------------ bookmarks

const BOOKMARKS_KEY = 'reader.bookmarks'
let bookmarks: number[] = []

function bookmarkKey(): string | null {
  const loc = state.location
  return loc ? `${loc.workspaceId}\n${loc.path}` : null
}

async function loadBookmarks(): Promise<void> {
  const key = bookmarkKey()
  const all = (await orca.storage.get(BOOKMARKS_KEY).catch(() => null)) as Record<string, number[]> | null
  bookmarks = key && all && Array.isArray(all[key]) ? all[key].filter((n) => n >= 1 && n <= state.lines.length) : []
  drawBookmarks()
}

async function saveBookmarks(): Promise<void> {
  const key = bookmarkKey()
  if (!key) return
  const all = { ...(((await orca.storage.get(BOOKMARKS_KEY).catch(() => null)) as Record<string, number[]> | null) ?? {}) }
  if (bookmarks.length) all[key] = bookmarks
  else delete all[key]
  await orca.storage.set(BOOKMARKS_KEY, all as unknown as JsonValue).catch(() => undefined)
}

function drawBookmarks(): void {
  for (const el of Array.from(codeBox.querySelectorAll('.ln.bm'))) el.classList.remove('bm')
  for (const n of bookmarks) lineDiv(n)?.classList.add('bm')
}

function toggleBookmark(): void {
  const line = sel.head.line
  const on = !bookmarks.includes(line)
  bookmarks = on ? [...bookmarks, line].sort((a, b) => a - b) : bookmarks.filter((n) => n !== line)
  drawBookmarks()
  void saveBookmarks()
  showToast(on ? `Bookmark on line ${line} · Shift+F11 goes to the next one` : `Bookmark removed from line ${line}`)
}

function nextBookmark(): void {
  if (!bookmarks.length) {
    showToast('No bookmarks in this file: F11 sets one')
    return
  }
  const line = bookmarks.find((n) => n > sel.head.line) ?? bookmarks[0]
  nav.unfoldAt(line)
  moveTo({ line, col: 0 }, false)
  if (scrollBox.scrollTop > 0) lineDiv(line)?.scrollIntoView({ block: 'center' })
}

// ------------------------------------------------ keys

function undo(redo: boolean): void {
  const from = redo ? redoStack : undoStack
  const to = redo ? undoStack : redoStack
  const snap = from.pop()
  if (!snap) {
    showToast(redo ? 'Nothing to redo' : 'Nothing to undo')
    return
  }
  if (!editable()) return
  to.push({ lines: state.lines, sel })
  lastEdit = { kind: '', at: 0, line: 0 }
  fill = null
  setLines(snap.lines, snap.sel)
}

/** Lines `from`–`to` become `lines` (`to` = `from` − 1 inserts); used by "Revert". */
async function replaceLines(from: number, to: number, lines: readonly string[]): Promise<boolean> {
  if (!editable()) return false
  const all = [...state.lines]
  all.splice(from - 1, Math.max(0, to - from + 1), ...lines)
  commit(all, te.caretAt(te.clamp(all, { line: from, col: 0 })), 'revert')
  await flushEdits()
  return true
}

const indentUnitOf = () => te.indentOf(state.lines)

function typeText(text: string, kind = 'type'): void {
  if (!editable()) return
  const { lines, caret } = te.replace(state.lines, sel.anchor, sel.head, text)
  commit(lines, te.caretAt(caret), kind)
}

/** The text with comments and strings blanked, for help with brackets and indents; null in prose and markup. */
const maskOf = () => (state.language.cLike ? codeOnly(state.lines) : null)

/** One typed character: brackets and quotes come in pairs (see textedit.ts). */
function typeKey(ch: string): void {
  if (!editable()) return
  // A lone ' is a lifetime in Rust and nothing in Swift and JSON.
  const quotes = ['rust', 'swift', 'json', 'jsonc'].includes(state.language.id) ? '"' : '"\''
  const code = '()[]{}"\''.includes(ch) ? maskOf() : null
  // In a template the selected part is there to be replaced, not wrapped.
  const r = te.typeChar(state.lines, sel, ch, { code, unit: indentUnitOf(), quotes, wrap: !fill })
  if (r.moved) moveTo(r.sel.head, false)
  else commit(r.lines, r.sel, 'type')
}

function clipboardText(): string {
  if (!te.isEmpty(sel)) return te.textOf(state.lines, sel)
  return `${state.lines[sel.head.line - 1] ?? ''}\n`
}

// ------------------------------------------------ filling in a template
//
// After a template is inserted, Tab (or Enter) goes from part to part; the parts move with the
// typing. It ends at the last part, on Esc, on undo, or once the caret has left the template.

/** The whole template, the part being filled and the ones to come, as offsets in the text. */
let fill: { all: TextRange; now: TextRange; next: TextRange[] } | null = null

function offsetOf(p: Point): number {
  let at = p.col
  for (let n = 1; n < p.line; n++) at += state.lines[n - 1].length + 1
  return at
}

function pointAt(offset: number): Point {
  let line = 1
  while (line < state.lines.length && offset > state.lines[line - 1].length) offset -= state.lines[line++ - 1].length + 1
  return { line, col: offset }
}

function followFill(before: readonly string[], after: readonly string[]): void {
  if (!fill) return
  const [all, now, ...next] = shiftRanges([fill.all, fill.now, ...fill.next], before.join('\n'), after.join('\n'))
  fill = all && now ? { all, now, next: next.filter((r): r is TextRange => !!r) } : null
}

/** Goes to the template's next part; false when there is none to go to from here. */
function nextPart(sameLine: boolean): boolean {
  if (!fill) return false
  const at = offsetOf(sel.head)
  if (at < fill.all.from || at > fill.all.to) {
    fill = null
    return false
  }
  if (sameLine && pointAt(fill.now.from).line !== sel.head.line) return false
  const [now, ...next] = fill.next
  if (!now) return false
  sel = { anchor: pointAt(now.from), head: pointAt(now.to) }
  fill = next.length ? { ...fill, now, next } : null
  lastEdit.kind = ''
  goalCol = null
  drawSelection(true)
  return true
}

// ------------------------------------------------ autocomplete

/** The caret is in a comment or a string (blanked by codeOnly). */
function inText(): boolean {
  if (!state.language.cLike || !sel.head.col) return false
  return te.insideText(state.lines[sel.head.line - 1] ?? '', codeOnly(state.lines)[sel.head.line - 1] ?? '', sel.head.col)
}

let wordsCache: { text: string; words: string[] } | null = null
const completer = installComplete({
  caretRect() {
    const at = caretBox(sel.head)
    if (!at) return null
    const box = scrollBox.getBoundingClientRect()
    return { left: box.left + at.left - scrollBox.scrollLeft, top: box.top + at.top - scrollBox.scrollTop, height: at.height }
  },
  prefix() {
    if (!te.isEmpty(sel) || !state.language.cLike) return null
    const before = (state.lines[sel.head.line - 1] ?? '').slice(0, sel.head.col)
    const word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before)?.[0] ?? ''
    return { word, afterVoid: /\bvoid\s+$/.test(before.slice(0, before.length - word.length)) }
  },
  words() {
    if (wordsCache?.text !== state.text) wordsCache = { text: state.text, words: wordsOf(state.lines) }
    return wordsCache.words
  },
  types: () => projectTypes.keys(),
  templates(word) {
    if (state.language.id !== 'csharp') return []
    if (inText()) return []
    const code = codeOnly(state.lines)[sel.head.line - 1] ?? ''
    const from = sel.head.col - word.length
    const before = code.slice(0, from)
    const raw = state.lines[sel.head.line - 1]
    if (before.endsWith('.') && raw.slice(0, from) === before && !raw.slice(sel.head.col).trim()) return postfix(before)
    // Outside any type, `using` is the directive.
    const outside = !nav.scopeAt(sel.head.line).length
    return templatesAt(code.slice(0, from)).filter((t) => !outside || t.name !== 'using')
  },
  accept(item, prefix) {
    if (!editable()) return
    const head = sel.head
    const line = state.lines[head.line - 1] ?? ''
    const start = { line: head.line, col: head.col - prefix.length }
    fill = null
    if (item.template) {
      start.col -= item.template.receiver ?? 0
      const code = codeOnly(state.lines)
      const type = [...nav.scopeAt(head.line)].reverse().find((s) => ['class', 'struct', 'record'].includes(s.kind))
      const { text, stops } = expandTemplate(item.template, {
        indent: /^[ \t]*/.exec(line)![0],
        unit: indentUnitOf(),
        index: loopVariable(code, head.line),
        typeName: type?.name,
        modified: /\w\s+$/.test(line.slice(0, start.col))
      })
      const base = offsetOf(start)
      const [now, ...next] = stops.map((r) => ({ from: base + r.from, to: base + r.to }))
      const r = te.replace(state.lines, start, head, text)
      commit(r.lines, te.caretAt(r.caret), 'complete')
      sel = { anchor: pointAt(now.from), head: pointAt(now.to) }
      drawSelection(true)
      if (next.length) fill = { all: { from: base, to: base + text.length }, now, next }
      return
    }
    const ins = insertionOf(item, line.slice(0, start.col), /^[ \t]*/.exec(line)![0], indentUnitOf())
    const r = te.replace(state.lines, start, head, ins.text)
    const upTo = ins.text.slice(0, ins.caret).split('\n')
    const caret = { line: start.line + upTo.length - 1, col: (upTo.length > 1 ? 0 : start.col) + upTo[upTo.length - 1].length }
    commit(r.lines, te.caretAt(caret), 'complete')
  }
})

/** Keys in the code: the autocomplete list first, then editing; the list follows the typing. */
function editKey(e: KeyboardEvent): boolean {
  if (completer.onKey(e)) return true
  if (fill && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !(e.target as HTMLElement).closest?.('input, textarea, select')) {
    if (e.key === 'Escape') fill = null
    else if ((e.key === 'Tab' || e.key === 'Enter') && nextPart(e.key === 'Enter')) return true
  }
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && !e.altKey && !e.shiftKey && e.code === 'Space') {
    if ((e.target as HTMLElement).closest?.('input, textarea, select')) return false
    completer.update(true)
    return true
  }
  const handled = editKeyInner(e)
  if (!handled) return false
  if (e.key.length === 1 && /[A-Za-z0-9_]/.test(e.key) && !ctrl && !inText()) completer.update()
  else if (e.key === 'Backspace' && !ctrl && completer.isOpen()) completer.update()
  else completer.close()
  return true
}

const sameSel = (a: Sel | undefined, b: Sel) => !!a && te.textOf(state.lines, a) === te.textOf(state.lines, b) &&
  te.ordered(a)[0].line === te.ordered(b)[0].line && te.ordered(a)[0].col === te.ordered(b)[0].col
/** The selections smart selection went through, the present one last, to step back. */
let grown: Sel[] = []
function smartSelect(more: boolean): void {
  if (!sameSel(grown[grown.length - 1], sel)) grown = [sel]
  if (more) {
    const cLike = state.language.cLike
    const next = expandSelection(state.lines, cLike ? codeOnly(state.lines) : state.lines, nav.folds(), sel)
    if (!next) return
    grown.push(next)
  } else if (grown.length > 1) grown.pop()
  sel = grown[grown.length - 1]
  goalCol = null
  // The page's own scrolling follows the head, the end of a block: stay where the reader looks.
  drawSelection(false)
}

/** Typing, deleting, moving the caret and selecting in the code. True when the key was used. */
function editKeyInner(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement
  if (t.closest?.('input, textarea, select, .bar, .picker, .find, dialog, .renpop') || document.querySelector('.picker.open')) return false
  if (!state.lines.length) return false
  const ctrl = e.ctrlKey || e.metaKey
  const altGr = e.getModifierState?.('AltGraph')
  const shift = e.shiftKey
  const lines = state.lines
  const head = sel.head
  const [start, end] = te.ordered(sel)

  if (e.key.length === 1 && ((!ctrl && !e.altKey) || altGr)) {
    typeKey(e.key)
    return true
  }
  // Bookmarks: F11 (or Ctrl+Alt+K) sets one, Shift+F11 (or Ctrl+Alt+L) goes to the next.
  if ((e.key === 'F11' && !ctrl && !e.altKey) || (ctrl && e.altKey && !shift && (e.code === 'KeyK' || e.code === 'KeyL'))) {
    if (e.code === 'KeyL' || (e.key === 'F11' && shift)) nextBookmark()
    else toggleBookmark()
    return true
  }
  if (ctrl && !e.altKey) {
    if (e.code === 'Slash' || e.code === 'NumpadDivide') {
      const token = te.lineCommentOf(state.language.id)
      if (!token) showToast(`${state.language.name} has no line comments`)
      else if (editable()) {
        const r = te.toggleComment(lines, sel, token)
        commit(r.lines, r.sel, 'comment')
      }
    } else if (e.code === 'KeyZ') undo(shift)
    else if (e.code === 'KeyY') undo(true)
    else if (e.code === 'KeyA' && !shift) {
      sel = { anchor: { line: 1, col: 0 }, head: te.clamp(lines, { line: lines.length, col: Infinity }) }
      drawSelection(false)
    } else if (e.code === 'KeyD' && !shift) {
      if (!editable()) return true
      if (te.isEmpty(sel)) {
        const r = te.replace(lines, { line: head.line, col: lines[head.line - 1].length }, { line: head.line, col: lines[head.line - 1].length }, `\n${lines[head.line - 1]}`)
        commit(r.lines, te.caretAt({ line: head.line + 1, col: head.col }), 'duplicate')
      } else {
        const text = te.textOf(lines, sel)
        const r = te.replace(lines, end, end, text)
        commit(r.lines, { anchor: end, head: r.caret }, 'duplicate')
      }
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      if (!editable()) return true
      const r = e.key === 'Backspace' ? te.deleteBackward(lines, sel, true) : te.deleteForward(lines, sel, true)
      commit(r.lines, te.caretAt(r.caret), 'delete-word')
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      moveTo(e.key === 'ArrowLeft' ? te.wordLeft(lines, head) : te.wordRight(lines, head), shift)
    } else if (e.key === 'Home' || e.key === 'End') {
      moveTo(e.key === 'Home' ? { line: 1, col: 0 } : te.clamp(lines, { line: lines.length, col: Infinity }), shift)
    } else return false
    return true
  }
  if (e.altKey && !ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    if (!editable()) return true
    const r = te.moveLines(lines, sel, e.key === 'ArrowDown')
    if (r) commit(r.lines, r.sel, 'move')
    return true
  }
  if (e.altKey && shift && !ctrl && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    smartSelect(e.key === 'ArrowRight')
    return true
  }
  if (e.altKey) return false

  switch (e.key) {
    case 'Enter': {
      if (!editable()) return true
      const r = te.newline(lines, sel, indentUnitOf(), maskOf())
      commit(r.lines, te.caretAt(r.caret), 'newline')
      return true
    }
    case 'Tab': {
      if (!editable()) return true
      if (shift || start.line !== end.line) {
        const r = te.shiftLines(lines, sel, shift, indentUnitOf())
        commit(r.lines, r.sel, 'indent')
      } else typeText(indentUnitOf(), 'indent')
      return true
    }
    case 'Backspace':
    case 'Delete': {
      if (!editable()) return true
      const mask = e.key === 'Backspace' ? maskOf() : null
      if (mask && te.inEmptyPair(lines, sel, mask)) {
        const r = te.replace(lines, { line: head.line, col: head.col - 1 }, { line: head.line, col: head.col + 1 }, '')
        commit(r.lines, te.caretAt(r.caret), 'delete')
        return true
      }
      const r = e.key === 'Backspace' ? te.deleteBackward(lines, sel, false, indentUnitOf()) : te.deleteForward(lines, sel)
      commit(r.lines, te.caretAt(r.caret), 'delete')
      return true
    }
    case 'ArrowLeft':
    case 'ArrowRight':
      if (!shift && !te.isEmpty(sel)) moveTo(e.key === 'ArrowLeft' ? start : end, false)
      else moveTo(e.key === 'ArrowLeft' ? te.left(lines, head) : te.right(lines, head), shift)
      return true
    case 'ArrowUp':
    case 'ArrowDown':
    case 'PageUp':
    case 'PageDown': {
      const page = Math.max(1, Math.floor(scrollBox.clientHeight / (lineDiv(head.line)?.offsetHeight || 18)) - 2)
      const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : e.key === 'PageUp' ? -page : page
      const goal = goalCol ?? head.col
      let line = head.line
      if (Math.abs(step) === 1) line = verticalLine(line, step)
      else line = Math.max(1, Math.min(lines.length, line + step))
      const target =
        line === head.line && Math.abs(step) === 1 ? { line, col: step < 0 ? 0 : lines[line - 1].length } : { line, col: Math.min(goal, lines[line - 1].length) }
      goalCol = goal
      moveTo(target, shift, true)
      return true
    }
    case 'Home':
      moveTo(te.home(lines, head), shift)
      return true
    case 'End':
      moveTo({ line: head.line, col: lines[head.line - 1].length }, shift)
      return true
  }
  return false
}

function editingTarget(e: Event): boolean {
  const t = e.target as HTMLElement
  return !t.closest?.('input, textarea, select, .bar, .picker, .find, dialog, .renpop') && !!state.lines.length
}

document.addEventListener('copy', (e) => {
  if (!editingTarget(e) || !document.getSelection()?.anchorNode || !codeBox.contains(document.getSelection()!.anchorNode)) return
  e.preventDefault()
  e.clipboardData?.setData('text/plain', clipboardText())
})
document.addEventListener('cut', (e) => {
  if (!editingTarget(e)) return
  e.preventDefault()
  e.clipboardData?.setData('text/plain', clipboardText())
  if (!editable()) return
  if (te.isEmpty(sel)) {
    // Ctrl+X without a selection cuts the whole line.
    const n = sel.head.line
    const all = [...state.lines]
    all.splice(n - 1, 1)
    if (!all.length) all.push('')
    commit(all, te.caretAt(te.clamp(all, { line: n, col: 0 })), 'cut')
  } else {
    const r = te.replace(state.lines, sel.anchor, sel.head, '')
    commit(r.lines, te.caretAt(r.caret), 'cut')
  }
})
document.addEventListener('paste', (e) => {
  if (!editingTarget(e)) return
  const text = e.clipboardData?.getData('text/plain')
  if (!text) return
  e.preventDefault()
  typeText(text.replace(/\r\n?/g, '\n'), 'paste')
})

/** Puts lines `from`–`to` in the chat card with a question, for "ask agent to fix". */
async function askAgent(from: number, to: number, q: string): Promise<void> {
  await readFragments()
  const fragment: Snippet = {
    path: state.location?.path ?? null,
    startLine: from,
    endLine: to,
    code: dedent(state.lines.slice(from - 1, to).join('\n')),
    language: state.language.fence
  }
  if (!state.fragments.some((f) => sameSnippet(f, fragment)) && state.fragments.length < MAX_FRAGMENTS) await saveFragments([...state.fragments, fragment])
  addButton.style.display = 'none'
  bar.classList.add('open')
  question.value = q
  question.focus()
  if (!chatSelect.options.length || chatSelect.disabled) void loadChats()
}

// ---------------------------------------------------------------- start

state.scheme = document.documentElement.classList.contains('light') ? 'light' : 'dark'
await Promise.all([
  readSettings(),
  orca.host
    .call('editor.readTypography', {})
    .then((t) => (state.typography = t))
    .catch(() => undefined),
  highlighterReady.catch((e) => console.warn('highlighter failed', e))
])
applyLook()
void readFragments()

orca.document!.onDidChange((doc) => {
  if (doc.content.kind !== 'text') return
  state.version = doc.version
  state.readOnly = doc.readOnly
  if (doc.content.text === state.text && state.lines.length) return
  const first = state.text === '' && state.lines.length === 0
  // A change from outside (an agent, Unity, Source view) wins over edits not sent yet.
  dropUnsent()
  fill = null
  state.text = doc.content.text
  state.lines = state.text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n')
  sel = { anchor: te.clamp(state.lines, sel.anchor), head: te.clamp(state.lines, sel.head) }
  settleLanguage()
  nav.onDocument()
  void render(!first)
  scheduleStatus()
  void locate()
})
