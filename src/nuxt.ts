import { existsSync } from 'node:fs'
import path from 'node:path'
import type { ResolvedConfig, Rolldown } from 'vite'

/** What Nuxt does in another way than Vite. */

type Named = { plugins: readonly { name: string }[] }

export const isNuxt = ({ plugins }: Named): boolean => plugins.some(({ name }) => name.startsWith('nuxt:'))

/**
 * Returns the config with the folder `public/`. Nuxt copies these files itself, and gives Vite an
 * empty path. Its `root` is the folder `app`, or the folder of the project.
 */
export function withPublicDir<T extends Pick<ResolvedConfig, 'root' | 'publicDir'> & Named>(config: T): T {
  if (config.publicDir || !isNuxt(config)) return config
  const isProject = (folder: string): boolean =>
    ['ts', 'js', 'mjs'].some((type) => existsSync(path.join(folder, `nuxt.config.${type}`)))
  const project = [config.root, path.dirname(config.root)].find(isProject)
  const publicDir = project && path.join(project, 'public')
  if (!publicDir || !existsSync(publicDir)) return config
  return Object.create(config, { publicDir: { value: publicDir, enumerable: true } }) as T
}

/**
 * Nuxt lets browsers load everything early that a page imports. A plugin that writes one file in
 * several formats or sizes has to stop that for its files, because a browser only needs one of
 * them and finds it in the HTML. `others` are files whose originals the bundle does not know, such as
 * those of a stylesheet. Does nothing for other frameworks.
 */
export function stopPrefetching(
  bundle: Rolldown.OutputBundle,
  config: Pick<ResolvedConfig, 'root'> & Named,
  cacheDir: string,
  others: Iterable<string> = [],
): void {
  if (!isNuxt(config)) return
  const folder = path.resolve(cacheDir) + path.sep
  const files = Object.values(bundle)
  const own = files.flatMap((file) =>
    file.type === 'asset' &&
    file.originalFileNames.some((name) => path.resolve(config.root, name).startsWith(folder))
      ? file.fileName
      : [],
  )
  for (const file of files) {
    if (file.type !== 'chunk') continue
    for (const name of [...own, ...others]) file.viteMetadata?.importedAssets.delete(name)
  }
}
