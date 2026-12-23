// Autocomplete for the reader, without a compiler: words of the file, the project's types, Unity
// messages with their parameters, common Unity API names and C# keywords. Pure, for tests.
import { fuzzyScore } from './fuzzy'
import type { Template } from './templates'

export type CompletionKind = 'template' | 'message' | 'type' | 'api' | 'word' | 'keyword'
export type Completion = { label: string; kind: CompletionKind; detail?: string; template?: Template }

/** Unity messages and their parameters, for `void On…` completions with a body. */
export const UNITY_SIGNATURES: Record<string, string> = {
  Awake: '',
  Start: '',
  Update: '',
  FixedUpdate: '',
  LateUpdate: '',
  OnEnable: '',
  OnDisable: '',
  OnDestroy: '',
  OnValidate: '',
  Reset: '',
  OnGUI: '',
  OnDrawGizmos: '',
  OnDrawGizmosSelected: '',
  OnApplicationQuit: '',
  OnApplicationPause: 'bool pauseStatus',
  OnApplicationFocus: 'bool hasFocus',
  OnBecameVisible: '',
  OnBecameInvisible: '',
  OnTriggerEnter: 'Collider other',
  OnTriggerExit: 'Collider other',
  OnTriggerStay: 'Collider other',
  OnCollisionEnter: 'Collision collision',
  OnCollisionExit: 'Collision collision',
  OnCollisionStay: 'Collision collision',
  OnTriggerEnter2D: 'Collider2D other',
  OnTriggerExit2D: 'Collider2D other',
  OnTriggerStay2D: 'Collider2D other',
  OnCollisionEnter2D: 'Collision2D collision',
  OnCollisionExit2D: 'Collision2D collision',
  OnCollisionStay2D: 'Collision2D collision',
  OnControllerColliderHit: 'ControllerColliderHit hit',
  OnParticleCollision: 'GameObject other',
  OnMouseDown: '',
  OnMouseUp: '',
  OnMouseEnter: '',
  OnMouseExit: '',
  OnMouseOver: '',
  OnMouseDrag: '',
  OnAnimatorMove: '',
  OnAnimatorIK: 'int layerIndex',
  OnTransformParentChanged: '',
  OnRenderObject: ''
}

const UNITY_API = `GetComponent GetComponentInChildren GetComponentInParent GetComponents TryGetComponent AddComponent Instantiate Destroy DestroyImmediate
DontDestroyOnLoad FindFirstObjectByType FindAnyObjectByType FindObjectsByType StartCoroutine StopCoroutine StopAllCoroutines Invoke InvokeRepeating CancelInvoke
SetActive CompareTag gameObject transform enabled isActiveAndEnabled activeSelf activeInHierarchy name tag layer
position localPosition rotation localRotation eulerAngles localEulerAngles localScale lossyScale forward right up parent SetParent
Translate Rotate LookAt TransformPoint InverseTransformPoint TransformDirection childCount GetChild Find
Vector2 Vector3 Vector4 Quaternion Mathf Color Color32 Rect Bounds Ray RaycastHit RaycastHit2D LayerMask Matrix4x4
Time deltaTime fixedDeltaTime unscaledDeltaTime timeScale time Debug Log LogWarning LogError DrawLine DrawRay
Physics Physics2D Raycast RaycastAll SphereCast OverlapSphere OverlapCircle Linecast
Rigidbody Rigidbody2D Collider Collider2D BoxCollider SphereCollider CapsuleCollider MeshCollider CharacterController
AddForce AddTorque velocity linearVelocity angularVelocity MovePosition MoveRotation isKinematic useGravity
Animator SetTrigger SetBool SetFloat SetInteger Play CrossFade AudioSource PlayOneShot Camera main ScreenToWorldPoint WorldToScreenPoint ScreenPointToRay
Input GetKey GetKeyDown GetKeyUp GetAxis GetAxisRaw GetMouseButton GetMouseButtonDown mousePosition KeyCode
Lerp LerpUnclamped Slerp MoveTowards RotateTowards SmoothDamp Clamp Clamp01 Abs Min Max Sign Approximately PingPong Repeat Random Range
Coroutine IEnumerator WaitForSeconds WaitForSecondsRealtime WaitForEndOfFrame WaitForFixedUpdate WaitUntil WaitWhile yield
MonoBehaviour ScriptableObject GameObject Transform Component Behaviour Object Sprite SpriteRenderer Renderer MeshRenderer Material Texture2D
SerializeField Header Tooltip Range Space HideInInspector RequireComponent CreateAssetMenu DisallowMultipleComponent ExecuteAlways ContextMenu
UnityEngine UnityEvent AddListener RemoveListener Invoke SceneManager LoadScene PlayerPrefs GetInt SetInt GetFloat SetFloat GetString SetString Save
ToString Equals GetHashCode Count Length Add Remove Clear Contains IndexOf Insert List Dictionary HashSet Queue Stack Action Func`
  .split(/\s+/)
  .filter(Boolean)

const KEYWORDS = `public private protected internal static readonly const void return if else for foreach while do switch case break continue new null true false
class struct interface enum namespace using var this base override virtual abstract sealed async await try catch finally throw default
int float double bool string char long byte object out ref in is as get set value event delegate params nameof typeof`
  .split(/\s+/)
  .filter(Boolean)

/** Identifiers of a text (3 characters or more), most used first. */
export function wordsOf(lines: readonly string[], limit = 4000): string[] {
  const counts = new Map<string, number>()
  for (const line of lines) {
    for (const m of line.matchAll(/[A-Za-z_][A-Za-z0-9_]{2,}/g)) counts.set(m[0], (counts.get(m[0]) ?? 0) + 1)
    if (counts.size > limit * 2) break
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w]) => w)
}

/**
 * Completions for the word being typed. Words that start with it come first (exact case first),
 * then fuzzy matches (`gcic` → GetComponentInChildren). The word itself, as typed, is not offered.
 * After `void ` only Unity messages and words are offered. `templates` are the code templates that
 * fit here; one named like a keyword stands in for it, and comes first even when typed in full.
 */
export function complete(prefix: string, sources: { words: readonly string[]; types: Iterable<string>; templates?: readonly Template[] }, afterVoid = false, limit = 30): Completion[] {
  if (!prefix) return []
  const lower = prefix.toLowerCase()
  const items = new Map<string, Completion>()
  const add = (label: string, kind: CompletionKind, detail?: string) => {
    if (label === prefix || items.has(label)) return
    items.set(label, { label, kind, detail })
  }
  for (const t of sources.templates ?? []) {
    if (t.name.startsWith(lower)) items.set(t.name, { label: t.name, kind: 'template', detail: t.detail, template: t })
  }
  for (const [name, params] of Object.entries(UNITY_SIGNATURES)) add(name, 'message', `(${params})`)
  if (!afterVoid) {
    for (const t of sources.types) add(t, 'type')
    for (const k of KEYWORDS) add(k, 'keyword')
    for (const a of UNITY_API) add(a, 'api')
  }
  for (const w of sources.words) add(w, 'word')
  const scored: { item: Completion; score: number }[] = []
  for (const item of items.values()) {
    let score: number | null
    if (item.label.startsWith(prefix)) score = 3000
    else if (item.label.toLowerCase().startsWith(lower)) score = 2000
    else score = prefix.length >= 2 ? fuzzyScore(prefix, item.label) : null
    if (score === null) continue
    // `pr` means `private` before `prop`; `fo` means the loop, and a full name means its template.
    if (item.kind === 'template') score += item.label === prefix ? 2000 : KEYWORDS.includes(item.label) ? 1000 : -1
    if (afterVoid && item.kind === 'message') score += 5000
    scored.push({ item, score })
  }
  return scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label)).slice(0, limit).map((s) => s.item)
}

/**
 * What accepting a completion inserts. A Unity message after `void ` becomes a whole method with
 * its parameters and an empty body; `caret` is where the caret goes in the inserted text.
 */
export function insertionOf(item: Completion, lineBefore: string, indent: string, unit = '    '): { text: string; caret: number } {
  if (item.kind === 'message' && /\bvoid\s+$/.test(lineBefore)) {
    const params = UNITY_SIGNATURES[item.label] ?? ''
    const head = `${item.label}(${params})\n${indent}{\n${indent}${unit}`
    return { text: `${head}\n${indent}}`, caret: head.length }
  }
  return { text: item.label, caret: item.label.length }
}
