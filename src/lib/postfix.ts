import type { Template } from './templates'

// A standalone receiver, optionally with calls or indexers, at the beginning of a statement.
export function postfix(before: string): Template[] {
  const match = /^\s*([A-Za-z_]\w*(?:(?:\.\w+)|(?:\([^(){};"'\\]*\))|(?:\[[\w.]+\]))*)\.$/.exec(before)
  if (!match) return []
  const x = match[1]
  const block = '\n{\n\t$0\n}'
  const stem = /(?:^|\.)(\w+)(?:\([^()]*\))?$/.exec(x)?.[1] ?? ''
  const variable = stem.replace(/^Get(?=[A-Z])/, '').replace(/^./, c => c.toLowerCase())
  const local = variable && variable !== x ? variable : 'value'
  const item = /^[a-z]\w+ies$/.test(stem) ? stem.slice(0, -3) + 'y' : /^[a-z]\w+s$/.test(stem) ? stem.slice(0, -1) : 'item'
  const bodies: Record<string, string> = {
    null: 'if (' + x + ' == null)' + block,
    notnull: 'if (' + x + ' != null)' + block,
    if: 'if (' + x + ')' + block,
    not: '!' + x + '$0',
    foreach: 'foreach (var ' + '${1:' + item + '} in ' + x + ')' + block,
    var: 'var ' + '${1:' + local + '} = ' + x + ';$0',
    log: 'Debug.Log(' + x + ');$0',
    logv: 'Debug.Log($"' + x + ': {' + x + '}");$0',
    return: 'return ' + x + ';$0'
  }
  return Object.entries(bodies).map(([name, body]) => ({
    name, body, scope: 'statement', detail: 'Postfix · ' + x, receiver: x.length + 1
  }))
}
