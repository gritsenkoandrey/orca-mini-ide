// The person's settings, as plain lists the tree and search use.

export type MiniIdeConfig = {
  /** Lower-case extensions with a leading dot, such as `.cs`. */
  extensions: string[]
  /** Directory names skipped at any depth, compared case-insensitively. */
  excludedDirs: string[]
}

export const DEFAULT_EXTENSIONS = '.cs'
export const DEFAULT_EXCLUDED_DIRS = '.git, Library, Temp, Logs, obj, bin, Build, Builds, node_modules'

function splitList(value: unknown, fallback: string): string[] {
  const text = typeof value === 'string' && value.trim() !== '' ? value : fallback
  return [...new Set(text.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean))]
}

export function parseExtensions(value: unknown): string[] {
  const list = splitList(value, DEFAULT_EXTENSIONS).map((e) => {
    const ext = e.toLowerCase().replace(/^\*/, '')
    return ext.startsWith('.') ? ext : `.${ext}`
  })
  return [...new Set(list.filter((e) => e.length > 1))]
}

export function parseExcludedDirs(value: unknown): string[] {
  return splitList(value, DEFAULT_EXCLUDED_DIRS).map((d) => d.replace(/[\\/]+$/, ''))
}

export function parseConfig(settings: Record<string, unknown>): MiniIdeConfig {
  return {
    extensions: parseExtensions(settings.scriptExtensions),
    excludedDirs: parseExcludedDirs(settings.excludedDirs)
  }
}

/** Whether a file name has one of the configured extensions. `.meta` files never count. */
export function isScript(name: string, config: MiniIdeConfig): boolean {
  const lower = name.toLowerCase()
  if (lower.endsWith('.meta')) return false
  return config.extensions.some((ext) => lower.endsWith(ext))
}

/** Whether a directory name is excluded. */
export function isExcludedDir(name: string, config: MiniIdeConfig): boolean {
  const lower = name.toLowerCase()
  return config.excludedDirs.some((d) => d.toLowerCase() === lower)
}
