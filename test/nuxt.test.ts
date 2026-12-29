import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Rolldown } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { stopPrefetching, withPublicDir } from '../src/index.ts'

const plugins = [{ name: 'vite:css' }, { name: 'nuxt:virtual' }]
let root: string
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'squeezekit-'))
  await mkdir(path.join(root, 'new/public'), { recursive: true })
  await mkdir(path.join(root, 'new/app'))
  await mkdir(path.join(root, 'old/public'), { recursive: true })
  await writeFile(path.join(root, 'new/nuxt.config.ts'), '')
  await writeFile(path.join(root, 'old/nuxt.config.js'), '')
})
afterAll(() => rm(root, { recursive: true }))

it('finds the public folder of Nuxt', () => {
  const find = (folder: string, publicDir = '', used = plugins): string =>
    withPublicDir({ root: path.join(root, folder), publicDir, plugins: used }).publicDir
  expect(find('new/app')).toBe(path.join(root, 'new/public'))
  expect(find('old')).toBe(path.join(root, 'old/public'))
  // Somebody turned it off, or chose another one.
  expect(find('new/app', '', [])).toBe('')
  expect(find('new/app', '/own')).toBe('/own')
  expect(find('nothing')).toBe('')
})

it('keeps the other settings', () => {
  const config = { root: path.join(root, 'old'), publicDir: '', plugins, base: '/a/' }
  expect(withPublicDir(config)).toMatchObject({ base: '/a/', plugins })
  expect(config.publicDir).toBe('')
})

it('stops Nuxt from loading all formats of a file early', () => {
  const asset = (fileName: string, source: string) => ({
    type: 'asset',
    fileName,
    originalFileNames: [source],
  })
  const bundleFor = () => {
    const importedAssets = new Set(['a.avif', 'a.webp', 'b.pdf'])
    const bundle = {
      'a.avif': asset('a.avif', 'node_modules/.cache/squeezekit/image/1/a.avif'),
      'a.webp': asset('a.webp', path.join(root, 'node_modules/.cache/squeezekit/image/2/a.webp')),
      'b.pdf': asset('b.pdf', 'src/b.pdf'),
      'c.js': { type: 'chunk', fileName: 'c.js', viteMetadata: { importedAssets } },
      'd.js': { type: 'chunk', fileName: 'd.js' },
    } as unknown as Rolldown.OutputBundle
    return { bundle, importedAssets }
  }
  const cacheDir = path.join(root, 'node_modules/.cache/squeezekit/image')
  const nuxt = bundleFor()
  stopPrefetching(nuxt.bundle, { root, plugins }, cacheDir)
  expect([...nuxt.importedAssets]).toEqual(['b.pdf'])
  const withStyles = bundleFor()
  stopPrefetching(withStyles.bundle, { root, plugins }, cacheDir, ['b.pdf'])
  expect(withStyles.importedAssets.size).toBe(0)
  const other = bundleFor()
  stopPrefetching(other.bundle, { root, plugins: [] }, cacheDir)
  expect(other.importedAssets.size).toBe(3)
})
