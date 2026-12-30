// Builds the panel's tree from a flat list of script paths. Pure: no Orca or Node imports, so the
// panel can use it. Only expanded folders get children, which keeps the render small.
import type { TreeItem } from 'orca'

export type DirNode = {
  name: string
  /** Project-relative path with `/`; '' for the root. */
  path: string
  dirs: Map<string, DirNode>
  /** File names directly in this folder. */
  files: string[]
}

export const DIR_PREFIX = 'd:'
export const FILE_PREFIX = 'f:'

export const dirKey = (p: string): string => DIR_PREFIX + p
export const fileKey = (p: string): string => FILE_PREFIX + p

/** The file path a tree key names, or null for a folder key. */
export function filePathOf(key: string): string | null {
  return key.startsWith(FILE_PREFIX) ? key.slice(FILE_PREFIX.length) : null
}

export function buildIndex(files: readonly string[]): DirNode {
  const root: DirNode = { name: '', path: '', dirs: new Map(), files: [] }
  for (const file of files) {
    const parts = file.split('/')
    let node = root
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i]
      let next = node.dirs.get(name)
      if (!next) {
        next = { name, path: node.path ? `${node.path}/${name}` : name, dirs: new Map(), files: [] }
        node.dirs.set(name, next)
      }
      node = next
    }
    node.files.push(parts[parts.length - 1])
  }
  return root
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
const byName = (a: string, b: string): number => collator.compare(a, b)

/** Extra fields for a file row, such as a change letter; called with the file's path. */
export type Decorate = (path: string) => Partial<Pick<TreeItem, 'description' | 'icon' | 'disabled'>> | undefined

/** Rows under a file, such as its search matches; a file with rows opens like a folder. */
export type FileChildren = (path: string) => TreeItem[] | undefined

/** A folder holding nothing but one folder shares its row, as in VS Code: `Assets/Scripts`. */
function compact(dir: DirNode): { dir: DirNode; label: string } {
  let label = dir.name
  while (dir.files.length === 0 && dir.dirs.size === 1) {
    dir = [...dir.dirs.values()][0]
    label += `/${dir.name}`
  }
  return { dir, label }
}

/** Files in a folder and below it. */
export function countFiles(node: DirNode): number {
  let total = node.files.length
  for (const dir of node.dirs.values()) total += countFiles(dir)
  return total
}

/**
 * Tree items for `node`'s children: folders first, then files, each sorted by name. With `counts`
 * each folder says how many files it holds.
 */
export function toItems(
  node: DirNode,
  expanded: ReadonlySet<string>,
  decorate?: Decorate,
  fileChildren?: FileChildren,
  counts = false
): TreeItem[] {
  const items: TreeItem[] = []
  for (const name of [...node.dirs.keys()].sort(byName)) {
    const { dir, label } = compact(node.dirs.get(name) as DirNode)
    const key = dirKey(dir.path)
    const row: TreeItem = { key, label, icon: 'folder' }
    if (counts) row.description = String(countFiles(dir))
    items.push(
      expanded.has(key)
        ? { ...row, children: toItems(dir, expanded, decorate, fileChildren, counts) }
        : { ...row, hasChildren: true }
    )
  }
  for (const name of [...node.files].sort(byName)) {
    const path = node.path ? `${node.path}/${name}` : name
    const key = fileKey(path)
    const rows = fileChildren?.(path)
    const item: TreeItem = { key, label: name, icon: 'code', ...decorate?.(path) }
    if (rows && rows.length > 0) {
      if (expanded.has(key)) item.children = rows
      else item.hasChildren = true
    }
    items.push(item)
  }
  return items
}

export type FlatRow = { item: TreeItem; depth: number; /** Undefined for a row that does not open. */ open?: boolean }

/** The rows a tree shows, top to bottom, for a list drawn without `Tree`. */
export function flatten(items: readonly TreeItem[], depth = 0): FlatRow[] {
  return items.flatMap((item) => {
    if (item.children) return [{ item, depth, open: true }, ...flatten(item.children, depth + 1)]
    return [item.hasChildren ? { item, depth, open: false } : { item, depth }]
  })
}

/** Folder keys from the root down to a file's parent, for revealing it. */
export function ancestorKeys(filePath: string): string[] {
  const parts = filePath.split('/').slice(0, -1)
  return parts.map((_, i) => dirKey(parts.slice(0, i + 1).join('/')))
}

/** Number of folders in the index, the root excluded. */
export function countDirs(node: DirNode): number {
  let total = 0
  for (const dir of node.dirs.values()) total += 1 + countDirs(dir)
  return total
}
