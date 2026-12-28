import path from 'node:path'
import { beforeAll, expect, it } from 'vite-plus/test'
import { publicFiles, removeUnused, sourceFinder, updateMetadata } from '../src/index.ts'
import { folder } from './helpers.ts'

let root: string
beforeAll(async () => {
  root = await folder({ 'src/a.woff2': '', 'public/b.woff2': '' })
})

const asset = (source: string, originalFileNames: string[] = []) => ({
  type: 'asset',
  source,
  originalFileNames,
})
const chunk = (code: string, assets: string[] = [], css: string[] = []) => ({
  type: 'chunk',
  code,
  viteMetadata: { importedAssets: new Set(assets), importedCss: new Set(css) },
})
const bundleOf = (files: Record<string, unknown>) => files as Parameters<typeof removeUnused>[0]

it('finds the sources of emitted and public files', () => {
  const bundle = bundleOf({
    'assets/a-1.woff2': asset('', ['src/a.woff2']),
    'assets/gone.woff2': asset('', ['x.woff2']),
  })
  const sourceOf = sourceFinder(bundle, { root, publicDir: path.join(root, 'public') }, /\.woff2$/)
  expect(sourceOf('assets/a-1.woff2')).toBe(path.join(root, 'src/a.woff2'))
  expect(sourceOf('b.woff2')).toBe(path.join(root, 'public/b.woff2'))
  expect(sourceOf('assets/gone.woff2')).toBeUndefined()
})

it('removes files that nothing refers to', () => {
  const bundle = bundleOf({
    'a-1.woff2': asset(''),
    'b-1.woff2': asset(''),
    'c d.woff2': asset(''),
    'x.css': asset('url(/b-1.woff2)'),
    'x.js': chunk('"c%20d.woff2"'),
  })
  removeUnused(bundle, ['a-1.woff2', 'b-1.woff2', 'c d.woff2', 'missing'])
  expect(Object.keys(bundle)).toEqual(['b-1.woff2', 'c d.woff2', 'x.css', 'x.js'])
})

it('keeps files whose name has a backslash in the text', () => {
  const bundle = bundleOf({
    'a (1)-1.png': asset(''),
    "it's-1.png": asset(''),
    'b (1)-1.png': asset(''),
    'x.css': asset(String.raw`x{border-image:url(/a%20\(1\)-1.png)}`),
    'x.js': chunk(String.raw`'it\'s-1.png'`),
  })
  removeUnused(bundle, ['a (1)-1.png', "it's-1.png", 'b (1)-1.png'])
  expect(Object.keys(bundle)).toEqual(['a (1)-1.png', "it's-1.png", 'x.css', 'x.js'])
})

it.each(['worker.js', 'worker.mjs', 'worker.cjs'])('keeps files that %s uses', (name) => {
  const bundle = bundleOf({ 'a-1.png': asset(''), [name]: asset('"/a-1.png"') })
  removeUnused(bundle, ['a-1.png'])
  expect(Object.keys(bundle)).toEqual(['a-1.png', name])
})

it('tells Vite which files a script needs now', () => {
  const kept = chunk('load("a-1.woff2")', ['a-1.woff2'])
  const replaced = chunk('', ['a-1.woff2'])
  const other = chunk('', ['z.png'])
  const names = new Map([['a-1.woff2', new Set(['new.woff2'])]])
  updateMetadata(bundleOf({ kept, replaced, other }), names, { cssCodeSplit: true })
  expect([...kept.viteMetadata.importedAssets]).toEqual(['a-1.woff2', 'new.woff2'])
  expect([...replaced.viteMetadata.importedAssets]).toEqual(['new.woff2'])
  expect([...other.viteMetadata.importedAssets]).toEqual(['z.png'])
})

it('keeps files in the metadata that a stylesheet still uses', () => {
  const names = new Map([['a b-1.png', new Set(['new.avif'])]])
  const css = { ...asset('x{border-image:url(/a%20b-1.png)}'), fileName: 'x.css' }
  const assetsWith = (cssCodeSplit: boolean, ...sheets: string[]) => {
    const script = chunk('', ['a b-1.png'], sheets)
    updateMetadata(bundleOf({ 'x.css': css, 'x.js': script }), names, { cssCodeSplit })
    return [...script.viteMetadata.importedAssets]
  }
  expect(assetsWith(true, 'x.css')).toEqual(['a b-1.png', 'new.avif'])
  expect(assetsWith(true, 'y.css')).toEqual(['new.avif'])
  // There is only one stylesheet then, and Vite does not say which scripts need it.
  expect(assetsWith(false)).toEqual(['a b-1.png', 'new.avif'])
})

it('lists files in the public folder', async () => {
  const publicDir = path.join(
    await folder({ 'public/b/c.glb': '', 'public/a.glb': '', 'public/a.txt': '' }),
    'public',
  )
  const files = await publicFiles({ publicDir }, /\.glb$/)
  expect(files).toEqual([
    { file: path.join(publicDir, 'a.glb'), name: 'a.glb' },
    { file: path.join(publicDir, 'b/c.glb'), name: 'b/c.glb' },
  ])
  expect(await publicFiles({ publicDir: '' }, /\.glb$/)).toEqual([])
  expect(await publicFiles({ publicDir: path.join(publicDir, 'nothing') }, /\.glb$/)).toEqual([])
})
