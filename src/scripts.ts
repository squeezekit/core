import path from 'node:path'
import MagicString from 'magic-string'

/** `new URL('./robot.glb', import.meta.url)`, without comments between the parts. */
const ASSET_URL = /\bnew\s+URL\s*\(\s*(['"`])([^'"`\n]+)\1\s*,\s*import\.meta\.url\s*(?:,\s*)?\)/g

export interface Replacement {
  code: string
  map: ReturnType<MagicString['generateMap']>
}

/** Finds a file for the URL in `new URL(…, import.meta.url)`. Without one, the URL stays as it is. */
export type FileForUrl = (url: string, line: number) => Promise<string | undefined>

/** A relative path that works in an import, with forward slashes on Windows too. */
export function importPath(from: string, file: string): string {
  const relative = path.relative(from, file).replaceAll(path.sep, '/')
  return relative.startsWith('.') ? relative : `./${relative}`
}

/**
 * Lets `new URL(…, import.meta.url)` point to other files, so that Vite emits those. Only texts
 * change, so this works for every language. `import` and `import.meta.glob` do not need it,
 * because Vite asks `resolveId` for their files. It also turns a URL with `${…}` into a glob.
 */
export async function replaceAssetUrls(
  code: string,
  id: string,
  fileFor: FileForUrl,
): Promise<Replacement | undefined> {
  const from = path.dirname(id.split('?')[0]!)
  const found = [...code.matchAll(ASSET_URL)].filter(
    ([, quote, url]) => quote !== '`' || !url!.includes('${'),
  )
  const files = await Promise.all(
    found.map(({ index, 2: url }) => fileFor(url!, code.slice(0, index).split('\n').length)),
  )
  const edited = new MagicString(code)
  for (const [i, file] of files.entries()) {
    if (!file) continue
    const { index, 0: text, 1: quote, 2: url } = found[i]!
    const target = importPath(from, file)
    // Vite reads the text as it is, so a path that needs escaping would not be found.
    if (target.includes(quote!) || target.includes('\\')) continue
    const start = index + text.indexOf(quote! + url!) + 1
    edited.update(start, start + url!.length, `${target}?no-inline`)
  }
  if (!edited.hasChanged()) return undefined
  return { code: edited.toString(), map: edited.generateMap({ hires: 'boundary', source: id }) }
}
