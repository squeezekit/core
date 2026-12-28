import path from 'node:path'
import MagicString from 'magic-string'
import type { ResolvedConfig } from 'vite'
import { walk } from './tree.ts'

/**
 * Plugins change CSS in two steps, because `@import`, Sass and Less files only exist
 * as a whole after Vite has compiled them:
 *
 * 1. After Vite compiled a stylesheet, the plugin adds `#sqk-<id>` to the URLs it is
 *    interested in. A fragment is harmless if it is ever left behind, and it makes the
 *    hashed name of the CSS file depend on the id.
 * 2. When the bundle is written, the plugin replaces what it marked. Minifiers have
 *    already run then, and cannot remove lines that older browsers need.
 */
export const MARKER = '#sqk-'

export const isMarkedFor = (url: string, id: string): boolean =>
  url.split(MARKER)[1]?.split('_').includes(id) ?? false

/** Adds the marker of a plugin instance. Several instances share one fragment: `#sqk-a_b`. */
export const mark = (url: string, id: string): string => `${url}${url.includes(MARKER) ? '_' : MARKER}${id}`

/** Removes the marker of a plugin instance, and keeps those of others. */
export function unmark(url: string, id: string): string {
  const [clean, ids = ''] = url.split(MARKER)
  const others = ids.split('_').filter((other) => other && other !== id)
  return others.length > 0 ? `${clean}${MARKER}${others.join('_')}` : clean!
}

/** The URL without any markers. */
export const withoutMarkers = (url: string): string => url.split(MARKER)[0]!

/** Removes the backslashes of CSS: `a\\(1\\)` is `a(1)`, and `\\e9` is `é`. */
export const unescapeCss = (text: string): string =>
  text.replace(
    /\\(?:([\da-f]{1,6})(?:\r\n|\s)?|\r\n|([\s\S]))/gi,
    (_, hex: string | undefined, character = '') => {
      if (!hex) return /[\n\r\f]/.test(character) ? '' : character
      const code = Number.parseInt(hex, 16)
      return code === 0 || code > 0x10_ff_ff ? '\uFFFD' : String.fromCodePoint(code)
    },
  )

// Minifiers remove the quotes when that is shorter, and write `url(a\(1\).png)`.
const URL_FUNCTION =
  /url\(\s*(?:"([^"\\]*(?:\\[\s\S][^"\\]*)*)"|'([^'\\]*(?:\\[\s\S][^'\\]*)*)'|([^"')\s\\]*(?:\\(?:[\da-f]{1,6}\s?|[\s\S])[^"')\s\\]*)*))\s*\)/gi

/** The URL that somebody wrote in one of the three ways. It can be written between double quotes. */
function writtenUrl(groups: (string | undefined)[]): string {
  const text = groups[0] ?? groups[1] ?? groups[2] ?? ''
  const url = text.includes('\\') ? unescapeCss(text).replaceAll('\\', '%5C') : text
  return url.replaceAll('"', '%22')
}

/** The URLs in the value of a declaration, without the escapes of CSS. */
export const urlsIn = (value: string): string[] =>
  Array.from(value.matchAll(URL_FUNCTION), ([, ...groups]) => writtenUrl(groups))

/** Replaces `url()` functions. They stay as they are when `replace` returns nothing. */
export const replaceUrls = (value: string, replace: (url: string) => string | undefined): string =>
  value.replace(
    URL_FUNCTION,
    (text, ...groups: (string | undefined)[]) => replace(writtenUrl(groups.slice(0, 3))) ?? text,
  )

export interface Declaration {
  start: number
  end: number
  property: string
  value: string
}

/** Finds the declarations in a stylesheet, including nested ones. */
export function* declarations(css: string): Generator<Declaration> {
  let start = 0
  let depth = 0
  for (let i = 0; i <= css.length; i++) {
    const char = css[i]
    if (char === '\\') i++
    else if (char === '"' || char === "'") {
      for (i++; i < css.length && css[i] !== char; i++) if (css[i] === '\\') i++
    } else if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      const blank = css.slice(start, i).trim() === ''
      i = end === -1 ? css.length : end + 1
      if (blank) start = i + 1
    } else if (char === '(') {
      // An unquoted url() may contain any character except a closing parenthesis.
      if (/url$/i.test(css.slice(Math.max(0, i - 3), i)) && !/^\s*["']/.test(css.slice(i + 1, i + 20))) {
        for (i++; i < css.length && css[i] !== ')'; i++) if (css[i] === '\\') i++
      } else depth++
    } else if (char === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && char === '{') start = i + 1
    else if (depth === 0 && (char === ';' || char === '}' || char === undefined)) {
      const text = css.slice(start, i)
      const colon = text.indexOf(':')
      if (colon !== -1) {
        const lead = text.length - text.trimStart().length
        yield {
          start: start + lead,
          end: i,
          property: text.slice(0, colon).trim(),
          value: text.slice(colon + 1).trim(),
        }
      }
      start = i + 1
    }
  }
}

/** Replaces declarations. They stay as they are when `replace` returns nothing. */
export function replaceDeclarations(
  css: string,
  replace: (declaration: Declaration) => string | undefined,
): string {
  let result = ''
  let last = 0
  for (const declaration of declarations(css)) {
    const text = replace(declaration)
    if (text === undefined) continue
    result += css.slice(last, declaration.start) + text
    last = declaration.end
  }
  return result + css.slice(last)
}

/** Vite adds a second part to the reference when the URL has a query or a fragment. */
const ASSET = /^__VITE_ASSET__([\w$]{22})(_[\da-f]{24})?__$/

/**
 * Whether a URL in CSS that Vite compiled leads to a file of the project that matches.
 * URLs with a query or a fragment only count with `suffix`, because they can mean something
 * else than the whole file, such as a part of an SVG file.
 */
export function isLocalUrl(
  url: string,
  pattern: RegExp,
  assetName: (reference: string) => string,
  suffix = false,
): boolean {
  const clean = withoutMarkers(url)
  const asset = ASSET.exec(clean)
  if (asset) return (suffix || !asset[2]) && pattern.test(assetName(asset[1]!))
  // The name of a public file is only known when the bundle is written.
  if (/^__VITE_PUBLIC_ASSET__\w+__$/.test(clean)) return true
  const [file = '', ...rest] = clean.split(/[?#]/)
  return /^\/[^/]/.test(file) && (suffix || rest.length === 0) && pattern.test(file)
}

/**
 * Finds the output file that a URL in a CSS file points to, and its source.
 * `sourceOf` looks for the source by a name in the output directory.
 */
export function findOutput(
  url: string,
  cssFile: string,
  sourceOf: (outputName: string) => string | undefined,
): { name: string; file: string } | undefined {
  const clean = decodeURIComponent(url.replace(/[?#].*$/, ''))
  const absolute = /^(?:(?:[a-z][a-z\d+.-]*:)?\/\/[^/]*)?\//i.exec(clean)
  let name = absolute ? clean.slice(absolute[0].length) : path.posix.join(path.posix.dirname(cssFile), clean)
  // `base` and `renderBuiltUrl` can put any folders in front of the name.
  for (;;) {
    const file = sourceOf(name)
    if (file) return { name, file }
    const slash = name.indexOf('/')
    if (!absolute || slash === -1) return undefined
    name = name.slice(slash + 1)
  }
}

/** The URL of a new file in a stylesheet, written the way Vite does it. */
export function builtUrl(
  { base, experimental }: Pick<ResolvedConfig, 'base' | 'experimental'>,
  fileName: string,
  cssFile: string,
): string {
  const host = { type: 'asset', hostId: cssFile, hostType: 'css', ssr: false } as const
  const rendered = experimental.renderBuiltUrl?.(fileName, host)
  if (rendered && typeof rendered === 'string') {
    const [clean = ''] = rendered.split(/[?#]/)
    return encodeURI(clean) + rendered.slice(clean.length)
  }
  const relative = typeof rendered === 'object' ? rendered.relative : undefined
  if (!(relative ?? (base === '' || base === './'))) return base + encodeURI(fileName)
  const url = path.posix.relative(path.posix.dirname(cssFile), fileName)
  return encodeURI(url.startsWith('.') ? url : `./${url}`)
}

/**
 * Step 2 for stylesheets inside scripts. Vite writes them for output formats such as `iife`.
 * `program` is the syntax tree of the script. Pass the parser's result of your own Vite.
 */
export async function replaceStylesheets(
  code: string,
  program: unknown,
  id: string,
  transform: (css: string) => Promise<string>,
): Promise<string> {
  const sheets: { start: number; end: number; css: string }[] = []
  walk(program, (node) => {
    const css =
      node.type === 'Literal'
        ? node.value
        : node.type === 'TemplateLiteral' && node.expressions.length === 0
          ? node.quasis[0].value.cooked
          : undefined
    if (typeof css === 'string' && css.includes(MARKER))
      sheets.push({ start: node.start, end: node.end, css })
  })
  const result = new MagicString(code)
  for (const { start, end, css } of sheets) {
    // Half a stylesheet has no complete declaration, so this only changes what it understands.
    result.overwrite(start, end, JSON.stringify(await transform(css)))
  }
  // When a URL is put together at runtime, the file stays as it is.
  return result.toString().replace(/#sqk-[\da-f_]+/g, (marker) => unmark(marker, id))
}
