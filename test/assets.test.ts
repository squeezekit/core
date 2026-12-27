import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { assetQuery, isInlined, originOf, resolveReplaced, setOrigin } from '../src/index.ts'
import { folder } from './helpers.ts'

let small: string
let large: string

beforeAll(async () => {
  const root = await folder({ 'small.png': 'x'.repeat(100), 'large.png': 'x'.repeat(5000) })
  small = path.join(root, 'small.png')
  large = path.join(root, 'large.png')
})

describe('isInlined', () => {
  const inlines = (build: object, file: string, environments?: object): Promise<boolean> =>
    isInlined({ build, ...(environments ? { environments } : {}) } as Parameters<typeof isInlined>[0], file)

  it('decides like Vite', async () => {
    expect(await inlines({ assetsInlineLimit: 4096 }, small)).toBe(true)
    expect(await inlines({ assetsInlineLimit: 4096 }, large)).toBe(false)
    expect(await inlines({ assetsInlineLimit: 0 }, small)).toBe(false)
    expect(await inlines({ assetsInlineLimit: 0, lib: { entry: 'a' } }, large)).toBe(true)
  })

  it('asks a function, and uses the size when it does not answer', async () => {
    expect(await inlines({ assetsInlineLimit: () => false }, small)).toBe(false)
    expect(await inlines({ assetsInlineLimit: () => undefined }, small)).toBe(true)
    expect(await inlines({ assetsInlineLimit: () => undefined }, large)).toBe(false)
  })

  it('uses the settings of the browser for a server', async () => {
    const client = { build: { assetsInlineLimit: 0 } }
    expect(await inlines({ assetsInlineLimit: 4096 }, small, { client })).toBe(false)
  })
})

it.each([
  ['', true, true, '?url&no-inline'],
  ['', false, true, undefined],
  ['url', false, true, '?url&no-inline'],
  ['url', false, false, '?url'],
  ['no-inline', true, true, '?url&no-inline'],
  ['url&inline', false, true, '?url&inline'],
  ['raw', true, true, undefined],
  ['url&raw', true, true, undefined],
])('assetQuery("%s", %s, %s)', (query, isAsset, keepsApart, expected) => {
  expect(assetQuery(query, isAsset, keepsApart)).toBe(expected)
})

describe('resolveReplaced', () => {
  const resolve = async (id: string): Promise<unknown> => {
    const hook = { resolve: (name: string) => Promise.resolve({ id: name, external: false }) }
    const found = await resolveReplaced(hook as never, [id, 'main.js', {}], {
      pattern: /\.png$/,
      config: { assetsInclude: (file: string) => file.endsWith('.png'), build: {} as never },
      inlines: (file) => Promise.resolve(file === small),
      replace: () => Promise.resolve('/cache/new.webp'),
      fail: () => {},
    })
    return typeof found === 'string' ? found : found?.id
  }

  it('leaves files alone that become a part of the script', async () => {
    expect(await resolve(large)).toBe('/cache/new.webp?url&no-inline')
    expect(await resolve(small)).toBe(small)
    expect(await resolve(`${small}?url&no-inline`)).toBe('/cache/new.webp?url&no-inline')
    expect(await resolve(`${large}?inline`)).toBe('/cache/new.webp?url&inline')
    expect(await resolve(`${large}?raw`)).toBe(`${large}?raw`)
  })
})

it('remembers where files come from', () => {
  setOrigin('C:\\cache\\a.webp', 'C:\\game\\a.png')
  expect(originOf('C:/cache/a.webp')).toBe('C:/game/a.png')
  expect(originOf('C:/cache/b.webp')).toBeUndefined()
})
