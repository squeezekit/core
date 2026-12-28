import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { Messages, count, defaultCacheDir, fail, fingerprint, formatBytes } from '../src/index.ts'

function create() {
  const lines: string[] = []
  const logger = {
    info: (text: string) => void lines.push(text),
    warn: (text: string) => void lines.push(text),
  }
  class Test extends Messages {
    get numbers() {
      return this.counts
    }
    override clear() {
      super.clear()
    }
  }
  return { lines, report: new Test('my-plugin', path.resolve('/site'), logger, 'summary') }
}

it('formats sizes and amounts', () => {
  expect([999, 1000, 122_816, 1_440_000].map(formatBytes)).toEqual(['999 B', '1.0 kB', '122.8 kB', '1.44 MB'])
  expect([count(1, 'font'), count(2, 'font')]).toEqual(['1 font', '2 fonts'])
})

describe('Messages', () => {
  it('warns once, with the name of the plugin', () => {
    const { report, lines } = create()
    report.warn('careful')
    report.warn('careful')
    expect(lines).toEqual(['[my-plugin] careful'])
  })

  it('counts each file once, also with several environments', () => {
    const { report } = create()
    report.variant('a', false)
    report.variant('a', true)
    report.variant('b', true)
    expect(report.numbers).toEqual({ created: 1, cached: 1 })
    report.clear()
    report.variant('a', false)
    expect(report.numbers).toEqual({ created: 0, cached: 1 })
  })

  it('shows paths from the root of the site', () => {
    const { report } = create()
    expect(report.relative(path.resolve('/site/src/a.css'))).toBe('src/a.css')
  })
})

describe('fail', () => {
  const file = path.resolve('/site/a.css')

  it('throws an error with its position', () => {
    const { report } = create()
    const cause = new Error('broken')
    expect(() => fail(report, 'fail', cause, file, 3)).toThrow(
      expect.objectContaining({ message: 'a.css:3 broken', cause, loc: { file, line: 3, column: 0 } }),
    )
  })

  it('only warns when the user wants that', () => {
    const { report, lines } = create()
    fail(report, 'warn', 'broken', file, 3)
    expect(lines).toEqual(['[my-plugin] a.css:3 broken'])
  })
})

it('finds the folder for the cache', () => {
  const inside = path.join('/site', 'node_modules')
  expect(defaultCacheDir({ cacheDir: path.join(inside, '.vite') }, 'font')).toBe(
    path.join(inside, '.cache/squeezekit/font'),
  )
  expect(defaultCacheDir({ cacheDir: '/tmp/vite' }, 'font')).toBe(path.join('/tmp/vite/squeezekit/font'))
  // Nuxt builds for the browser and for the server with folders of their own.
  for (const name of ['client', 'server', 'apps/shop/client', 'apps/shop/server']) {
    expect(defaultCacheDir({ cacheDir: path.join(inside, '.cache/vite', name) }, 'font')).toBe(
      path.join(inside, '.cache/squeezekit/font'),
    )
  }
})

it('identifies settings with functions and regular expressions', () => {
  expect(fingerprint({ a: /x/i, b: 1 })).toBe('{"a":"/x/i","b":1}')
  expect(fingerprint([() => 1])).not.toBe(fingerprint([() => 2]))
})
