import path from 'node:path'
import type { ResolvedConfig } from 'vite'
import type { Messages } from './report.ts'

/** Where a plugin keeps its files: `node_modules/.cache/squeezekit/<topic>`. */
export function defaultCacheDir({ cacheDir }: Pick<ResolvedConfig, 'cacheDir'>, topic: string): string {
  const parent = path.dirname(cacheDir)
  // Nuxt has a folder for the browser and one for the server, and both need the same files. In a
  // monorepo, the path of the project is in between.
  const [, nuxt] =
    /^(.*[\\/]node_modules[\\/]\.cache)[\\/]vite[\\/](?:.*[\\/])?(?:client|server)[\\/]?$/.exec(cacheDir) ??
    []
  if (nuxt) return path.join(nuxt, 'squeezekit', topic)
  return path.basename(parent) === 'node_modules'
    ? path.join(parent, '.cache/squeezekit', topic)
    : path.join(cacheDir, 'squeezekit', topic)
}

/** Applies the `onError` option to an error at a position in a file. */
export function fail(
  report: Pick<Messages, 'relative' | 'warn'>,
  onError: 'fail' | 'warn',
  error: unknown,
  id: string,
  line: number,
): void {
  const reason = error instanceof Error ? error.message : String(error)
  const message = `${report.relative(id)}:${line} ${reason}`
  if (onError === 'warn') {
    report.warn(message)
    return
  }
  throw Object.assign(new Error(message, { cause: error }), { id, loc: { file: id, line, column: 0 } })
}

/** Text that identifies settings. `JSON.stringify` alone would lose functions and regular expressions. */
export const fingerprint = (settings: unknown): string =>
  JSON.stringify(settings, (_, value: unknown) =>
    value instanceof RegExp || typeof value === 'function' ? String(value) : value,
  )
