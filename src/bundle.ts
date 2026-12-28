import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedConfig, Rolldown } from 'vite'

export const textOf = (source: string | Uint8Array): string =>
  typeof source === 'string' ? source : Buffer.from(source).toString()

/**
 * Files in `public/` whose path matches, with their name in the output. Scripts load them by
 * their name, so a plugin can only replace them with another file of the same name.
 */
export async function publicFiles(
  { publicDir }: Pick<ResolvedConfig, 'publicDir'>,
  pattern: RegExp,
): Promise<{ file: string; name: string }[]> {
  if (!publicDir || !existsSync(publicDir)) return []
  const entries = await readdir(publicDir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => pattern.test(entry.name) && !entry.isDirectory())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name)
      return { file, name: path.relative(publicDir, file).replaceAll(path.sep, '/') }
    })
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
}

/** Finds the source of an emitted or public file by its name in the output directory. */
export function sourceFinder(
  bundle: Rolldown.OutputBundle,
  { root, publicDir }: Pick<ResolvedConfig, 'root' | 'publicDir'>,
  pattern: RegExp,
): (outputName: string) => string | undefined {
  return (name) => {
    const emitted = bundle[name]
    const original = emitted?.type === 'asset' ? emitted.originalFileNames[0] : undefined
    const candidates = [original && path.resolve(root, original), publicDir && path.join(publicDir, name)]
    return candidates.find((file) => file && pattern.test(file) && existsSync(file)) || undefined
  }
}

/**
 * Looks for the name of an output file in a text, also in the form that it has in a URL.
 * Minified CSS has backslashes in names, such as `a\\(1\\).png`, and so can strings in scripts.
 */
function mentions(text: string, fileName: string): boolean {
  const base = path.posix.basename(fileName)
  const forms = [base, encodeURI(base)]
  if (forms.some((form) => text.includes(form))) return true
  // Other names cannot have a backslash, and texts can be large.
  if (!/[^\w.-]/.test(base) || !text.includes('\\')) return false
  const plain = text.replaceAll('\\', '')
  return forms.some((form) => plain.includes(form))
}

/**
 * Tells Vite which files the stylesheets of a script use now. Its manifests are written
 * after this, and servers preload what they list. Call it when all stylesheets are finished.
 */
export function updateMetadata(
  bundle: Rolldown.OutputBundle,
  replaced: Map<string, Set<string>>,
  { cssCodeSplit }: Pick<ResolvedConfig['build'], 'cssCodeSplit'>,
): void {
  const sheets = Object.values(bundle).flatMap((file) =>
    file.type === 'asset' && file.fileName.endsWith('.css')
      ? { name: file.fileName, css: textOf(file.source) }
      : [],
  )
  for (const file of Object.values(bundle)) {
    if (file.type !== 'chunk' || !file.viteMetadata) continue
    const { importedAssets: assets, importedCss } = file.viteMetadata
    // Without `cssCodeSplit`, Vite does not say that a script needs the only stylesheet.
    // Stylesheets that a script imports with `?url` are assets.
    const own = sheets.filter(({ name }) => !cssCodeSplit || importedCss.has(name) || assets.has(name))
    const texts = [file.code, ...own.map(({ css }) => css)]
    for (const [name, names] of replaced) {
      if (!assets.has(name)) continue
      // The script can use the original as well, and so can CSS that stays as it is.
      if (!texts.some((text) => mentions(text, name))) assets.delete(name)
      for (const added of names) assets.add(added)
    }
  }
}

/** Removes files from the output that nothing refers to any more. */
export function removeUnused(bundle: Rolldown.OutputBundle, names: Iterable<string>): void {
  const texts = Object.entries(bundle).flatMap(([fileName, file]) => {
    if (file.type === 'chunk') return file.code
    return /\.(?:css|html|json|webmanifest|svg|[cm]?js)$/.test(fileName) ? textOf(file.source) : []
  })
  for (const name of names) {
    if (name in bundle && !texts.some((text) => mentions(text, name))) delete bundle[name]
  }
}
