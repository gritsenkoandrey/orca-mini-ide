// Rider-style hints above types and members ("code vision"), without a compiler: how often a
// name is mentioned in the project's scripts, who changed the member last (git blame) and
// whether a method is one Unity calls by name.
import type { CsSymbol, SymbolKind } from './csharp'

/** Kinds that get a hint line, as in Rider: types and callable members, not fields. */
export const VISION_KINDS = new Set<SymbolKind>(['class', 'struct', 'interface', 'enum', 'record', 'method', 'constructor', 'property', 'event'])

/** Methods Unity calls by name on MonoBehaviour, ScriptableObject and Editor classes. */
export const UNITY_MESSAGES = new Set([
  'Awake', 'Start', 'Update', 'FixedUpdate', 'LateUpdate', 'OnEnable', 'OnDisable', 'OnDestroy', 'OnValidate', 'Reset',
  'OnGUI', 'OnInspectorGUI', 'OnSceneGUI', 'OnApplicationQuit', 'OnApplicationPause', 'OnApplicationFocus',
  'OnTriggerEnter', 'OnTriggerExit', 'OnTriggerStay', 'OnTriggerEnter2D', 'OnTriggerExit2D', 'OnTriggerStay2D',
  'OnCollisionEnter', 'OnCollisionExit', 'OnCollisionStay', 'OnCollisionEnter2D', 'OnCollisionExit2D', 'OnCollisionStay2D',
  'OnControllerColliderHit', 'OnParticleCollision', 'OnParticleTrigger', 'OnJointBreak', 'OnJointBreak2D',
  'OnMouseDown', 'OnMouseUp', 'OnMouseUpAsButton', 'OnMouseEnter', 'OnMouseExit', 'OnMouseOver', 'OnMouseDrag',
  'OnBecameVisible', 'OnBecameInvisible', 'OnWillRenderObject', 'OnPreCull', 'OnPreRender', 'OnPostRender', 'OnRenderObject',
  'OnRenderImage', 'OnDrawGizmos', 'OnDrawGizmosSelected', 'OnAnimatorMove', 'OnAnimatorIK', 'OnTransformParentChanged',
  'OnTransformChildrenChanged', 'OnRectTransformDimensionsChange', 'OnCanvasGroupChanged', 'OnBeforeTransformParentChanged',
  'OnDidApplyAnimationProperties', 'OnAudioFilterRead', 'OnServerInitialized', 'OnConnectedToServer', 'CreateGUI', 'OnSelectionChange',
  'OnFocus', 'OnLostFocus', 'OnHierarchyChange', 'OnProjectChange', 'OnInspectorUpdate', 'OnWizardCreate', 'OnWizardUpdate'
])

/** Last line (1-based, inclusive) each symbol's declaration and body cover. */
export function memberEnds(symbols: readonly CsSymbol[], lineCount: number): number[] {
  return symbols.map((s, i) => {
    for (let j = i + 1; j < symbols.length; j++) {
      if (symbols[j].depth <= s.depth && symbols[j].line > s.line) return symbols[j].line - 1
    }
    return lineCount
  })
}

export type Blame = {
  authors: string[]
  /** Per line (index 0 is line 1): index into `authors`, -1 when unknown. */
  lineAuthor: number[]
  /** Per line: author time in seconds; 0 for uncommitted lines. */
  lineTime: number[]
  /** Per line: true when the line is not committed yet. */
  uncommitted: boolean[]
}

/** Parses `git blame --line-porcelain`. */
export function parseBlame(stdout: string): Blame {
  const blame: Blame = { authors: [], lineAuthor: [], lineTime: [], uncommitted: [] }
  const index = new Map<string, number>()
  let author = ''
  let time = 0
  let zero = false
  let final = 0
  for (const line of stdout.split('\n')) {
    const header = /^([0-9a-f]{40}) \d+ (\d+)/.exec(line)
    if (header) {
      zero = /^0+$/.test(header[1])
      final = Number(header[2])
      continue
    }
    if (line.startsWith('author ')) author = line.slice(7)
    else if (line.startsWith('author-time ')) time = Number(line.slice(12))
    else if (line.startsWith('\t') && final > 0) {
      let i = index.get(author)
      if (i === undefined) {
        i = blame.authors.length
        blame.authors.push(author)
        index.set(author, i)
      }
      blame.lineAuthor[final - 1] = zero ? -1 : i
      blame.lineTime[final - 1] = zero ? 0 : time
      blame.uncommitted[final - 1] = zero
    }
  }
  return blame
}

export type Authorship = { author: string | null; others: number; uncommitted: boolean }

/** Who changed lines `from`..`to` last, how many others touched them, and whether some are new. */
export function authorship(blame: Blame, from: number, to: number): Authorship {
  let latest = -1
  let latestTime = -1
  let uncommitted = false
  const seen = new Set<number>()
  for (let n = from; n <= to; n++) {
    if (blame.uncommitted[n - 1]) uncommitted = true
    const a = blame.lineAuthor[n - 1]
    if (a === undefined || a < 0) continue
    seen.add(a)
    if (blame.lineTime[n - 1] > latestTime) {
      latestTime = blame.lineTime[n - 1]
      latest = a
    }
  }
  return { author: latest >= 0 ? blame.authors[latest] : null, others: Math.max(0, seen.size - 1), uncommitted }
}

function escape(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whole-word mentions of each name in `text`, added into `counts`. */
export function countMentions(text: string, names: readonly string[], counts: Map<string, number>): void {
  if (!names.length) return
  const re = new RegExp(`(?<![\\w])(?:${names.map(escape).join('|')})(?![\\w])`, 'g')
  for (const m of text.matchAll(re)) counts.set(m[0], (counts.get(m[0]) ?? 0) + 1)
}

/** "no usages", "1 usage", "5 usages". */
export function mentions(n: number): string {
  if (n === 0) return 'no usages'
  return `${n} ${n === 1 ? 'usage' : 'usages'}`
}
