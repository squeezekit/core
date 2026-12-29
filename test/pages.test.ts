import { describe, expect, it } from 'vite-plus/test'
import { chooseImage, importsOf, loadedUrls, matchesMedia, readPage, readStyles } from '../src/page/index.ts'

const html = (body: string, head = ''): string =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`
const urlsOf = (body: string, head?: string): string[] => [...readPage(html(body, head)).urls]
const styled = (css: string, body = '<p class="a">Text</p>', head?: string): string[] =>
  readStyles([{ css, name: 'app.css' }], readPage(html(body, head))).map(({ url }) => url)

describe('the screen', () => {
  it.each([
    ['(min-width: 600px)', true],
    ['(max-width: 600px)', false],
    ['(width >= 600px) and (width < 2000px)', true],
    ['(600px <= width < 900px)', false],
    ['(min-width: 40em)', true],
    ['screen and (orientation: landscape)', true],
    ['print', false],
    ['not print', true],
    ['print, (min-width: 1px)', true],
    ['(prefers-color-scheme: dark)', false],
    ['(hover)', true],
    ['(min-resolution: 1.5dppx)', true],
    ['(min-resolution: 288dpi)', false],
    ['(width >= calc(1px * 2))', false],
  ])('knows if %s fits', (query, fits) => {
    expect(matchesMedia(query)).toBe(fits)
  })

  it('takes the smallest image that is sharp enough', () => {
    const srcset = 'a.webp 480w, b.webp 800w, c.webp 1200w, d.webp 3000w'
    expect(chooseImage(srcset, '300px')).toBe('b.webp')
    expect(chooseImage(srcset, 'auto, (max-width: 900px) 100vw, 240px')).toBe('a.webp')
    expect(chooseImage(srcset, undefined)).toBe('d.webp')
    expect(chooseImage('a.png, b.png 2x, c.png 3x', undefined)).toBe('b.png')
  })

  it('takes the first type of an image-set() that browsers know', () => {
    const set = 'image-set(url("a.jxl") type("image/jxl"), url("b.avif") type("image/avif"), url("c.webp"))'
    expect(loadedUrls(`${set} center / cover, url(d.png)`)).toEqual(['b.avif', 'd.png'])
    expect(loadedUrls('-webkit-image-set("a.png" 1x, "b.png" 2x)')).toEqual(['b.png'])
    const names = String.raw`image-set(url("a (1).avif") type("image/avif"),url(a\ \(1\).png))`
    expect(loadedUrls(names)).toEqual(['a (1).avif'])
  })
})

describe('readPage', () => {
  it('finds what loads when the page opens', () => {
    expect(
      urlsOf(
        `<img src="a.png"><picture><source type="image/avif" srcset="b.avif"><img src="b.png"></picture>
         <picture><source media="(max-width: 500px)" srcset="c-small.png"><img src="c.png"></picture>
         <video autoplay muted poster="d.webp"><source src="d.mkv" type="video/x-matroska"><source src="d.mp4" type="video/mp4"></video>
         <div style="background: url(e.png)"></div><svg><use href="f.svg#icon"></use></svg>`,
        `<script src="g.js"></script><link rel="modulepreload" href="h.js">
         <link rel="preload" as="font" type="font/woff2" href="i.woff2">
         <link rel="preload" as="image" href="j.png" imagesrcset="j.png 1x, j2.png 2x">`,
      ),
    ).toEqual([
      'g.js',
      'h.js',
      'i.woff2',
      'j2.png',
      'a.png',
      'b.avif',
      'c.png',
      'd.webp',
      'd.mp4',
      'e.png',
      'f.svg#icon',
    ])
  })

  it('counts the file that a preload link without href chooses', () => {
    const link = (attributes: string) => urlsOf('', `<link rel="preload" as="image" ${attributes}>`)
    const srcset = 'imagesrcset="a-800w.avif 800w, a-1600w.avif 1600w, a-3200w.avif 3200w"'
    expect(link(`type="image/avif" ${srcset} imagesizes="50vw"`)).toEqual(['a-1600w.avif'])
    expect(link(`type="image/avif" ${srcset}`)).toEqual(['a-3200w.avif'])
    expect(link('imagesrcset="a.png 1x, a2.png 2x"')).toEqual(['a2.png'])
    expect(link(`type="image/unknown" ${srcset}`)).toEqual([])
    expect(link(`media="print" ${srcset}`)).toEqual([])
    expect(link('')).toEqual([])
    expect(readPage(html('', '<link rel="stylesheet">')).styles).toEqual([])
  })

  it('counts an image once when a link preloads it', () => {
    const files = 'a-800w.avif 800w, a-1600w.avif 1600w'
    expect(
      urlsOf(
        `<picture><source type="image/avif" srcset="${files}" sizes="50vw"><img src="a.webp"></picture>`,
        `<link rel="preload" as="image" type="image/avif" imagesrcset="${files}" imagesizes="50vw">`,
      ),
    ).toEqual(['a-1600w.avif'])
  })

  it('takes the file of a video, and not its playlist', () => {
    const { urls } = readPage(
      `<video autoplay><source src="a.m3u8" type="application/vnd.apple.mpegurl; codecs='avc1.64001F'"><source src="a.mp4" type="video/mp4"></video>`,
    )
    expect([...urls]).toEqual(['a.mp4'])
  })

  it('leaves out what waits, and what modern browsers ignore', () => {
    expect(
      urlsOf(
        `<img src="a.png" loading="lazy"><video src="b.mp4" controls></video><audio src="c.mp3"></audio>
         <noscript><img src="d.png"></noscript><template><img src="e.png"></template>`,
        `<script nomodule src="f.js"></script><link rel="icon" href="g.png"><link rel="preload" href="h.png" as="image" media="print">`,
      ),
    ).toEqual([])
    const styles =
      '<link rel="stylesheet" media="print" href="a.css"><link rel="stylesheet" type="text/css" href="b.css">'
    expect(readPage(html('', styles)).styles).toEqual(['b.css'])
    // Angular and others turn a stylesheet on when it is there.
    const waiting = `<link rel="stylesheet" media="print" onload="this.media='all'" href="c.css">`
    expect(readPage(html('', waiting)).styles).toEqual(['c.css'])
  })

  it('knows when scripts create the page', () => {
    const script = '<script type="module" src="a.js"></script>'
    expect(readPage(html('<div id="app">Loading</div>', script)).empty).toBe(true)
    expect(readPage(html('<div id="app">Loading</div>')).empty).toBe(false)
    expect(readPage(html('<img src="a.png">', script)).empty).toBe(false)
    expect(readPage(html(`<p>${'word '.repeat(40)}</p>`, script)).empty).toBe(false)
  })
})

describe('readStyles', () => {
  it('only counts images for elements and screens that exist', () => {
    const css = `.a{background:url(old.webp);background:image-set(url(a.avif) type("image/avif"),url(a.webp) type("image/webp"))}
      .b{background:url(b.png)}.a:hover{background:url(hover.png)}section{background:url(section.png)}
      @media (max-width:500px){.a{background:url(phone.png)}}@media (min-width:500px){p.a::before{content:url(c.svg)}}
      @supports (display:grid){@layer x{body{mask:url("d})e.svg")}}}.a:not(.b){cursor:url(e.cur),auto}
      .a{&.b{background:url(nested.png)}}/* .a{background:url(comment.png)} */`
    expect(styled(css).toSorted()).toEqual(['a.avif', 'c.svg', 'd})e.svg', 'e.cur'])
  })

  it('does not take attributes for classes', () => {
    expect(styled('a[href$=".pdf"]{background:url(a.svg)}', '<a href="b.pdf">B</a>')).toEqual(['a.svg'])
    const themes = `:root[data-theme=dark] a{background:url(dark.svg)}[data-theme="LIGHT" i] b{background:url(light.svg)}
      a:not([data-x]){cursor:url(c.cur),auto}[data-y] a{mask:url(y.svg)}`
    expect(styled(themes, '<div data-theme="light"><a>A</a><b>B</b></div>')).toEqual(['light.svg', 'c.cur'])
  })

  it('takes the last value for an element', () => {
    expect(styled('.a{background-image:url(1.png)}@media screen{.a{background:url(2.png)}}')).toEqual([
      '2.png',
    ])
    expect(styled('.a{background:url(1.png)}.a{background:none}')).toEqual([])
  })

  it('reads escaped names, as Tailwind CSS writes them', () => {
    const css = String.raw`.md\:bg-\[url\(\'x\'\)\]{background:url(a.png)}.\32xl\:b{background:url(b.png)}.md\:c{background:url(c.png)}`
    expect(styled(css, `<p class="md:bg-[url('x')] 2xl:b">Text</p>`)).toEqual(['a.png', 'b.png'])
  })

  it('only counts fonts that the page uses', () => {
    const face = (family: string, url: string, more = ''): string =>
      `@font-face{font-family:${family};src:url(${url}.eot) format("embedded-opentype"),url(${url}.woff2) format("woff2");${more}}`
    const css = [
      face('Text', 'latin', 'unicode-range:U+0-FF'),
      face('Text', 'turkish', 'unicode-range:U+11E-131'),
      face('Text', 'greek', 'unicode-range:U+3??'),
      face('Text', 'slanted', 'unicode-range:U+0-FF;font-style:italic'),
      face('"My Code"', 'code'),
      face('Second', 'second'),
      ':root{--text:Text,Second,sans-serif}body{font-family:var(--text)}code{font:14px/1.5 "My Code",monospace}',
    ].join('')
    expect(styled(css, '<p>Text</p>')).toEqual(['latin.woff2'])
    expect(styled(css, '<p>değil</p>')).toEqual(['latin.woff2', 'turkish.woff2'])
    expect(new Set(styled(css, '<em>Text</em>'))).toEqual(new Set(['latin.woff2', 'slanted.woff2']))
    expect(styled(css, '<code>x</code>')).toContain('code.woff2')
    // The first font has no Cyrillic letters, so browsers look for them in the second one.
    expect(styled(css, '<p>Привет</p>')).toContain('second.woff2')
  })

  it('finds the family in every form of `font`', () => {
    const face = '@font-face{font-family:T;src:url(t)}:root{--s:1rem;--l:1.5;--f:T,sans-serif}'
    for (const font of [
      '12px T',
      'italic 700 12px/1.5 T,serif',
      '1rem/calc(1px + (2px)) T',
      'var(--s)/var(--l)var(--f)',
      '700 var(--s)/var(--l) var(--f)',
      'var(--s) var(--f),serif',
      '12px/var(--l)"T"',
      '12px/1.5 var(--f)',
    ]) {
      expect([font, styled(`${face}p{font:${font}}`, '<p>Text</p>')]).toEqual([font, ['t']])
    }
    expect(styled(`${face}p{font:var(--s)/var(--l)var(--other),serif}`, '<p>Text</p>')).toEqual([])
  })

  it('takes the weight that browsers take', () => {
    const css = `${[300, 500, 700, 900].map((weight) => `@font-face{font-family:T;font-weight:${weight};src:url(${weight})}`).join('')}body{font-family:T}`
    expect(styled(css, '<p>Text</p>')).toEqual(['500'])
    expect(styled(css, '<b>Text</b>')).toEqual(['500', '700'])
    expect(styled(`${css}p{font-weight:200}`, '<p>Text</p>')).toEqual(['500', '300'])
  })

  it('only takes slanted fonts in weights that are slanted', () => {
    const face = (weight: number, style: string): string =>
      `@font-face{font-family:T;font-weight:${weight};font-style:${style};src:url(${style}-${weight})}`
    const css = `${[400, 700].flatMap((weight) => [face(weight, 'normal'), face(weight, 'italic')]).join('')}body{font-family:T}`
    expect(styled(css, '<h1>A</h1><em>B</em>')).toEqual(['normal-400', 'normal-700', 'italic-400'])
    expect(styled(`${css}p{font-weight:700;font-style:italic}`, '<p>B</p>')).toEqual([
      'normal-400',
      'normal-700',
      'italic-700',
    ])
  })

  it('counts every rule when scripts create the page', () => {
    const script = '<script src="a.js"></script>'
    expect(styled('.x{background:url(a.png)}.x:hover{background:url(b.png)}', '', script)).toEqual(['a.png'])
  })
})

describe('what only a scan needs', () => {
  it('knows how wide images are, and what loads later', () => {
    const page = readPage(
      `<!doctype html><html lang="tr"><head><base href="/sub/"></head><body>
       <img src="a.png" width="300"><img src="b.png" srcset="b.png 480w, b2.png 800w" sizes="400px" width="9">
       <img src="c.png"><img src="d.png" width="100"><img src="d.png" width="200"><img src="e.png" width="50"><img src="e.png">
       <img src="f.png" loading="lazy" sizes="auto" width="70"><video src="g.mp4" controls></video><audio src="h.webm"></audio></body></html>`,
    )
    expect(Object.fromEntries(page.widths)).toEqual({
      'a.png': 300,
      'b2.png': 400,
      'c.png': undefined,
      'd.png': 200,
      'e.png': undefined,
      'f.png': 70,
    })
    expect([...page.later]).toEqual(['f.png', 'g.mp4', 'h.webm'])
    expect([...page.sounds]).toEqual(['h.webm'])
    expect([page.base, page.language]).toEqual(['/sub/', 'tr'])
  })

  it('finds the stylesheets that a stylesheet imports', () => {
    const css = `@charset "utf-8";/* @import "no.css"; */@layer a, b;@import "a.css";@import url(b.css) print;
      @import url("c;d.css") layer(x) supports(display: grid) screen and (min-width: 1px);@import 'e.css' layer;
      .a{color:red}@import "late.css";`
    expect(importsOf(css)).toEqual(['a.css', 'c;d.css', 'e.css'])
  })
})
