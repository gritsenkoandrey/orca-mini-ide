// The person's settings, as plain lists the tree and search use.

export type MiniIdeConfig = {
  /** Lower-case extensions with a leading dot, such as `.cs`. */
  extensions: string[]
  /** Directory names skipped at any depth, compared case-insensitively. */
  excludedDirs: string[]
}

export const DEFAULT_EXTENSIONS = '.cs'

/** Presets: a checkbox per group of file types in the settings, so nobody types extensions. */
export type FileTypeGroup = { key: string; title: string; extensions: string[]; default: boolean }

export const FILE_TYPE_GROUPS: FileTypeGroup[] = [
  { key: 'filesCSharp', title: 'C# scripts', default: true, extensions: ['.cs'] },
  {
    key: 'filesShaders',
    title: 'Shaders',
    default: false,
    extensions: ['.shader', '.hlsl', '.hlslinc', '.cginc', '.compute', '.glsl', '.glslinc', '.cg', '.fx', '.raytrace', '.vert', '.frag']
  },
  { key: 'filesUi', title: 'UI Toolkit (UXML, USS)', default: false, extensions: ['.uxml', '.uss', '.tss'] },
  {
    key: 'filesData',
    title: 'Data and settings (JSON, asmdef, XML, YAML)',
    default: false,
    extensions: ['.json', '.jsonc', '.asmdef', '.asmref', '.inputactions', '.xml', '.csproj', '.props', '.targets', '.config', '.plist', '.yaml', '.yml']
  },
  {
    key: 'filesUnityAssets',
    title: 'Unity assets (scenes, prefabs, materials, animations)',
    default: false,
    extensions: ['.unity', '.prefab', '.asset', '.mat', '.controller', '.anim', '.overridecontroller', '.mask', '.physicmaterial', '.lighting']
  },
  {
    key: 'filesOtherCode',
    title: 'Web and scripting (JS/TS, HTML, CSS, Python, PowerShell, shell)',
    default: false,
    extensions: ['.js', '.mjs', '.cjs', '.jsx', '.jslib', '.jspre', '.ts', '.mts', '.cts', '.tsx', '.html', '.htm', '.css', '.py', '.sh', '.ps1', '.psm1', '.bat', '.cmd']
  },
  {
    key: 'filesMoreLanguages',
    title: 'More languages (Rust, Go, C/C++, Java, Kotlin, Swift, Lua, GDScript, SQL, TOML…)',
    default: false,
    extensions: ['.rs', '.go', '.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.inl', '.java', '.kt', '.kts', '.swift', '.dart', '.zig', '.lua', '.gd', '.sql', '.toml', '.proto', '.graphql', '.gql']
  },
  { key: 'filesText', title: 'Text and docs (Markdown, txt, ini, csv)', default: false, extensions: ['.md', '.txt', '.ini', '.cfg', '.editorconfig', '.csv', '.log'] }
]

/** Extensions from the checked groups. */
export function groupExtensions(settings: Record<string, unknown>): string[] {
  return FILE_TYPE_GROUPS.filter((g) => (typeof settings[g.key] === 'boolean' ? settings[g.key] : g.default)).flatMap((g) => g.extensions)
}

export const DEFAULT_EXCLUDED_DIRS = '.git, Library, Temp, Logs, obj, bin, Build, Builds, node_modules'

function splitList(value: unknown, fallback: string): string[] {
  const text = typeof value === 'string' && value.trim() !== '' ? value : fallback
  return [...new Set(text.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean))]
}

export function parseExtensions(value: unknown, fallback = DEFAULT_EXTENSIONS): string[] {
  const list = splitList(value, fallback).map((e) => {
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
    extensions: extensionsOf(settings),
    excludedDirs: parseExcludedDirs(settings.excludedDirs)
  }
}

/** Checked groups plus the extra extensions typed by hand; C# when nothing is chosen at all. */
function extensionsOf(settings: Record<string, unknown>): string[] {
  const extra = typeof settings.scriptExtensions === 'string' ? settings.scriptExtensions : ''
  const list = parseExtensions([...groupExtensions(settings), extra].join(','), '')
  return list.length > 0 ? list : parseExtensions(DEFAULT_EXTENSIONS)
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
