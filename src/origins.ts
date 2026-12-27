/**
 * Remembers which file each created file comes from, so that a plugin can tell what the files
 * in the output are. It lives on `globalThis`, because each plugin can bring its own copy
 * of this package.
 */
const SHARED = Symbol.for('squeezekit.origins')

const origins = (): Map<string, string> =>
  ((globalThis as { [SHARED]?: Map<string, string> })[SHARED] ??= new Map())

const normal = (file: string): string => file.replaceAll('\\', '/')

/** Both are absolute paths. */
export function setOrigin(created: string, original: string): void {
  origins().set(normal(created), normal(original))
}

/** The file that a plugin used to create this one, with forward slashes. */
export const originOf = (created: string): string | undefined => origins().get(normal(created))
