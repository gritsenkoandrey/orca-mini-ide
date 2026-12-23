// Keeps C# keywords in their color while code is half-written. VS Code's grammar loses its place
// after an unfinished construct (`for (`, `int x =`): the keywords after it get the color of a
// method or a variable until the construct is closed. A reserved word is always a keyword, so the
// words are checked against the theme's own keyword colors and put right. Also helps the grammar
// with a method whose `(` is on the next line, which it does not take for a method.

import { parenBelow } from '../src/lib/csharp'

export type StyledToken = { content: string; color?: string; fontStyle?: number }
export type KeywordStyle = { color?: string; fontStyle?: number }
export type KeywordStyles = ReadonlyMap<string, KeywordStyle>

const RESERVED = `abstract as base bool break byte case catch char class const continue decimal default delegate do double else enum event
explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator
out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true
try typeof uint ulong unsafe ushort using virtual void volatile while`
  .split(/\s+/)
  .filter(Boolean)

/** Complete code with keywords in their usual places: a theme's keyword colors are read from it. */
export const KEYWORD_SAMPLE = `using System;
namespace N
{
    public abstract class A : B
    {
        public delegate void D(ref int a, out bool b, in byte c, params object[] d);
        public event D E;
        enum F { G }
        struct H { }
        interface I { }
        private protected internal static readonly const volatile extern unsafe sealed string s;
        public override void J() { }
        public virtual void K() { }
        public static implicit operator int(A a) { return 1; }
        public static explicit operator long(A a) { return 1; }
        decimal d; double e; float f; char g; sbyte h; short i; ushort j; uint k; ulong l;
        void M()
        {
            for (int i = 0; i < 3; i++) { continue; }
            foreach (var x in y) { break; }
            while (true) { }
            do { } while (false);
            if (a is B) { } else { }
            switch (a) { case 1: goto default; default: break; }
            try { throw new B(); } catch (B b) { } finally { }
            lock (a) { }
            fixed (int* p = q) { }
            var z = a as B;
            z = null;
            z = this.a;
            z = base.a;
            z = typeof(int);
            z = sizeof(int);
            z = stackalloc int[3];
            return;
        }
    }
}`

const WORD = /(?<![\w@#.])[a-z]+(?!\w)/g

/** The style each reserved word (and `var`) has in the sample, from its tokens. */
export function keywordStyles(sample: readonly (readonly StyledToken[])[]): KeywordStyles {
  const styles = new Map<string, KeywordStyle>()
  const wanted = new Set([...RESERVED, 'var'])
  for (const line of sample) {
    let from = 0
    const text = line.map((t) => t.content).join('')
    const starts = line.map((t) => (from += t.content.length) - t.content.length)
    for (const m of text.matchAll(WORD)) {
      if (!wanted.has(m[0]) || styles.has(m[0])) continue
      let i = starts.length - 1
      while (i > 0 && starts[i] > m.index) i--
      styles.set(m[0], { color: line[i].color, fontStyle: line[i].fontStyle })
    }
  }
  return styles
}

const same = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase()

/**
 * The text for the grammar, which reads line by line: a `(` alone below a method's name goes up to
 * the name (a space stays in its place, so columns hold). `moved` are the 0-based lines it left.
 */
export function pullParens(lines: readonly string[], code: readonly string[]): { lines: string[]; moved: number[] } {
  const out = [...lines]
  const moved: number[] = []
  for (let i = 0; i < lines.length - 1; i++) {
    // A comment after the name would swallow the bracket.
    if (!parenBelow(code, i) || code[i].trimEnd() !== lines[i].trimEnd()) continue
    out[i] += '('
    out[i + 1] = out[i + 1].replace('(', ' ')
    moved.push(i + 1)
  }
  return { lines: out, moved }
}

/** The tokens of pullParens' text, with each `(` back on its own line. */
export function putParensBack<T extends StyledToken>(tokens: readonly T[][], moved: readonly number[], lines: readonly string[]): T[][] {
  const out = [...tokens]
  for (const n of moved) {
    const above = [...out[n - 1]]
    const last = above.pop()!
    if (last.content.length > 1) above.push({ ...last, content: last.content.slice(0, -1) })
    out[n - 1] = above
    const col = lines[n].indexOf('(')
    const line: T[] = []
    let at = 0
    for (const t of out[n] ?? []) {
      const here = col - at
      at += t.content.length
      if (here < 0 || here >= t.content.length) {
        line.push(t)
        continue
      }
      if (here > 0) line.push({ ...t, content: t.content.slice(0, here) })
      line.push({ ...last, content: '(' })
      if (here + 1 < t.content.length) line.push({ ...t, content: t.content.slice(here + 1) })
    }
    out[n] = line
  }
  return out
}

/**
 * A line's tokens with every keyword in a keyword color. `code` is the same line with comments and
 * strings blanked (codeOnly): words there are left alone, and so are `@for` and `#if`.
 */
export function repairKeywords<T extends StyledToken>(tokens: readonly T[], code: string, styles: KeywordStyles): T[] {
  const words = /^\s*#/.test(code) ? [] : [...code.matchAll(WORD)].filter((m) => styles.has(m[0]) && (m[0] !== 'var' || /^\s+[A-Za-z_(]/.test(code.slice(m.index + 3))))
  if (!words.length) return [...tokens]
  const out: T[] = []
  let at = 0
  let w = 0
  for (const token of tokens) {
    const end = at + token.content.length
    let from = at
    while (w < words.length && words[w].index < end) {
      const word = words[w]
      const start = word.index
      const stop = start + word[0].length
      w++
      const style = styles.get(word[0])!
      // The grammar tells apart uses of one word (`in`, `default`): any keyword color is fine.
      const fine = same(token.color, style.color) || same(token.color, styles.get('for')?.color) || same(token.color, styles.get('public')?.color)
      if (fine || start < from || stop > end) continue
      if (start > from) out.push({ ...token, content: token.content.slice(from - at, start - at) })
      out.push({ ...token, content: word[0], color: style.color, fontStyle: style.fontStyle })
      from = stop
    }
    if (from < end || from === at) out.push(from === at ? token : { ...token, content: token.content.slice(from - at) })
    at = end
  }
  return out
}
