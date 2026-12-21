// What kind of type a name is, so the reader can color interfaces, structs and enums apart from
// classes as Visual Studio does. The C# grammar cannot tell (`IComponent`, `Option.NullChecks`
// look like any type), so the worker collects the project's own declarations and this file knows
// the common Unity and .NET ones.

export type TypeKind = 'class' | 'struct' | 'interface' | 'enum'

const DECLARATION = /\b(class|struct|interface|enum|record(?:\s+struct|\s+class)?)\s+([A-Za-z_]\w*)/g

/** Type declarations in one file's text: `[name, kind]`. Comments may add a stray one; rare. */
export function scanTypes(text: string): [string, TypeKind][] {
  const found: [string, TypeKind][] = []
  for (const m of text.matchAll(DECLARATION)) {
    const word = m[1]
    const kind: TypeKind = word === 'record struct' || word.endsWith('struct') ? 'struct' : word.startsWith('record') ? 'class' : (word as TypeKind)
    found.push([m[2], kind])
  }
  return found
}

const UNITY_AND_DOTNET: Record<TypeKind, string[]> = {
  struct: [
    'Vector2', 'Vector3', 'Vector4', 'Vector2Int', 'Vector3Int', 'Quaternion', 'Color', 'Color32', 'Rect', 'RectInt', 'Bounds',
    'BoundsInt', 'Matrix4x4', 'Ray', 'Ray2D', 'RaycastHit', 'RaycastHit2D', 'LayerMask', 'Keyframe', 'Scene', 'Touch', 'Resolution',
    'ContactPoint', 'ContactPoint2D', 'ContactFilter2D', 'Plane', 'Pose', 'RangeInt', 'Hash128', 'JobHandle', 'NativeArray', 'NativeList',
    'float2', 'float3', 'float4', 'int2', 'int3', 'quaternion', 'DateTime', 'TimeSpan', 'DateTimeOffset', 'Guid', 'Span',
    'ReadOnlySpan', 'Memory', 'CancellationToken', 'KeyValuePair', 'Nullable', 'ValueTuple', 'Int16', 'Int32', 'Int64', 'UInt32',
    'UInt64', 'Single', 'Double', 'Boolean', 'Decimal', 'Char', 'Byte', 'IntPtr', 'UniTask', 'ValueTask'
  ],
  enum: [
    'KeyCode', 'ForceMode', 'ForceMode2D', 'Space', 'SendMessageOptions', 'FontStyle', 'TextAnchor', 'RenderMode', 'CursorLockMode',
    'RuntimePlatform', 'LogType', 'HideFlags', 'FilterMode', 'TextureFormat', 'PrimitiveType', 'CameraClearFlags',
    'RigidbodyConstraints', 'RigidbodyType2D', 'RigidbodyInterpolation', 'CollisionDetectionMode', 'CollisionDetectionMode2D',
    'AnimatorUpdateMode', 'AnimatorCullingMode', 'QueryTriggerInteraction', 'ShadowCastingMode', 'BuildTarget', 'Option',
    'StringComparison', 'StringSplitOptions', 'BindingFlags', 'FileMode', 'FileAccess', 'SearchOption', 'DayOfWeek',
    'MidpointRounding', 'TextAlignmentOptions', 'Ease', 'LoopType', 'PlayModeStateChange', 'MessageType', 'LoadSceneMode', 'TouchPhase'
  ],
  interface: [],
  class: []
}

const BUILTIN = new Map<string, TypeKind>()
for (const kind of Object.keys(UNITY_AND_DOTNET) as TypeKind[]) for (const name of UNITY_AND_DOTNET[kind]) BUILTIN.set(name, kind)

/** The kind of a type name: the project's own declaration, a known one, or `IName` for interfaces. */
export function kindOf(name: string, project?: ReadonlyMap<string, TypeKind>): TypeKind | null {
  const own = project?.get(name)
  if (own) return own
  const known = BUILTIN.get(name)
  if (known) return known
  return /^I[A-Z][a-z0-9]/.test(name) ? 'interface' : null
}

/** Like `scanTypes`, with the 1-based line of each declaration. */
export function scanTypesAt(text: string): [string, TypeKind, number][] {
  const found: [string, TypeKind, number][] = []
  let line = 1
  let counted = 0
  for (const m of text.matchAll(DECLARATION)) {
    for (let i = counted; i < m.index; i++) if (text.charCodeAt(i) === 10) line++
    counted = m.index
    const word = m[1]
    const kind: TypeKind = word === 'record struct' || word.endsWith('struct') ? 'struct' : word.startsWith('record') ? 'class' : (word as TypeKind)
    found.push([m[2], kind, line])
  }
  return found
}

/** A type declaration with its line and the names in its base list (`: Base, IFoo<T>` → Base, IFoo). */
export type TypeDecl = { name: string; kind: TypeKind; line: number; bases: string[] }

const WITH_BASES = /\b(class|struct|interface|enum|record(?:\s+struct|\s+class)?)\s+([A-Za-z_]\w*)(?:\s*<[^>{;]*>)?(?:\s*\([^){;]*\))?\s*(?::\s*([^{;]+?))?\s*(?:\bwhere\b[^{;]*)?(?=[{;]|$)/gm

/** Removes generic arguments: `IFoo<Bar<int>>` → `IFoo`, `A.B.C` → `C`. */
export function bareName(type: string): string {
  let depth = 0
  let out = ''
  for (const c of type) {
    if (c === '<' || c === '(') depth++
    else if (c === '>' || c === ')') depth--
    else if (depth === 0) out += c
  }
  const name = out.trim()
  return name.slice(name.lastIndexOf('.') + 1)
}

/** Splits a base list at top-level commas. */
function splitBases(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const c of list) {
    if (c === '<' || c === '(') depth++
    else if (c === '>' || c === ')') depth--
    if (c === ',' && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += c
  }
  parts.push(cur)
  return parts.map(bareName).filter((n) => /^[A-Za-z_]\w*$/.test(n))
}

/** Type declarations of one file with lines and bases. Enum underlying types are not bases. */
export function scanTypeDecls(text: string): TypeDecl[] {
  const found: TypeDecl[] = []
  let line = 1
  let counted = 0
  for (const m of text.matchAll(WITH_BASES)) {
    for (let i = counted; i < m.index; i++) if (text.charCodeAt(i) === 10) line++
    counted = m.index
    const word = m[1]
    const kind: TypeKind = word === 'record struct' || word.endsWith('struct') ? 'struct' : word.startsWith('record') ? 'class' : (word as TypeKind)
    found.push({ name: m[2], kind, line, bases: kind === 'enum' || !m[3] ? [] : splitBases(m[3]) })
  }
  return found
}
