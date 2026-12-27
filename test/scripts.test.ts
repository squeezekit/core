import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { importPath, replaceAssetUrls } from '../src/index.ts'

const id = '/site/src/game/main.ts'
const change = async (code: string): Promise<string> => {
  const result = await replaceAssetUrls(code, id, async (url) =>
    url.endsWith('.glb') ? path.join('/site/cache', path.basename(url)) : undefined,
  )
  return result?.code ?? code
}

describe('replaceAssetUrls', () => {
  it.each([
    [
      `load(new URL('./robot.glb', import.meta.url).href)`,
      `load(new URL('../../cache/robot.glb?no-inline', import.meta.url).href)`,
    ],
    [
      'new URL(\n  "../models/a.glb",\n  import.meta.url,\n)',
      'new URL(\n  "../../cache/a.glb?no-inline",\n  import.meta.url,\n)',
    ],
    ['new URL(`./a.glb`, import.meta.url)', 'new URL(`../../cache/a.glb?no-inline`, import.meta.url)'],
  ])('%s', async (code, expected) => expect(await change(code)).toBe(expected))

  it.each([
    'new URL(`./${name}.glb`, import.meta.url)',
    `new URL('./worker.js', import.meta.url)`,
    `new URL('./robot.glb', base)`,
    `new URL(name, import.meta.url)`,
    `myURL('./robot.glb', import.meta.url)`,
  ])('leaves %s alone', async (code) => expect(await change(code)).toBe(code))

  it('changes TypeScript, JSX and several URLs in one file', async () => {
    const code = [
      `const a: string = new URL('./a.glb', import.meta.url).href`,
      `const b = <Model src={new URL('./b.glb', import.meta.url).href} />`,
    ].join('\n')
    const lines: number[] = []
    const result = await replaceAssetUrls(code, `${id}?x`, async (url, line) => {
      lines.push(line)
      return path.join('/site/cache', url)
    })
    expect(lines).toEqual([1, 2])
    expect(result!.code.match(/\.\.\/\.\.\/cache\/[ab]\.glb/g)).toHaveLength(2)
    expect(result!.map.mappings).not.toBe('')
  })

  it('writes paths as Vite reads them, and leaves out those that need escaping', async () => {
    const write = (file: string) =>
      replaceAssetUrls(`new URL('./a.glb', import.meta.url)`, id, async () => file)
    expect((await write('/site/my cache/a.glb'))!.code).toContain(`'../../my cache/a.glb?no-inline'`)
    expect(await write(`/site/bob's cache/a.glb`)).toBeUndefined()
  })
})

it('writes import paths', () => {
  expect(importPath('/site/src', '/site/src/a.glb')).toBe('./a.glb')
  expect(importPath('/site/src', '/site/b/a.glb')).toBe('../b/a.glb')
})
