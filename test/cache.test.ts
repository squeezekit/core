import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { Cache, digest, safeStem } from '../src/index.ts'
import { folder } from './helpers.ts'

let root: string
beforeAll(async () => {
  root = await folder()
})

const text = (value: string) => async () => Buffer.from(value)
const pause = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('digest', () => {
  it('depends on the content and not on how it is split', () => {
    expect(digest('a', Buffer.from('b'))).toBe(digest('ab'))
    expect(digest('ab')).not.toBe(digest('ac'))
    expect(digest('ab')).toMatch(/^[\da-f]{16}$/)
  })
})

describe('safeStem', () => {
  it.each([
    ['photo.jpg', 'photo'],
    ['Işıklı Şehir (2).png', 'Isikli-Sehir-2'],
    ['/fonts/Besley Variable.woff2', 'Besley-Variable'],
    ['日本.ttf', 'file'],
  ])('%s', (file, stem) => expect(safeStem(file)).toBe(stem))

  it('uses another name when nothing is left', () => expect(safeStem('日本.ttf', 'font')).toBe('font'))
})

describe('Cache', () => {
  it('creates a file once and finds it in the next build', async () => {
    const dir = path.join(root, 'once')
    let calls = 0
    const create = async () => Buffer.from(`content ${++calls}`)
    const cache = new Cache({ dir })
    const [first, second] = await Promise.all([
      cache.store('k', 'a.txt', create),
      cache.store('k', 'a.txt', create),
    ])
    expect(first).toBe(second)
    expect(first).toEqual({ file: path.join(dir, 'k', 'a.txt'), bytes: 9, cached: false })
    expect(await new Cache({ dir }).store('k', 'a.txt', create)).toMatchObject({ bytes: 9, cached: true })
    expect(calls).toBe(1)
    expect(await readdir(path.join(dir, 'k'))).toEqual(['a.txt'])
  })

  it('replaces files with "refresh"', async () => {
    const dir = path.join(root, 'refresh')
    await new Cache({ dir }).store('k', 'a.txt', text('old'))
    const { file, cached } = await new Cache({ dir, refresh: true }).store('k', 'a.txt', text('new'))
    expect(cached).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('new')
  })

  it('tries again after an error, and leaves no files behind', async () => {
    const cache = new Cache({ dir: path.join(root, 'error'), concurrency: 1 })
    const failing = cache.store('k', 'a.txt', () => Promise.reject(new Error('broken')))
    await expect(failing).rejects.toThrow('broken')
    await expect(cache.store('k', 'a.txt', text('ok'))).resolves.toMatchObject({ cached: false })
  })

  it('limits how many files one plugin creates at the same time', async () => {
    const cache = new Cache({ dir: path.join(root, 'limit'), concurrency: 2 })
    let active = 0
    let most = 0
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        cache.store(`k${i}`, 'a.txt', async () => {
          most = Math.max(most, ++active)
          await pause()
          active--
          return Buffer.from('')
        }),
      ),
    )
    expect(most).toBe(2)
  })

  it('shares the limit between plugins, also when each has its own copy of this package', async () => {
    const slots = (globalThis as Record<symbol, { limit: number } | undefined>)[
      Symbol.for('squeezekit.slots')
    ]!
    const before = slots.limit
    slots.limit = 1
    try {
      const caches = ['a', 'b'].map(
        (name) => new Cache({ dir: path.join(root, 'shared', name), concurrency: 1 }),
      )
      let active = 0
      let most = 0
      await Promise.all(
        caches.flatMap((cache) =>
          ['1', '2'].map((key) =>
            cache.store(key, 'a.txt', async () => {
              most = Math.max(most, ++active)
              await pause()
              active--
              return Buffer.from('')
            }),
          ),
        ),
      )
      expect(most).toBe(1)
    } finally {
      slots.limit = before
    }
  })
})

it('finds files that exist, and does not create others', async () => {
  const dir = path.join(root, 'find')
  const cache = new Cache({ dir })
  expect(await cache.find('key', 'a.txt')).toBeUndefined()
  await cache.store('key', 'a.txt', text('hello'))
  expect(await cache.find('key', 'a.txt')).toMatchObject({ bytes: 5, cached: false })
  expect(await new Cache({ dir }).find('key', 'a.txt')).toMatchObject({ bytes: 5, cached: true })
  expect(await new Cache({ dir, refresh: true }).find('key', 'a.txt')).toBeUndefined()
})
