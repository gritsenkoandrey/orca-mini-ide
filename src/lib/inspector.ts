export type Binding = { kind: 'field' | 'method'; name: string; value: string; object: string; path: string; line: number
  /** The asset a field points to; `value` is a stand-in until its name is known. */
  asset?: { guid: string; id: string }
}

/** Unity's own assets (default material, built-in sprites) have fixed GUIDs and no .meta. */
const BUILT_IN = /^0{16}[ef]0{15}$/

// Only direct serialized values and local persistent targets. Keep fileIDs as strings (64 bit).
export function bindings(yaml: string, guid: string, path: string): Binding[] {
  const lines = yaml.split(/\r?\n/)
  const docs = new Map<string, { first: number; end: number; go: string; name: string; script: string }>()
  let current
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const header = /^--- !u!\d+ &(-?\d+)/.exec(line)
    if (header) {
      if (current) current.end = i
      current = { first: i + 1, end: lines.length, go: '', name: '', script: '' }
      docs.set(header[1], current)
    } else if (current) {
      if (line.startsWith('  m_GameObject:')) current.go = /fileID: (-?\d+)/.exec(line)?.[1] ?? ''
      if (line.startsWith('  m_Name:')) current.name = line.slice(9).trim()
      if (line.startsWith('  m_Script:')) current.script = /guid: ([a-f0-9]{32})/.exec(line)?.[1] ?? ''
    }
  }
  const result: Binding[] = []
  function label(id: string) {
    const d = docs.get(id)
    return (d?.name || docs.get(d?.go ?? '')?.name || '#' + id).slice(0, 100)
  }
  for (const [id, d] of docs) {
    let calls = -1, event = '', target = '', parent = ''
    for (let i = d.first; i < d.end; i++) {
      const line = lines[i]
      const field = /^  (\w+):\s*(.*)$/.exec(line)
      if (field && d.script === guid && field[2] && !/^m_(?:ObjectHideFlags|CorrespondingSourceObject|PrefabInstance|PrefabAsset|GameObject|Enabled|EditorHideFlags|Script|Name|EditorClassIdentifier)$/.test(field[1])) {
        // Unity wraps long lines: the rest of a reference may be on the next one.
        const raw = field[2].startsWith('{') && !field[2].includes('}') ? field[2] + ' ' + (lines[i + 1] ?? '').trim() : field[2]
        const ref = /^\{fileID: (-?\d+)\}$/.exec(raw)
        const asset = /^\{fileID: (-?\d+), guid: ([0-9a-f]{32}), type: \d+\}$/.exec(raw)
        const value = ref ? (ref[1] === '0' ? 'None' : label(ref[1]))
          : asset ? (BUILT_IN.test(asset[2]) ? 'Unity built-in' : 'Asset ' + asset[2].slice(0, 8)) : raw
        const row: Binding = { kind: 'field', name: field[1], value: value.slice(0, 140), object: label(id), path, line: i + 1 }
        if (asset) row.asset = { guid: asset[2], id: asset[1] }
        result.push(row)
      }
      if (!line.trim()) continue
      const indent = line.search(/\S/)
      if (indent <= calls) { calls = -1; target = '' }
      if (line.trim() === 'm_PersistentCalls:') { calls = indent; event = parent; continue }
      if (calls < 0 && /^\s+\w+: *$/.test(line)) parent = line.trim().slice(0, -1)
      if (calls < 0) continue
      if (/^\s*-\s*m_Target:/.test(line)) {
        target = /^\s*-\s*m_Target: \{fileID: (-?\d+)\}\s*$/.exec(line)?.[1] ?? ''
      }
      const method = /^\s+m_MethodName: (\w+)\s*$/.exec(line)
      if (method && docs.get(target)?.script === guid) {
        result.push({ kind: 'method', name: method[1], value: event || 'UnityEvent', object: label(id) + ' → ' + label(target), path, line: i + 1 })
        target = ''
      }
    }
  }
  return result
}
