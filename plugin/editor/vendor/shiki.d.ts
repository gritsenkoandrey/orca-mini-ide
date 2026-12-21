// The parts of editor/vendor/shiki.js (built by tools/build-vendor.mjs) the reader uses.
export type ThemeInput = {
  name: string
  type?: 'light' | 'dark'
  colors?: Record<string, string>
  tokenColors?: unknown[]
  [key: string]: unknown
}
export type ThemedToken = { content: string; color?: string; fontStyle?: number }
export type TokensResult = { tokens: ThemedToken[][]; fg?: string; bg?: string }
export interface HighlighterCore {
  codeToTokens(code: string, options: { lang: string; theme: string }): TokensResult
  getTheme(name: string): { bg: string; fg: string; type: string; colors?: Record<string, string> }
  loadLanguage(...langs: unknown[]): Promise<void>
  getLoadedLanguages(): string[]
}
export function createHighlighterCore(options: { themes: ThemeInput[]; langs: unknown[]; engine: unknown }): Promise<HighlighterCore>
export function createJavaScriptRegexEngine(options?: { forgiving?: boolean }): unknown
export const langCsharp: unknown
export const langShaderlab: unknown
export const langHlsl: unknown
export const langGlsl: unknown
export const langJson: unknown
export const langJsonc: unknown
export const langXml: unknown
export const langYaml: unknown
export const langCss: unknown
export const langMarkdown: unknown
export const langJavascript: unknown
export const langTypescript: unknown
export const langPython: unknown
export const langShellscript: unknown
export const langPowershell: unknown
export const langBat: unknown
export const langIni: unknown
export const langRust: unknown
export const langGo: unknown
export const langC: unknown
export const langCpp: unknown
export const langJava: unknown
export const langKotlin: unknown
export const langSwift: unknown
export const langDart: unknown
export const langZig: unknown
export const langTsx: unknown
export const langJsx: unknown
export const langHtml: unknown
export const langLua: unknown
export const langGdscript: unknown
export const langSql: unknown
export const langToml: unknown
export const langProto: unknown
export const langGraphql: unknown
export const themeDarkPlus: ThemeInput
export const themeLightPlus: ThemeInput
export const themeOneDarkPro: ThemeInput
export const themeGithubDark: ThemeInput
export const themeGithubLight: ThemeInput
export const themeMonokai: ThemeInput
