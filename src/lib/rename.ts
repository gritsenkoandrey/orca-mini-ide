// Renaming a C# name across the project, by text: whole words in code, not in comments or strings.
// No compiler: same-named members of different classes are renamed together (the preview shows it).
import { codeOnly } from './csharp'
import { findAll, type Hit } from '../../editor/find'

const IDENTIFIER = /^@?[A-Za-z_][A-Za-z0-9_]*$/
const KEYWORDS = new Set(
  'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while'.split(' ')
)

/** A name a C# identifier can be renamed to; a keyword needs `@`. */
export function validName(name: string): boolean {
  return IDENTIFIER.test(name) && !KEYWORDS.has(name)
}

/** Where `name` appears as a whole word in code (comments and strings left alone). */
export function renameHits(lines: readonly string[], name: string): Hit[] {
  return findAll(codeOnly(lines), name, { caseSensitive: true, wholeWord: true, limit: 100_000 })
}

/** The script named after the type (`Player` → `…/Player.cs`), which Unity needs renamed with it. */
export function fileOfType(paths: readonly string[], name: string): string | null {
  return paths.find((p) => p.endsWith(`/${name}.cs`) || p === `${name}.cs`) ?? null
}
