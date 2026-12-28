import { parseSync } from 'vite'
import { describe, expect, it } from 'vite-plus/test'
import {
  builtUrl,
  declarations,
  findOutput,
  isLocalUrl,
  isMarkedFor,
  mark,
  replaceDeclarations,
  replaceStylesheets,
  replaceUrls,
  unmark,
  urlsIn,
  withoutMarkers,
} from '../src/index.ts'

describe('markers', () => {
  it('are shared by several plugins', () => {
    const both = mark(mark('/a.jpg', 'aa'), 'bb')
    expect(both).toBe('/a.jpg#sqk-aa_bb')
    expect(isMarkedFor(both, 'aa')).toBe(true)
    expect(isMarkedFor(both, 'cc')).toBe(false)
    expect(isMarkedFor('/a.jpg', 'aa')).toBe(false)
    expect(unmark(both, 'aa')).toBe('/a.jpg#sqk-bb')
    expect(unmark(unmark(both, 'aa'), 'bb')).toBe('/a.jpg')
  })

  it('keep the fragment that a URL already has', () => {
    const marked = mark('/a.eot?#iefix', 'aa')
    expect(withoutMarkers(marked)).toBe('/a.eot?#iefix')
    expect(unmark(marked, 'aa')).toBe('/a.eot?#iefix')
  })
})

describe('declarations', () => {
  const list = (css: string) => Array.from(declarations(css), ({ property, value }) => [property, value])

  it('finds nested ones, and ignores comments and strings', () => {
    const css = `@media print{a{color:red;/* b:c; */background:url(x;y.png)}} p{content:"a:b;}";--x: 1 }`
    expect(list(css)).toEqual([
      ['color', 'red'],
      ['background', 'url(x;y.png)'],
      ['content', '"a:b;}"'],
      ['--x', '1'],
    ])
  })

  it('finds those of @font-face', () => {
    const css = '@font-face{font-family:A;src:url(a.woff2) format("woff2"),url(a.ttf);unicode-range:U+0-FF}'
    expect(list(css)).toEqual([
      ['font-family', 'A'],
      ['src', 'url(a.woff2) format("woff2"),url(a.ttf)'],
      ['unicode-range', 'U+0-FF'],
    ])
  })

  it('does not end a URL at an escaped parenthesis', () => {
    expect(list(String.raw`a{b:url(x\);y.png);c:1}`)).toEqual([
      ['b', String.raw`url(x\);y.png)`],
      ['c', '1'],
    ])
  })

  it('survives CSS that is not complete', () => {
    expect(list('a{color:red')).toEqual([['color', 'red']])
    // Half a URL is not a value that somebody could change.
    expect(list('a{b:url(x')).toEqual([])
    expect(list('/* a')).toEqual([])
  })

  it('replaces only what it is told to', () => {
    const css = 'a{color:red;width:1px}'
    const next = replaceDeclarations(css, ({ property }) => (property === 'color' ? 'color:blue' : undefined))
    expect(next).toBe('a{color:blue;width:1px}')
  })
})

describe('URLs in values', () => {
  const value = `url(a.png), url( "b c.png" ) format("x"), URL('d.png')`

  it('are found with and without quotes', () => expect(urlsIn(value)).toEqual(['a.png', 'b c.png', 'd.png']))

  it('are replaced one by one', () => {
    expect(replaceUrls(value, (url) => (url === 'b c.png' ? 'url("e.png")' : undefined))).toBe(
      `url(a.png), url("e.png") format("x"), URL('d.png')`,
    )
  })

  it.each([
    ['without quotes', String.raw`url(/a%20\(1\).png#sqk-aa)`, '/a%20(1).png#sqk-aa'],
    ['in the quotes', String.raw`url('it\'s.png')`, "it's.png"],
    ['as numbers', String.raw`url(caf\e9 .png)`, 'café.png'],
    ['of numbers that do not exist', String.raw`url(a\ffffff.png)`, 'a\uFFFD.png'],
    ['at the end of a line', 'url("a\\\nb.png")', 'ab.png'],
  ])('are found with escapes %s', (_, text, url) => {
    expect(urlsIn(`${text} no-repeat`)).toEqual([url])
    expect(replaceUrls(`${text} no-repeat`, (found) => `url("${found}?")`)).toBe(`url("${url}?") no-repeat`)
  })

  it('can always be written between double quotes', () => {
    expect(urlsIn(`url('a"b.png'), ${String.raw`url("a\\b.png")`}`)).toEqual(['a%22b.png', 'a%5Cb.png'])
  })

  it('are found when they are long', () => {
    const url = `data:image/png;base64,${'A'.repeat(20_000_000)}`
    expect(urlsIn(`url(${url})`)).toEqual([url])
    expect(urlsIn(`url("${url}")`)).toEqual([url])
  })

  /** Fails for unknown references, like the function of Rolldown. */
  const name = (reference: string): string => {
    if (reference === 'good$_7890123456789012') return 'assets/a-1.png'
    if (reference === 'bad4567890123456789012') return 'assets/a-1.txt'
    throw new Error(`Unable to get file name for unknown file: ${reference}`)
  }

  it.each([
    ['__VITE_ASSET__good$_7890123456789012__', true],
    ['__VITE_ASSET__bad4567890123456789012__', false],
    ['__VITE_ASSET__good$_7890123456789012_b0778ad86c3c87ec2b6df283__', false],
    ['__VITE_PUBLIC_ASSET__1a__', true],
    ['/a.png', true],
    ['/a.png#sqk-aa', true],
    ['/a.txt', false],
    ['//cdn.example/a.png', false],
    ['https://cdn.example/a.png', false],
    ['data:image/png;base64,AA', false],
  ])('%s is local: %s', (url, expected) => {
    expect(isLocalUrl(url, /\.png$/i, name)).toBe(expected)
  })

  it.each([
    ['__VITE_ASSET__good$_7890123456789012__', true],
    ['__VITE_ASSET__good$_7890123456789012_b0778ad86c3c87ec2b6df283__', true],
    ['__VITE_ASSET__bad4567890123456789012_b0778ad86c3c87ec2b6df283__', false],
    ['/a.png?v=1#b', true],
    ['/a.txt?a.png', false],
    ['//cdn.example/a.png?v=1', false],
  ])('%s is local, with a query or a fragment: %s', (url, expected) => {
    expect(isLocalUrl(url, /\.png$/i, name, true)).toBe(expected)
  })
})

describe('findOutput', () => {
  const sourceOf = (name: string) => (name === 'assets/a b.png' ? '/src/a b.png' : undefined)

  it.each([
    ['/assets/a%20b.png', 'x.css'],
    ['/base/folder/assets/a%20b.png?v=1#x', 'x.css'],
    ['https://cdn.example/x/assets/a%20b.png', 'x.css'],
    ['./a%20b.png', 'assets/x.css'],
    ['../assets/a%20b.png', 'css/x.css'],
  ])('%s in %s', (url, cssFile) => {
    expect(findOutput(url, cssFile, sourceOf)).toEqual({ name: 'assets/a b.png', file: '/src/a b.png' })
  })

  it('returns nothing for unknown files', () => {
    expect(findOutput('/other.png', 'x.css', sourceOf)).toBeUndefined()
    expect(findOutput('a%20b.png', 'css/x.css', sourceOf)).toBeUndefined()
  })
})

describe('builtUrl', () => {
  const url = (base: string, renderBuiltUrl?: () => string | { relative: boolean }) =>
    builtUrl(
      { base, experimental: renderBuiltUrl ? { renderBuiltUrl } : {} } as never,
      'assets/a b.png',
      'assets/x.css',
    )

  it('follows "base"', () => {
    expect(url('/')).toBe('/assets/a%20b.png')
    expect(url('https://cdn.example/')).toBe('https://cdn.example/assets/a%20b.png')
    expect(url('./')).toBe('./a%20b.png')
    expect(url('')).toBe('./a%20b.png')
  })

  it('follows "renderBuiltUrl"', () => {
    expect(url('/', () => 'https://cdn.example/a b.png?x=1')).toBe('https://cdn.example/a%20b.png?x=1')
    expect(url('/', () => ({ relative: true }))).toBe('./a%20b.png')
  })
})

describe('replaceStylesheets', () => {
  const run = (code: string) =>
    replaceStylesheets(code, parseSync('a.js', code).program, 'aa', async (css) =>
      css.replace(/#sqk-aa/g, '?new'),
    )

  it('changes stylesheets in strings and templates', async () => {
    expect(await run(`add("a{b:url(x#sqk-aa)}");add(\`c{d:url(y#sqk-aa)}\`)`)).toBe(
      `add("a{b:url(x?new)}");add("c{d:url(y?new)}")`,
    )
  })

  it('removes its markers from URLs that are put together at runtime, and keeps others', async () => {
    expect(await run('add(`a{b:url(${x}#sqk-aa_bb)}`)')).toBe('add(`a{b:url(${x}#sqk-bb)}`)')
  })
})
