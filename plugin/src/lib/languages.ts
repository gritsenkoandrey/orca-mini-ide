// Languages the reader shows: Shiki grammar, label and file icon badge, and which extensions open
// in the reader by default (code you mostly read) or only through Orca's Reader/Source switch.

export type Language = {
  /** Shiki language id; 'text' means no coloring. */
  id: string
  name: string
  /** Short label on the file icon. */
  badge: string
  color: string
  /** Code fence language in chat messages. */
  fence: string
  /** C-like comments and strings: brackets inside them are ignored. */
  cLike: boolean
  /** Folding by braces, else by indentation. */
  braces: boolean
}

const L = (id: string, name: string, badge: string, color: string, cLike: boolean, braces: boolean, fence = id): Language => ({ id, name, badge, color, fence, cLike, braces })

export const LANGUAGES = {
  csharp: L('csharp', 'C#', 'C#', '#6aab73', true, true),
  shaderlab: L('shaderlab', 'ShaderLab', 'SH', '#c77dbb', true, true),
  hlsl: L('hlsl', 'HLSL', 'HL', '#c77dbb', true, true),
  glsl: L('glsl', 'GLSL', 'GL', '#c77dbb', true, true),
  json: L('json', 'JSON', '{}', '#d6b23a', true, true),
  jsonc: L('jsonc', 'JSON with comments', '{}', '#d6b23a', true, true),
  xml: L('xml', 'XML', '<>', '#e5865e', false, false),
  yaml: L('yaml', 'YAML', 'YML', '#cb6f6f', false, false),
  css: L('css', 'CSS', '#', '#5f9fd8', true, true),
  markdown: L('markdown', 'Markdown', 'MD', '#8b9ab0', false, false),
  javascript: L('javascript', 'JavaScript', 'JS', '#d6b23a', true, true),
  typescript: L('typescript', 'TypeScript', 'TS', '#3f87c7', true, true),
  python: L('python', 'Python', 'PY', '#4b8bbe', false, false),
  shellscript: L('shellscript', 'Shell', '$', '#8bb46a', false, false, 'sh'),
  powershell: L('powershell', 'PowerShell', 'PS', '#4a8fd8', false, true),
  bat: L('bat', 'Batch', 'BAT', '#8bb46a', false, false),
  ini: L('ini', 'INI', 'INI', '#8b8e96', false, false),
  rust: L('rust', 'Rust', 'RS', '#dea584', true, true),
  go: L('go', 'Go', 'GO', '#00add8', true, true),
  c: L('c', 'C', 'C', '#5f8fc7', true, true),
  cpp: L('cpp', 'C++', 'C++', '#5f8fc7', true, true),
  java: L('java', 'Java', 'JV', '#e76f00', true, true),
  kotlin: L('kotlin', 'Kotlin', 'KT', '#a97bff', true, true),
  swift: L('swift', 'Swift', 'SW', '#f05138', true, true),
  dart: L('dart', 'Dart', 'DT', '#00b4ab', true, true),
  zig: L('zig', 'Zig', 'ZG', '#f7a41d', true, true),
  tsx: L('tsx', 'TSX', 'TSX', '#3f87c7', true, true),
  jsx: L('jsx', 'JSX', 'JSX', '#d6b23a', true, true),
  html: L('html', 'HTML', '<>', '#e5865e', false, false),
  lua: L('lua', 'Lua', 'LUA', '#6c7fd8', false, false),
  gdscript: L('gdscript', 'GDScript', 'GD', '#6f9fd0', false, false),
  sql: L('sql', 'SQL', 'SQL', '#d8a25f', false, false),
  toml: L('toml', 'TOML', 'TML', '#9c4221', false, false),
  proto: L('proto', 'Protocol Buffers', 'PB', '#8b9ab0', true, true),
  graphql: L('graphql', 'GraphQL', 'GQL', '#e535ab', false, true),
  text: L('text', 'Plain text', 'TXT', '#8b8e96', false, false, '')
} satisfies Record<string, Language>

export type LanguageId = keyof typeof LANGUAGES

const BY_EXTENSION: Record<string, LanguageId> = {
  '.cs': 'csharp',
  '.shader': 'shaderlab',
  '.hlsl': 'hlsl', '.hlslinc': 'hlsl', '.cginc': 'hlsl', '.compute': 'hlsl', '.cg': 'hlsl', '.fx': 'hlsl', '.raytrace': 'hlsl',
  '.glsl': 'glsl', '.glslinc': 'glsl', '.vert': 'glsl', '.frag': 'glsl',
  '.json': 'json', '.asmdef': 'json', '.asmref': 'json', '.inputactions': 'json', '.jsonc': 'jsonc',
  '.xml': 'xml', '.uxml': 'xml', '.csproj': 'xml', '.props': 'xml', '.targets': 'xml', '.config': 'xml', '.plist': 'xml',
  '.yaml': 'yaml', '.yml': 'yaml', '.asset': 'yaml', '.prefab': 'yaml', '.unity': 'yaml', '.mat': 'yaml', '.meta': 'yaml',
  '.controller': 'yaml', '.anim': 'yaml', '.overrideController': 'yaml', '.mask': 'yaml', '.physicMaterial': 'yaml', '.lighting': 'yaml',
  '.uss': 'css', '.tss': 'css', '.css': 'css',
  '.md': 'markdown',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jslib': 'javascript', '.jspre': 'javascript',
  '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.py': 'python',
  '.sh': 'shellscript',
  '.ps1': 'powershell', '.psm1': 'powershell',
  '.bat': 'bat', '.cmd': 'bat',
  '.ini': 'ini', '.cfg': 'ini', '.editorconfig': 'ini',
  '.rs': 'rust',
  '.go': 'go',
  '.c': 'c', '.h': 'c',
  '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp', '.inl': 'cpp',
  '.java': 'java',
  '.kt': 'kotlin', '.kts': 'kotlin',
  '.swift': 'swift',
  '.dart': 'dart',
  '.zig': 'zig',
  '.tsx': 'tsx',
  '.jsx': 'jsx',
  '.html': 'html', '.htm': 'html',
  '.lua': 'lua',
  '.gd': 'gdscript',
  '.sql': 'sql',
  '.toml': 'toml',
  '.proto': 'proto',
  '.graphql': 'graphql', '.gql': 'graphql',
  '.txt': 'text', '.log': 'text', '.csv': 'text'
}

/** Open in the reader on click (the manifest's "default" editor). */
export const READER_DEFAULT_EXTENSIONS = ['.cs', '.shader', '.hlsl', '.hlslinc', '.cginc', '.compute', '.glsl', '.glslinc']
/** Every extension the reader knows; the rest open in it through the Reader/Source switch. */
export const READER_EXTENSIONS = Object.keys(BY_EXTENSION)

export function languageOfPath(path: string): Language {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot < 0) return LANGUAGES.text
  const ext = name.slice(dot)
  const id = BY_EXTENSION[ext] ?? BY_EXTENSION[ext.toLowerCase()] ?? Object.entries(BY_EXTENSION).find(([e]) => e.toLowerCase() === ext.toLowerCase())?.[1]
  return LANGUAGES[id ?? 'text']
}

/** A guess from the text, for files the worker could not place in a project. */
export function sniffLanguage(text: string): Language {
  const head = text.replace(/^\uFEFF/, '').slice(0, 4000)
  const first = head.trimStart()
  if (/^Shader\s+"/.test(first)) return LANGUAGES.shaderlab
  if (/^%YAML|^---\s*(!u!|$)|^fileFormatVersion:/m.test(first.slice(0, 200))) return LANGUAGES.yaml
  if (/^<(\?xml|[A-Za-z!])/.test(first)) return LANGUAGES.xml
  if (/^[{[]/.test(first)) return LANGUAGES.json
  if (/\busing\s+[\w.]+\s*;|\bnamespace\s+[\w.]+|\b(public|internal|private|sealed|static|partial)\s+(class|struct|interface|enum|record)\s+\w/.test(head)) return LANGUAGES.csharp
  if (/#pragma\s+(vertex|fragment|kernel)\b|\b(float|half)[234](x[234])?\b/.test(head)) return LANGUAGES.hlsl
  if (/^#{1,6}\s+\S/.test(first)) return LANGUAGES.markdown
  return LANGUAGES.text
}
