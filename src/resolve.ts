import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import type { ResolvedConfig } from 'vite'

const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile()

/** Splits `./a.jpg?url#x` into a decoded path and its query. */
function splitUrl(url: string): { pathname: string; query: string } {
  const [beforeHash = ''] = url.split('#')
  const [raw = '', query = ''] = beforeHash.split('?')
  try {
    return { pathname: decodeURI(raw), query }
  } catch {
    return { pathname: raw, query }
  }
}

export type Resolution = { file: string } | { skip: string; missing?: boolean }

export type ResolveId = (url: string) => Promise<string | undefined>

/** File types that a plugin accepts, and how to describe them: `PNG or JPEG`. */
export interface FileTypes {
  pattern: RegExp
  name: string
}

export interface ResolveRequest {
  url: string
  /** Directory of the file that contains the URL. */
  from: string
  config: Pick<ResolvedConfig, 'root' | 'publicDir'> & { resolve: Pick<ResolvedConfig['resolve'], 'alias'> }
  types: FileTypes
  /** HTML resolves `a.jpg` and `/src/a.jpg` as files; component templates do not. */
  html?: boolean | undefined
  /** Vite's own resolver, used for aliases such as `@/a.jpg`. */
  resolveId?: ResolveId | undefined
  /** Files that are going to exist, for example because a dev server creates them later. */
  isPlanned?: ((file: string) => boolean) | undefined
}

function matchesAlias(url: string, { alias }: ResolveRequest['config']['resolve']): boolean {
  return alias.some(({ find }) =>
    typeof find === 'string'
      ? url === find || url.startsWith(find.endsWith('/') ? find : `${find}/`)
      : find.test(url),
  )
}

/** Finds the file on disk that a URL in markup refers to, or explains why there is none. */
export async function resolveFile(request: ResolveRequest): Promise<Resolution> {
  const { url, from, config, html, resolveId, types, isPlanned } = request
  const exists = (file: string): boolean => isPlanned?.(file) || isFile(file)
  if (/^data:/i.test(url)) return { skip: 'data URI' }
  if (/^(?:[a-z][a-z\d+.-]+:|\/\/)/i.test(url)) return { skip: 'remote URL' }
  const { pathname, query } = splitUrl(url)
  if (!types.pattern.test(pathname)) return { skip: `not a ${types.name} file` }
  if (/\.svg$/i.test(pathname) && url.includes('#')) return { skip: 'a part of an SVG file' }
  if (query && !/^(?:url|no-inline)$/.test(query))
    return { skip: 'has a query that another plugin may handle' }

  if (pathname.startsWith('/')) {
    const candidates = config.publicDir ? [path.join(config.publicDir, pathname)] : []
    if (html) candidates.push(path.join(config.root, pathname))
    const file = candidates.find(exists)
    return file ? { file } : { skip: 'file not found', missing: true }
  }
  if (html || /^\.\.?\//.test(pathname)) {
    const file = path.resolve(from, pathname)
    if (exists(file)) return { file }
    // A plugin can refer to files in its cache with short names that only it knows.
    const resolved = (await resolveId?.(pathname))?.split('?')[0]
    return resolved && exists(resolved) ? { file: resolved } : { skip: 'file not found', missing: true }
  }
  if (resolveId && matchesAlias(pathname, config.resolve)) {
    const resolved = (await resolveId(pathname))?.split('?')[0]
    return resolved && exists(resolved) ? { file: resolved } : { skip: 'file not found', missing: true }
  }
  return { skip: 'not a relative, public or aliased path' }
}
