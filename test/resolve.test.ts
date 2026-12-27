import path from 'node:path'
import { beforeAll, expect, it } from 'vite-plus/test'
import { resolveFile, type ResolveRequest } from '../src/index.ts'
import { folder } from './helpers.ts'

let root: string
beforeAll(async () => {
  root = await folder({ 'src/a b.png': '', 'public/logo.png': '', 'root.png': '' })
})

const resolve = (url: string, more: Partial<ResolveRequest> = {}) =>
  resolveFile({
    url,
    from: path.join(root, 'src'),
    config: {
      root,
      publicDir: path.join(root, 'public'),
      resolve: { alias: [{ find: '@', replacement: '' }] },
    },
    types: { pattern: /\.(?:png|svg)$/i, name: 'PNG or SVG' },
    ...more,
  })

it('finds relative, public and aliased files', async () => {
  const image = { file: path.join(root, 'src/a b.png') }
  expect(await resolve('./a%20b.png')).toEqual(image)
  expect(await resolve('./a b.png?url')).toEqual(image)
  expect(await resolve('a b.png', { html: true })).toEqual(image)
  expect(await resolve('/logo.png')).toEqual({ file: path.join(root, 'public/logo.png') })
  expect(await resolve('/root.png', { html: true })).toEqual({ file: path.join(root, 'root.png') })
  expect(await resolve('@/x.png', { resolveId: async () => `${image.file}?v=1` })).toEqual(image)
  // A plugin can write short names for files in its cache.
  const short = (url: string) => Promise.resolve(url === './0123/b.png' ? image.file : undefined)
  expect(await resolve('./0123/b.png', { resolveId: short })).toEqual(image)
})

it.each([
  ['data:image/png;base64,AA', 'data URI'],
  ['https://example.com/a.png', 'remote URL'],
  ['//example.com/a.png', 'remote URL'],
  ['./a.txt', 'not a PNG or SVG file'],
  ['./a.svg#part', 'a part of an SVG file'],
  ['./a.png?raw', 'has a query that another plugin may handle'],
  ['a.png', 'not a relative, public or aliased path'],
])('leaves %s alone: %s', async (url, skip) => expect(await resolve(url)).toEqual({ skip }))

it('says when a file is missing', async () => {
  const missing = { skip: 'file not found', missing: true }
  expect(await resolve('./no.png')).toEqual(missing)
  expect(await resolve('/no.png')).toEqual(missing)
  expect(await resolve('@/no.png', { resolveId: async () => undefined })).toEqual(missing)
})

it('accepts files that are created later', async () => {
  const file = path.join(root, 'src/later.png')
  expect(await resolve('./later.png', { isPlanned: (planned) => planned === file })).toEqual({ file })
})
