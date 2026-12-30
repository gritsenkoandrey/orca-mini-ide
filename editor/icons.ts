// Inline SVG icons for the reader (24×24 grid, stroked with currentColor), and Rider-style symbol
// icons: a colored circle with the kind's letter and, for non-public members, an access badge.
import type { CsSymbol, SymbolKind } from '../src/lib/csharp'

const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  goto: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  structure: '<path d="M8 6h13M13 12h8M13 18h8M3 4v4a2 2 0 0 0 2 2h3M8 14H5a2 2 0 0 1-2-2v6a2 2 0 0 0 2 2h3"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
  palette:
    '<path d="M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.3-4-7.6-9-7.6z"/><circle cx="7.5" cy="11" r="1"/><circle cx="11" cy="7" r="1"/><circle cx="15.5" cy="8.5" r="1"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  send: '<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M9 13v1M15 13v1"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-7 4-11 8"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  zap: '<path d="M13 2 4 14h8l-1 8 9-12h-8z"/>',
  refs: '<path d="M9 7H6a4 4 0 0 0 0 8h3M15 7h3a4 4 0 0 1 0 8h-3M8 11h8"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
  spinner: '<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
  diff: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5V15a3 3 0 0 0 3 3h6.5M18 15.5V9a3 3 0 0 0-3-3H8.5"/><path d="m13 15 3 3-3 3M11 9 8 6l3-3"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
  warning: '<path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  cube: '<path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="m3 7 9 5 9-5M12 12v10"/>',
  revert: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  hammer: '<path d="m15 12-8.4 8.4a2 2 0 0 1-2.8-2.8L12.2 9"/><path d="m18 15 4-4-6.6-6.6a3 3 0 0 0-4.2 0L9 6.6l6 6z"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  replace: '<path d="M4 7h11l-3-3M20 17H9l3 3"/>'
} as const

export type IconName = keyof typeof PATHS

export function svg(name: IconName, size = 14): string {
  return `<svg class="icon icon-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`
}

export function iconEl(name: IconName, size = 14): HTMLElement {
  const span = document.createElement('span')
  span.className = 'ic'
  span.innerHTML = svg(name, size)
  return span
}

export type Access = 'public' | 'private' | 'protected' | 'internal' | null

/** Rider's colors, roughly: types blue/green/orange, methods red, fields orange, properties purple. */
const SYMBOL: Record<SymbolKind, [string, string]> = {
  namespace: ['{}', '#8b8e96'],
  class: ['C', '#4a86c7'],
  record: ['R', '#4a86c7'],
  struct: ['S', '#8f6fd6'],
  interface: ['I', '#4f9e5c'],
  enum: ['E', '#c98d2e'],
  method: ['m', '#d0566b'],
  constructor: ['c', '#d0566b'],
  property: ['p', '#a66fcf'],
  field: ['f', '#c98d2e'],
  event: ['e', '#c9a227'],
  enumMember: ['v', '#c98d2e']
}

/**
 * True when the name at `line`:`start` is a private member of a type in this file, so nothing
 * outside the file can use it. `code` has comments and strings blanked. Not for a partial type
 * (its other files may use it) or a member of something else (`other.speed`).
 */
export function isPrivateHere(code: readonly string[], symbols: readonly CsSymbol[], name: string, line: number, start: number): boolean {
  if (code.some((l) => /\bpartial\s+(?:class|struct|record|interface)\b/.test(l))) return false
  const before = (code[line - 1] ?? '').slice(0, start)
  if (/\.\s*$/.test(before) && !/\bthis\s*\??\.\s*$/.test(before)) return false
  const found = symbols.filter((s) => s.name === name && s.kind !== 'constructor')
  return found.length > 0 && found.every((s) => {
    if (s.kind !== 'field' && s.kind !== 'property' && s.kind !== 'method' && s.kind !== 'event') return false
    // `int IUnit.Level` implements an interface: callers go through it.
    if ((code[s.line - 1] ?? '')[s.col - 1] === '.') return false
    const parent = symbols.slice(0, symbols.indexOf(s)).reverse().find((p) => p.depth < s.depth)
    return parent?.kind !== 'interface' && accessOf(code[s.line - 1] ?? '', s.col, s.kind) === 'private'
  })
}

/** The access a declaration line states before the name at `col`; C# members default to private. */
export function accessOf(line: string, col: number, kind: SymbolKind): Access {
  const head = line.slice(0, col)
  if (/\bprivate\s+protected\b|\bprotected\s+internal\b|\bprotected\b/.test(head)) return 'protected'
  if (/\bprivate\b/.test(head)) return 'private'
  if (/\binternal\b/.test(head)) return 'internal'
  if (/\bpublic\b/.test(head)) return 'public'
  if (kind === 'enumMember' || kind === 'namespace') return null
  return /^\s*(class|struct|interface|enum|record)\b/.test(head.trim()) ? 'internal' : 'private'
}

const BADGE: Record<Exclude<Access, null | 'public'>, string> = {
  // A padlock, a key-ish half-lock and a house-ish square.
  private: '<rect x="13" y="16" width="10" height="7" rx="1.5" fill="#e0a23c" stroke="#1e1f22" stroke-width="1"/><path d="M15 16v-2a3 3 0 0 1 6 0v2" fill="none" stroke="#e0a23c" stroke-width="1.8"/>',
  protected: '<rect x="13" y="16" width="10" height="7" rx="1.5" fill="#e0a23c" stroke="#1e1f22" stroke-width="1"/><path d="M15 16v-2a3 3 0 0 1 6 0" fill="none" stroke="#e0a23c" stroke-width="1.8"/>',
  internal: '<rect x="14" y="15" width="8" height="8" rx="1.5" fill="#8b8e96" stroke="#1e1f22" stroke-width="1"/>'
}

/** A symbol icon: colored circle with a letter, plus an access badge for non-public declarations. */
export function symbolIcon(kind: SymbolKind, access: Access = null, size = 16): HTMLElement {
  const [letter, color] = SYMBOL[kind] ?? ['?', '#8b8e96']
  const span = document.createElement('span')
  span.className = 'sym'
  const badge = access && access !== 'public' ? BADGE[access] : ''
  const typeLike = kind === 'class' || kind === 'struct' || kind === 'interface' || kind === 'enum' || kind === 'record'
  const shape = typeLike ? `<circle cx="11" cy="11" r="9.5" fill="${color}"/>` : `<rect x="1.5" y="1.5" width="19" height="19" rx="5" fill="${color}"/>`
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${shape}<text x="11" y="15.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${letter.length > 1 ? 9 : 12}" font-weight="700" fill="#fff">${letter}</text>${badge}</svg>`
  return span
}

/** A file icon with a short language label, such as "C#" or "{}". */
export function fileIcon(badge: string, color: string, size = 16): HTMLElement {
  const span = document.createElement('span')
  span.className = 'sym'
  const text = badge.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const font = badge.length > 2 ? 6 : 8
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2h10l5 5v15H5z" fill="${color}" opacity=".22"/><path d="M5 2h10l5 5v15H5z" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"/><text x="12.5" y="18" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${font}" font-weight="800" fill="${color}">${text}</text></svg>`
  return span
}

/** File icon for a C# script. */
export function csFileIcon(size = 16): HTMLElement {
  return fileIcon('C#', '#6aab73', size)
}
