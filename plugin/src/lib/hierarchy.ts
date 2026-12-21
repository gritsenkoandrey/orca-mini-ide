// Inheritance without a compiler: base lists read from the text (`class A : B, IC`), matched by
// simple name. Good enough to answer "who implements IComponent" and "what does this override".
import { outline, type SymbolKind } from './csharp'
import { scanTypeDecls, type TypeKind } from './typekinds'

export type HierMember = { name: string; line: number; kind: SymbolKind; override: boolean; overridable: boolean }
export type HierType = { name: string; kind: TypeKind; path: string; line: number; bases: string[]; members: HierMember[] }
export type HierTarget = { label: string; path: string; line: number; kind: string; detail: string }
/** A gutter icon: `up` — what this overrides or implements, `down` — what overrides or implements it. */
export type HierMark = { line: number; up: HierTarget[]; down: HierTarget[] }

const MEMBER_KINDS = new Set<SymbolKind>(['method', 'property', 'event'])

/** Types of one file with their bases and members (methods, properties, events). */
export function typesOfFile(path: string, text: string): HierType[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const decls = scanTypeDecls(lines.join('\n'))
  const symbols = outline(lines)
  const out: HierType[] = []
  symbols.forEach((s, i) => {
    const decl = decls.find((d) => d.line === s.line && d.name === s.name)
    if (!decl) return
    const members: HierMember[] = []
    for (let j = i + 1; j < symbols.length && symbols[j].depth > s.depth; j++) {
      const m = symbols[j]
      if (m.depth !== s.depth + 1 || !MEMBER_KINDS.has(m.kind)) continue
      const head = lines[m.line - 1].slice(0, m.col)
      members.push({ name: m.name, line: m.line, kind: m.kind, override: /\boverride\b/.test(head), overridable: /\b(virtual|abstract)\b/.test(head) })
    }
    out.push({ ...decl, path, members })
  })
  return out
}

export class Hierarchy {
  private byName = new Map<string, HierType[]>()
  private children = new Map<string, HierType[]>()

  constructor(types: readonly HierType[]) {
    for (const t of types) {
      push(this.byName, t.name, t)
      for (const b of new Set(t.bases)) push(this.children, b, t)
    }
  }

  /** Every type deriving from or implementing `name`, nearest first. */
  inheritors(name: string, limit = 300): HierType[] {
    const seen = new Set<HierType>()
    const queue = [name]
    const names = new Set([name])
    while (queue.length && seen.size < limit) {
      for (const child of this.children.get(queue.shift()!) ?? []) {
        if (seen.has(child)) continue
        seen.add(child)
        if (!names.has(child.name)) {
          names.add(child.name)
          queue.push(child.name)
        }
      }
    }
    return [...seen]
  }

  /** Every base of `type` declared in the project, nearest first. */
  ancestors(type: HierType, limit = 50): HierType[] {
    const seen = new Set<HierType>()
    const names = new Set([type.name])
    const queue = [...type.bases]
    while (queue.length && seen.size < limit) {
      const name = queue.shift()!
      if (names.has(name)) continue
      names.add(name)
      for (const t of this.byName.get(name) ?? []) {
        seen.add(t)
        queue.push(...t.bases)
      }
    }
    return [...seen]
  }

  /** Gutter icons for the types and members of one file. */
  marks(path: string): HierMark[] {
    const out: HierMark[] = []
    for (const type of this.byName.values()) {
      for (const t of type) {
        if (t.path !== path) continue
        const ancestors = this.ancestors(t)
        const inheritors = this.inheritors(t.name)
        const typeMark = { line: t.line, up: ancestors.filter((a) => t.bases.includes(a.name)).map(typeTarget), down: inheritors.map(typeTarget) }
        if (typeMark.up.length || typeMark.down.length) out.push(typeMark)
        for (const m of t.members) {
          const up: HierTarget[] = []
          for (const a of ancestors) {
            const base = a.members.find((x) => x.name === m.name && x.kind === m.kind)
            if (!base) continue
            if (a.kind === 'interface' || (m.override && (base.overridable || base.override))) up.push(memberTarget(a, base, a.kind === 'interface' ? 'implements' : 'overrides'))
          }
          const down: HierTarget[] = []
          if (t.kind === 'interface' || m.overridable || m.override) {
            for (const d of inheritors) {
              const sub = d.members.find((x) => x.name === m.name && x.kind === m.kind)
              if (sub && (t.kind === 'interface' || sub.override)) down.push(memberTarget(d, sub, t.kind === 'interface' ? 'implementation' : 'override'))
            }
          }
          if (up.length || down.length) out.push({ line: m.line, up, down })
        }
      }
    }
    return out.sort((a, b) => a.line - b.line)
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function typeTarget(t: HierType): HierTarget {
  return { label: t.name, path: t.path, line: t.line, kind: t.kind, detail: t.bases.length ? `: ${t.bases.join(', ')}` : '' }
}

function memberTarget(t: HierType, m: HierMember, what: string): HierTarget {
  return { label: `${t.name}.${m.name}`, path: t.path, line: m.line, kind: m.kind, detail: what }
}
