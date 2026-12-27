import { existsSync } from 'node:fs'
import path from 'node:path'
import { parseSync } from 'vite'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import {
  changeComponent,
  changeHtml,
  compilerLoader,
  find,
  type ChangeElement,
  type FoundElement,
} from '../src/markup/index.ts'
import { folder } from './helpers.ts'

let root: string
let found: FoundElement[]

beforeAll(async () => {
  root = await folder({ 'src/a.mp3': 'a', 'src/b.mp3': 'b', 'public/c.mp3': 'c' })
})

const types = { pattern: /\.mp3$/, name: 'MP3' }

/** Points `src` to a file in a cache, and puts a `<source>` into elements without children. */
const change: ChangeElement = async (element, dialect, output) => {
  found.push(element)
  const { tag, children, dynamic } = element
  const src = find(tag, 'src')
  if (!src || dynamic || children.length > 0) return
  const resolved = src.file ? { file: src.file } : await dialect.resolve(src.value ?? '')
  if (!('file' in resolved)) return
  const target = path.join(root, 'cache/0123456789abcdef', path.basename(resolved.file))
  if (dialect.accepts(tag.name, 'src')) output.update(src.start, src.end, dialect.file('src', target))
  else {
    output.remove(src.start, src.end)
    const source = `<source ${dialect.file('src', target)} ${dialect.attribute('type', 'a"b')}>`
    if (tag.selfClosing) output.update(tag.openEnd - 2, tag.openEnd, `>${source}</${tag.name}>`)
    else output.appendLeft(tag.openEnd, source)
  }
}

const config = (): { root: string; publicDir: string; resolve: { alias: [] } } => ({
  root,
  publicDir: path.join(root, 'public'),
  resolve: { alias: [] },
})

const html = (code: string): Promise<string> => {
  found = []
  const id = path.join(root, 'index.html')
  return changeHtml({ code, id, elements: ['audio'], types, config: config(), change })
}

const component = async (code: string, name: string): Promise<string | undefined> => {
  found = []
  const result = await changeComponent({
    code,
    id: path.join(root, 'src', name),
    elements: ['audio'],
    types,
    config: config(),
    change,
    parse: parseSync,
    compiler: compilerLoader(path.join(import.meta.dirname, '..')),
    resolveId: async (url) => {
      const file = path.resolve(root, 'src', url)
      return existsSync(file) ? file : undefined
    },
    shorten: () => '0123456789abcdef/x.mp3',
  })
  return result?.toString().replaceAll(root.replaceAll(path.sep, '/'), '')
}

describe('HTML', () => {
  it('points to other files, and changes nothing else', async () => {
    expect(await html('<p>ş</p><audio controls src="/c.mp3">No sound</audio>')).toBe(
      '<p>ş</p><audio controls src="./cache/0123456789abcdef/c.mp3?no-inline">No sound</audio>',
    )
  })

  it('finds elements in templates and noscript, with their children', async () => {
    await html(
      '<template><audio loop><source src="src/a.mp3"><source src="x.ogg"></audio></template><noscript><audio src="q.mp3"></audio></noscript>',
    )
    expect(found.map(({ children }) => children.length)).toEqual([2, 0])
    expect(found[0]!.children.map((child) => find(child, 'src')?.value)).toEqual(['src/a.mp3', 'x.ogg'])
  })

  it('knows where the start tag ends', async () => {
    const code = '<audio title="a > b" src="none.mp3">text</audio>'
    expect(await html(code)).toBe(code)
    expect(code.slice(found[0]!.tag.openEnd)).toBe('text</audio>')
  })

  it('leaves files without such elements alone', async () => {
    expect(await html('<audiobook src="/c.mp3">')).toBe('<audiobook src="/c.mp3">')
    expect(found).toEqual([])
  })
})

describe('JSX', () => {
  it('imports the new files, and removes imports that are not used any more', async () => {
    const code = `'use client'\nimport a from './a.mp3'\nimport b from './b.mp3'\nconsole.log(b)\nexport const A = () => <><audio src={a} /><audio src={b} loop /></>`
    expect(await component(code, 'A.tsx')).toBe(
      `'use client'\nimport __file0_0 from "/cache/0123456789abcdef/a.mp3?url&no-inline";\n` +
        `import __file1_0 from "/cache/0123456789abcdef/b.mp3?url&no-inline";\n` +
        `\nimport b from './b.mp3'\nconsole.log(b)\nexport const A = () => <><audio src={__file0_0} /><audio src={__file1_0} loop /></>`,
    )
  })

  it('does not mix up a parameter with an import', async () => {
    const code = `import a from './a.mp3'\nexport const A = ({ a }) => <audio src={a} />`
    expect(await component(code, 'A.jsx')).toBeUndefined()
    expect(find(found[0]!.tag, 'src')).toMatchObject({ value: undefined, file: undefined })
  })

  it('sees spreads, conditions and components', async () => {
    await component(
      `export const A = (p) => <><audio src="/c.mp3" {...p}>{/* x */} text</audio><audio>{p.x && <source src="/c.mp3" />}</audio><audio><Source /></audio></>`,
      'A.jsx',
    )
    expect(found.map(({ dynamic }) => dynamic)).toEqual([false, true, true])
    expect(found[0]!.tag.spread).toBeGreaterThan(find(found[0]!.tag, 'src')!.start)
  })

  it('leaves files with syntax errors to others', async () => {
    expect(await component('const A = <audio src="/c.mp3"', 'A.jsx')).toBeUndefined()
  })
})

describe('Vue', () => {
  it('uses a source, because Vue does not import the file of an audio element', async () => {
    const code = `<template><audio src="/c.mp3" loop /><audio v-if="x" src="/c.mp3">text</audio></template>`
    const source = '<source src="./0123456789abcdef/x.mp3?no-inline" type="a&quot;b">'
    expect(await component(code, 'A.vue')).toBe(
      `<template><audio  loop >${source}</audio><audio v-if="x" >${source}text</audio></template>`,
    )
  })

  it('finds imports, and names that hide them', async () => {
    const code = `<script setup lang="ts">\nimport a from './a.mp3'\n</script>\n<template><audio :src="a"></audio><audio v-for="a in list" :src="a"></audio></template>`
    expect(await component(code, 'A.vue')).toBe(
      `<script setup lang="ts">\n\n</script>\n<template><audio ><source src="./0123456789abcdef/x.mp3?no-inline" type="a&quot;b"></audio><audio v-for="a in list" :src="a"></audio></template>`.replace(
        '\n\n</script>',
        `\nimport a from './a.mp3'\n</script>`,
      ),
    )
  })

  it('sees conditions in children', async () => {
    await component(
      `<template><audio><source v-if="x" src="/c.mp3"></audio><audio><!-- x --><source src="/c.mp3"></audio><audio><slot /></audio></template>`,
      'A.vue',
    )
    expect(found.map(({ dynamic }) => dynamic)).toEqual([true, false, true])
  })
})

describe('Svelte', () => {
  it('adds imports to the script, or a new script', async () => {
    const line = `import __file0_0 from "/cache/0123456789abcdef/c.mp3?url&no-inline";\n`
    expect(await component(`<script>let x = 1</script>\n<audio src="/c.mp3" />`, 'A.svelte')).toBe(
      `<script>\n${line}let x = 1</script>\n<audio src={__file0_0} />`,
    )
    expect(await component(`<audio src="/c.mp3" autoplay></audio>`, 'A.svelte')).toBe(
      `<script>\n${line}</script>\n\n<audio src={__file0_0} autoplay></audio>`,
    )
  })

  it('sees blocks, and names that hide an import', async () => {
    const code = `<script>import a from './a.mp3'</script>{#each list as a}<audio src={a}></audio>{/each}<audio>{#if x}<source src="/c.mp3" />{/if}</audio>`
    expect(await component(code, 'A.svelte')).toBeUndefined()
    expect(found.map(({ dynamic }) => dynamic)).toEqual([false, true])
    expect(find(found[0]!.tag, 'src')?.file).toBeUndefined()
  })
})
