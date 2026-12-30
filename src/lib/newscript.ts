// New C# scripts from a template, in the style of the scripts beside them. The .meta is Unity's to
// make: it writes one, with a fresh GUID, when it next looks at the project.
import { validName } from './rename'

export const SCRIPT_KINDS = [
  { value: 'behaviour', label: 'MonoBehaviour' },
  { value: 'scriptable', label: 'ScriptableObject' },
  { value: 'class', label: 'Class' },
  { value: 'interface', label: 'Interface' },
  { value: 'struct', label: 'Struct' },
  { value: 'enum', label: 'Enum' }
] as const
export type ScriptKind = (typeof SCRIPT_KINDS)[number]['value']

/** The namespace most of the scripts beside the new one use; null when most have none. */
export function commonNamespace(sources: readonly string[]): string | null {
  const counts = new Map<string, number>()
  for (const s of sources) {
    const name = /^[ \t]*namespace\s+([\w.]+)/m.exec(s)?.[1] ?? ''
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]
  return best?.[0] || null
}

/** Why a script cannot have this name, or null. */
export function nameProblem(name: string): string | null {
  if (!name) return 'Type a name'
  return validName(name) && !name.startsWith('@') ? null : 'Not a C# class name'
}

export function scriptText(kind: ScriptKind, name: string, namespace: string | null, eol = '\n'): string {
  const unity = kind === 'behaviour' || kind === 'scriptable'
  const body =
    kind === 'behaviour' ? [`public class ${name} : MonoBehaviour`, '{', '    private void Start()', '    {', '    }', '', '    private void Update()', '    {', '    }', '}']
    : kind === 'scriptable' ? [`[CreateAssetMenu(fileName = "${name}", menuName = "Game/${name}")]`, `public class ${name} : ScriptableObject`, '{', '}']
    : [`public ${kind} ${name}`, '{', '}']
  const code = namespace ? [`namespace ${namespace}`, '{', ...body.map((l) => (l ? `    ${l}` : l)), '}'] : body
  return [...(unity ? ['using UnityEngine;', ''] : []), ...code, ''].join(eol)
}
