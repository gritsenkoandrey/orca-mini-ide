// Small things drawn over the code: bracket pairs colored by depth and color swatches before color
// values. The parsing is pure (tested in decor.test.ts); decorview.ts puts it on the page.
import type { Hit } from './find'

/** How many colors the bracket pairs cycle through. */
export const RAINBOW = 3

const OPEN = '([{'
const CLOSE = ')]}'

/**
 * Brackets in code (strings and comments already blanked) by nesting depth, one list per color.
 * A closing bracket takes its opening bracket's color; a stray one gets none.
 */
export function bracketLevels(code: readonly string[]): Hit[][] {
  const out: Hit[][] = Array.from({ length: RAINBOW }, () => [])
  const stack: string[] = []
  code.forEach((text, i) => {
    for (let col = 0; col < text.length; col++) {
      const c = text[col]
      const open = OPEN.indexOf(c)
      if (open >= 0) {
        out[stack.length % RAINBOW].push({ line: i + 1, col, length: 1 })
        stack.push(CLOSE[open])
        continue
      }
      if (CLOSE.includes(c)) {
        const at = stack.lastIndexOf(c)
        if (at < 0) continue
        stack.length = at
        out[at % RAINBOW].push({ line: i + 1, col, length: 1 })
      }
    }
  })
  return out
}

export type ColorMatch = { col: number; length: number; rgba: [number, number, number, number] }

const NAMED: Record<string, [number, number, number, number]> = {
  red: [255, 0, 0, 1],
  green: [0, 255, 0, 1],
  blue: [0, 0, 255, 1],
  white: [255, 255, 255, 1],
  black: [0, 0, 0, 1],
  yellow: [255, 235, 4, 1],
  cyan: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  clear: [0, 0, 0, 0]
}

const NUM = String.raw`(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)[fFdDmM]?`
const SEP = String.raw`\s*,\s*`
const PATTERNS: { re: RegExp; make(m: RegExpExecArray): [number, number, number, number] | null }[] = [
  {
    // new Color(1f, 0.5f, 0) and new Color(r, g, b, a), floats 0..1
    re: new RegExp(String.raw`\bnew\s+(?:UnityEngine\.)?Color\s*\(\s*${NUM}${SEP}${NUM}${SEP}${NUM}(?:${SEP}${NUM})?\s*\)`, 'g'),
    make: (m) => unit(m[1], m[2], m[3], m[4])
  },
  {
    // new Color32(255, 128, 0, 255)
    re: new RegExp(String.raw`\bnew\s+(?:UnityEngine\.)?Color32\s*\(\s*(\d+)${SEP}(\d+)${SEP}(\d+)${SEP}(\d+)\s*\)`, 'g'),
    make: (m) => bytes(m[1], m[2], m[3], String(Number(m[4]) / 255))
  },
  {
    re: /\bColor\.(red|green|blue|white|black|yellow|cyan|magenta|gray|grey|clear)\b/g,
    make: (m) => NAMED[m[1]]
  },
  {
    // Unity YAML: {r: 1, g: 0.5, b: 0, a: 1}
    re: new RegExp(String.raw`\{r:\s*${NUM}${SEP}g:\s*${NUM}${SEP}b:\s*${NUM}${SEP}a:\s*${NUM}\s*\}`, 'g'),
    make: (m) => unit(m[1], m[2], m[3], m[4])
  },
  {
    // CSS and USS: rgb(255, 0, 0), rgba(255, 0, 0, 0.5)
    re: new RegExp(String.raw`\brgba?\(\s*(\d+)${SEP}(\d+)${SEP}(\d+)(?:${SEP}${NUM})?\s*\)`, 'g'),
    make: (m) => bytes(m[1], m[2], m[3], m[4])
  },
  {
    re: /(?<![\w&#])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w])/g,
    make: (m) => hex(m[1])
  }
]

function clamp(n: number, max: number): number {
  return Math.max(0, Math.min(max, n))
}

function unit(r: string, g: string, b: string, a?: string): [number, number, number, number] | null {
  const v = [r, g, b].map(Number)
  if (v.some((x) => !Number.isFinite(x))) return null
  const alpha = a === undefined ? 1 : Number(a)
  return [...v.map((x) => Math.round(clamp(x, 1) * 255)), clamp(Number.isFinite(alpha) ? alpha : 1, 1)] as [number, number, number, number]
}

function bytes(r: string, g: string, b: string, a?: string): [number, number, number, number] | null {
  const v = [r, g, b].map(Number)
  if (v.some((x) => !Number.isFinite(x))) return null
  const alpha = a === undefined ? 1 : Number(a)
  return [...v.map((x) => clamp(Math.round(x), 255)), clamp(Number.isFinite(alpha) ? alpha : 1, 1)] as [number, number, number, number]
}

function hex(h: string): [number, number, number, number] {
  const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16)
  return [n(0), n(2), n(4), full.length === 8 ? Math.round((n(6) / 255) * 100) / 100 : 1]
}

/**
 * Color values in a line. `code` is the same line with strings and comments blanked (or the line
 * itself): C# hex colors count only inside strings, everything else only outside comments.
 */
export function colorsIn(line: string, code: string, csharp: boolean): ColorMatch[] {
  const out: ColorMatch[] = []
  for (const p of PATTERNS) {
    p.re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = p.re.exec(line))) {
      const col = m.index
      const inCode = code[col] !== undefined && code[col] !== ' '
      const isHex = m[0].startsWith('#')
      // In C#, "#FF8800" lives in a string; Color(...) must be code, not a comment or a string.
      if (csharp ? (isHex ? inCode : !inCode) : !inCode && code !== line) continue
      if (out.some((o) => col < o.col + o.length && o.col < col + m![0].length)) continue
      const rgba = p.make(m)
      if (rgba) out.push({ col, length: m[0].length, rgba })
    }
  }
  return out.sort((a, b) => a.col - b.col)
}

export function cssOf(rgba: readonly number[]): string {
  return `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${rgba[3]})`
}

export function hexOf(rgba: readonly number[]): string {
  const h = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  return `#${h(rgba[0])}${h(rgba[1])}${h(rgba[2])}${rgba[3] < 1 ? h(Math.round(rgba[3] * 255)) : ''}`
}
