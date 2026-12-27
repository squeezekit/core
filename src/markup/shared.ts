import type MagicString from 'magic-string'
import type { FileTypes, ResolveId } from '../resolve.ts'
import type { Node } from '../tree.ts'
import type { ResolveImport } from './types.ts'

export const escapeAttribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Tells Vite to keep the file apart. It would decide by the size, and players need a real URL. */
export const APART = '?no-inline'

/** Escapes a path for an attribute that Vite reads as a URL. */
export const urlOf = (relative: string): string =>
  `${encodeURI(relative.startsWith('.') ? relative : `./${relative}`)}${APART}`

/** Collects `import` statements for the new files of one element. */
export class Imports {
  readonly #names = new Map<string, string>()
  readonly #prefix: string

  private constructor(prefix: string) {
    this.#prefix = prefix
  }

  /**
   * Creates one list for each element, with names that do not occur in `code`. Which file is
   * ready first depends on the computer, so elements that share a list would change the code.
   */
  static forElements(elements: unknown[], code: string): Imports[] {
    let prefix = '__file'
    while (code.includes(prefix)) prefix = `_${prefix}`
    return elements.map((_, index) => new Imports(`${prefix}${index}_`))
  }

  name(file: string): string {
    const url = `${file.replaceAll('\\', '/')}?url&no-inline`
    let name = this.#names.get(url)
    if (!name) {
      name = `${this.#prefix}${this.#names.size}`
      this.#names.set(url, name)
    }
    return name
  }

  toString(): string {
    return [...this.#names].map(([url, name]) => `import ${name} from ${JSON.stringify(url)};\n`).join('')
  }
}

/** Finds the file behind an import, or nothing when it asks for something else than a URL. */
export const importResolver =
  (resolveId: ResolveId, { pattern }: FileTypes, exists: (file: string) => boolean): ResolveImport =>
  async (specifier) => {
    const [name = '', query] = specifier.split('?')
    if (!pattern.test(name) || (query && query !== 'url')) return undefined
    const target = (await resolveId(name))?.split('?')[0]
    return target && exists(target) ? target : undefined
  }

/** An import of nothing but a file. */
interface FileImport {
  name: string
  start: number
  end: number
}

export interface ImportedFiles {
  /** The files behind the names of default imports. */
  files: Map<string, string>
  statements: FileImport[]
}

/** Finds files that a script imports. `offset` is where the script starts in its file. */
export async function importedFiles(
  body: Node[],
  resolve: ResolveImport,
  offset = 0,
): Promise<ImportedFiles> {
  const found = await Promise.all(
    body
      .filter((node) => node.type === 'ImportDeclaration' && node.importKind !== 'type')
      .map(async (node) => {
        const name = node.specifiers.find((s: Node) => s.type === 'ImportDefaultSpecifier')?.local.name
        return { node, name, file: name && (await resolve(node.source.value)) }
      }),
  )
  const files = new Map<string, string>()
  const statements: FileImport[] = []
  for (const { node, name, file } of found) {
    if (!file) continue
    files.set(name, file)
    if (node.specifiers.length > 1) continue
    statements.push({ name, start: offset + node.start, end: offset + node.end })
  }
  return { files, statements }
}

/**
 * Removes imports of files that are not used any more. Vite would still copy them to the output.
 * An import stays when its name shows up anywhere else, even in a comment. Call this before
 * adding new imports.
 */
export function removeUnusedImports(output: MagicString, statements: FileImport[]): void {
  for (const { name, start, end } of statements) {
    // The names of new files often contain the name of the import.
    const rest = output
      .clone()
      .remove(start, end)
      .toString()
      .replace(/\/[\da-f]{16}\/[^\s"',]+/g, '')
    const used = new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`).test(rest)
    if (!used) output.remove(start, end)
  }
}
