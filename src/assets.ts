import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedConfig, Rolldown } from 'vite'
import { replaceAssetUrls, type Replacement } from './scripts.ts'

/** What Vite uses when a function for `build.assetsInlineLimit` returns nothing. */
const INLINE_LIMIT = 4096

/** Whether Vite puts a file into the script that uses it. Decides like Vite itself. */
export async function isInlined(
  config: { build: Pick<ResolvedConfig['build'], 'assetsInlineLimit' | 'lib'> } & Partial<
    Pick<ResolvedConfig, 'environments'>
  >,
  file: string,
): Promise<boolean> {
  // A server has its own settings, and has to create the same URLs as the browser.
  const { build } = config.environments?.['client'] ?? config
  if (build.lib) return true
  const { assetsInlineLimit: limit } = build
  if (typeof limit !== 'function') return (await stat(file)).size < Number(limit)
  const content = await readFile(file)
  return limit(file, content) ?? content.length < INLINE_LIMIT
}

/** The query for the new file, or nothing when the import asks for something else than a URL. */
export function assetQuery(query: string, isAsset: boolean, keepsApart: boolean): string | undefined {
  const names = [...new URLSearchParams(query).keys()]
  if (names.some((name) => name !== 'url' && name !== 'inline' && name !== 'no-inline')) return undefined
  if (!names.includes('url') && !isAsset) return undefined
  if (names.includes('inline')) return '?url&inline'
  // The new file can be so small that Vite would put it into the script.
  return keepsApart ? '?url&no-inline' : '?url'
}

export interface AssetReplacer {
  /** The files to replace, by their path without a query. */
  pattern: RegExp
  config: Pick<ResolvedConfig, 'assetsInclude' | 'build'>
  inlines(file: string): Promise<boolean>
  /** Creates the new file. Without one, the original stays. */
  replace(file: string): Promise<string | undefined>
  /** An error in a file that contains `new URL(…)`. */
  fail(error: unknown, id: string, line: number): void
}

/** What `resolveId` returns for an import of a file that a plugin can replace. */
export async function resolveReplaced(
  hook: Pick<Rolldown.PluginContext, 'resolve'>,
  [id, importer, options]: [string, string | undefined, object],
  { pattern, config, inlines, replace }: AssetReplacer,
): Promise<Rolldown.ResolvedId | string | null> {
  const original = await hook.resolve(id, importer, { ...options, skipSelf: true })
  if (!original || original.external) return original
  const [file = '', query = ''] = original.id.split('?')
  if (!pattern.test(file) || !path.isAbsolute(file) || !existsSync(file)) return original
  const { lib } = config.build
  const next = assetQuery(query, config.assetsInclude(file), !lib)
  const apart = lib || /(?:^|&)no-inline\b/.test(query)
  if (next === undefined || (!apart && (await inlines(file)))) return original
  const created = await replace(file)
  return created ? `${created.replaceAll(path.sep, '/')}${next}` : original
}

/** Replaces files in `new URL(…, import.meta.url)`. */
export function transformReplaced(
  hook: Pick<Rolldown.PluginContext, 'resolve'> & { environment: { config: { consumer: string } } },
  code: string,
  id: string,
  { pattern, config, inlines, replace, fail }: AssetReplacer,
): Promise<Replacement | undefined> {
  // On servers, Vite leaves these URLs alone. Only Vue needs the same code there,
  // because it names scoped styles by the code of a component.
  const server = hook.environment.config.consumer === 'server'
  if (config.build.lib || (server && !id.endsWith('.vue'))) return Promise.resolve(undefined)
  return replaceAssetUrls(code, id, async (url, line) => {
    if (!pattern.test(url)) return undefined
    const found = url.startsWith('.') ? undefined : await hook.resolve(url, id)
    const file = found ? found.id : path.resolve(path.dirname(id.split('?')[0]!), url)
    if (!path.isAbsolute(file) || !existsSync(file) || (await inlines(file))) return undefined
    try {
      return await replace(file)
    } catch (error) {
      fail(error, id, line)
      return undefined
    }
  })
}
