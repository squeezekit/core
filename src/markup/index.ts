import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type MagicString from 'magic-string'
import { changeJsx } from './jsx.ts'
import { changeSvelte } from './svelte.ts'
import type { ComponentRequest } from './types.ts'
import { changeVue } from './vue.ts'

export { changeHtml } from './html.ts'
export { find } from './types.ts'
export type {
  Attribute,
  ChangeElement,
  ComponentRequest,
  Dialect,
  FoundElement,
  MarkupRequest,
  Tag,
} from './types.ts'

/** Components, also with the queries that Vite adds to load a new version. */
export const COMPONENT: RegExp = /\.(?:[jt]sx|vue|svelte)(?:\?(?:t|v)=[^&]*)?$/

/** Changes elements of a component, or returns nothing when all of them stay as they are. */
export function changeComponent(request: ComponentRequest): Promise<MagicString | undefined> {
  if (request.id.endsWith('.vue')) return changeVue(request)
  if (request.id.endsWith('.svelte')) return changeSvelte(request)
  return changeJsx(request)
}

/** Loads compilers from the project of the user, so they match the versions that build it. */
export function compilerLoader(root: string): (name: string) => Promise<unknown> {
  const loaded = new Map<string, Promise<unknown>>()
  const load = async (name: string): Promise<unknown> => {
    const file = createRequire(path.join(root, 'package.json')).resolve(name)
    const module = (await import(pathToFileURL(file).href)) as { parse?: unknown; default?: unknown }
    return typeof module.parse === 'function' ? module : module.default
  }
  return (name) => {
    let compiler = loaded.get(name)
    if (!compiler) {
      compiler = load(name)
      loaded.set(name, compiler)
    }
    return compiler
  }
}
