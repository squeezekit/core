import sharp from 'sharp'
import { describe, expect, it } from 'vite-plus/test'
import {
  GOAL,
  decodeTexture,
  encodeTexture,
  fitTexture,
  inspectTexture,
  keepDetails,
  similarity,
  sizeOfTexture,
  toPlanes,
  type Pixels,
} from '../src/textures.ts'

const size = { width: 128, height: 128 }

/** Draws a texture. Its values look random enough to be hard for an encoder. */
async function draw(pixel: (x: number, y: number) => number[], format: 'png' | 'jpeg' = 'png') {
  const rows = Array.from({ length: size.height }, (_, y) =>
    Array.from({ length: size.width }, (__, x) => pixel(x, y)),
  ).flat()
  const image = sharp(Uint8Array.from(rows.flat()), { raw: { ...size, channels: rows[0]!.length as 3 | 4 } })
  return image[format]().toBuffer()
}
const wave = (x: number, y: number): number => Math.round(127 + 120 * Math.sin(x / 5 + (x * y) / 90))
const rock = (x: number, y: number): number[] => [wave(x, y), 255 - wave(y, x), wave(x + 9, y)]
/** Soft colors with fine grain, like a photo. */
const photo = (): Promise<Buffer> => {
  let seed = 7
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5
  return draw((x, y) => {
    const light = 90 + 50 * Math.sin(x / 19) * Math.cos(y / 23) + (random() + random()) * 26
    return [light + 30, light + x / 8, light + y / 6].map((value) => Math.max(0, Math.min(255, value)))
  })
}
const glass = (x: number, y: number): number[] => [250, 40, 40, x < 64 ? 0 : 60 + y]

const pixels = async (file: Uint8Array): Promise<Buffer> => sharp(file).ensureAlpha().raw().toBuffer()
const request = { size, settings: { quality: 80, effort: 2 } }

describe('inspectTexture', () => {
  it('knows size, format and loss', async () => {
    expect(await inspectTexture(await draw(rock))).toEqual({
      format: 'png',
      ...size,
      transparent: false,
      lossy: false,
      turned: false,
      animated: false,
      bits: 8,
      profile: false,
    })
    expect(await inspectTexture(await draw(rock, 'jpeg'))).toMatchObject({ format: 'jpeg', lossy: true })
    expect(await inspectTexture(await draw(glass))).toMatchObject({ transparent: true })
    const turned = await sharp(await draw(rock, 'jpeg'))
      .withMetadata({ orientation: 6 })
      .toBuffer()
    expect(await inspectTexture(turned)).toMatchObject({ turned: true })
    expect(await inspectTexture(Buffer.from('no image'))).toBeUndefined()
  })

  it('sees color profiles, 16 bits and animations', async () => {
    const image = sharp(await draw(rock))
    const srgb = await image.clone().withIccProfile('srgb').png().toBuffer()
    const p3 = await image.clone().withIccProfile('p3').png().toBuffer()
    expect(await inspectTexture(srgb)).toMatchObject({ profile: false })
    expect(await inspectTexture(p3)).toMatchObject({ profile: true })
    const height = await image.clone().greyscale().toColourspace('grey16').png().toBuffer()
    expect(await inspectTexture(height)).toMatchObject({ bits: 16 })
    const frames = Buffer.concat([await pixels(await draw(rock)), await pixels(await draw(glass))])
    const film = sharp(frames, { raw: { width: 128, height: 256, channels: 4, pageHeight: 128 } })
    expect(await inspectTexture(await film.webp().toBuffer())).toMatchObject({ animated: true })
  })

  it('reads the size', async () => {
    expect(await sizeOfTexture(await draw(rock))).toEqual(size)
    expect(await sizeOfTexture(Buffer.from('no image'))).toBeUndefined()
  })

  it('does not call an opaque image with an alpha channel transparent', async () => {
    const image = await draw((x, y) => [...rock(x, y), 255])
    expect(await inspectTexture(image)).toMatchObject({ transparent: false })
  })

  it('tells lossy and lossless WebP apart', async () => {
    const image = sharp(await draw(rock))
    expect(await inspectTexture(await image.clone().webp().toBuffer())).toMatchObject({ lossy: true })
    const exact = await image.clone().webp({ lossless: true }).toBuffer()
    expect(await inspectTexture(exact)).toMatchObject({ lossy: false })
  })
})

describe('fitTexture', () => {
  it.each([
    [[4096, 2048], 2048, 1, [2048, 1024]],
    [[1000, 500], 2048, 1, [1000, 500]],
    [[4096, 4096], false, 1, [4096, 4096]],
    [[1022, 3], 2048, 4, [1024, 4]],
    [[3000, 1001], 2048, 4, [2048, 684]],
  ] as const)('%j with %j and %j', ([width, height], maxSize, step, [w, h]) =>
    expect(fitTexture({ width, height }, maxSize, step)).toEqual({ width: w, height: h }),
  )
})

describe('encodeTexture', () => {
  it.each(['webp', 'avif'] as const)('makes colors smaller as %s', async (format) => {
    const input = await draw(rock)
    const file = await encodeTexture({ ...request, input, format, kind: 'color' })
    expect(file.length).toBeLessThan(input.length)
    expect(await inspectTexture(file)).toMatchObject({ ...size, format })
  })

  it.each(['webp', 'avif'] as const)('keeps every number of data as %s', async (format) => {
    const input = await draw(rock)
    const file = await encodeTexture({ ...request, input, format, kind: 'data' })
    expect((await pixels(file)).equals(await pixels(input))).toBe(true)
  })

  it('writes data from a JPEG as JPEG', async () => {
    const input = await draw(rock, 'jpeg')
    const small = { width: 64, height: 64 }
    const file = await encodeTexture({ input, format: 'jpeg', kind: 'data', size: small, settings: {} })
    expect(await inspectTexture(file)).toMatchObject({ format: 'jpeg', ...small })
    expect(file.length).toBeLessThan(input.length)
  })

  it('ignores color profiles, as engines do', async () => {
    const input = await sharp(await draw(rock))
      .withIccProfile('p3')
      .png()
      .toBuffer()
    const raw = await sharp(input, { ignoreIcc: true }).ensureAlpha().raw().toBuffer()
    const file = await encodeTexture({ ...request, input, format: 'webp', kind: 'data' })
    expect((await pixels(file)).equals(raw)).toBe(true)
  })

  it('keeps the colors of transparent pixels, also in another size', async () => {
    const input = await draw(glass)
    for (const side of [128, 64]) {
      const file = await encodeTexture({
        ...request,
        input,
        format: 'webp',
        kind: 'color',
        size: { width: side, height: side },
      })
      const [r, g, b, a] = await pixels(file)
      expect(a).toBe(0)
      expect(Math.abs(r! - 250)).toBeLessThan(12)
      expect(Math.abs(g! - 40) + Math.abs(b! - 40)).toBeLessThan(24)
    }
  })

  it('raises the quality for a texture that would lose details, unless the user chose it', async () => {
    let seed = 1
    const noise = await draw(() =>
      [0, 1, 2].map(() => {
        seed = (seed * 48271) % 2147483647
        return seed % 256
      }),
    )
    const settings = { quality: 5, effort: 2 }
    const chosen = await encodeTexture({
      ...request,
      input: noise,
      format: 'webp',
      kind: 'color',
      settings,
      chosen: ['quality', 'lossless', 'nearLossless'],
    })
    const kept = await encodeTexture({ ...request, input: noise, format: 'webp', kind: 'color', settings })
    expect(kept.length).toBeGreaterThan(chosen.length)
  })

  it('gives the same bytes each time', async () => {
    const input = await draw(rock)
    const [a, b] = await Promise.all(
      [1, 2].map(() => encodeTexture({ ...request, input, format: 'avif', kind: 'color' })),
    )
    expect(Buffer.from(a!).equals(b!)).toBe(true)
  })
})

it('decodes a texture in another size', async () => {
  const decoded = await decodeTexture(await draw(glass), { width: 32, height: 64 }, true)
  expect(decoded).toMatchObject({ width: 32, height: 64, channels: 4 })
  expect(Array.from(decoded.data.slice(0, 4))).toEqual([250, 40, 40, 0])
})

const planesOf = async (file: Buffer) => {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true })
  return toPlanes({ data, ...info })
}

describe('similarity', () => {
  it('is 1 for the same image and lower the worse a copy is', async () => {
    const source = await photo()
    const reference = await planesOf(source)
    const score = async (quality: number) =>
      similarity(reference, await planesOf(await sharp(source).webp({ quality }).toBuffer()))
    expect(similarity(reference, reference)).toBe(1)
    const [good, medium, bad] = [await score(95), await score(60), await score(5)]
    expect(good).toBeLessThan(1)
    expect(good).toBeGreaterThan(medium)
    expect(medium).toBeGreaterThan(bad)
  })

  it('ignores the color of transparent pixels, but not the transparency', () => {
    const image = (red: number, alpha: number): Pixels => ({
      data: new Uint8Array(32 * 32 * 4).map((_, i) => [red, 0, 0, alpha][i % 4]!),
      width: 32,
      height: 32,
      channels: 4,
    })
    expect(similarity(toPlanes(image(0, 0)), toPlanes(image(255, 0)))).toBe(1)
    expect(similarity(toPlanes(image(0, 0)), toPlanes(image(0, 255)))).toBeLessThan(0.9)
  })
})

it('raises the quality only as far as needed', async () => {
  const source = await photo()
  const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true })
  const decode = async (file: Buffer): Promise<Pixels> => {
    const result = await sharp(file).raw().toBuffer({ resolveWithObject: true })
    return { data: result.data, ...result.info }
  }
  const write = (settings: object) => sharp(source).webp(settings).toBuffer()
  const score = async (file: Buffer) => similarity(await planesOf(source), await planesOf(file))
  const kept = await keepDetails({
    format: 'webp',
    settings: { quality: 5 },
    fixed: new Set(),
    lossy: true,
    original: { data, ...info },
    encode: write,
    decode,
  })
  expect(await score(await write({ quality: 5 }))).toBeLessThan(GOAL)
  expect(await score(kept.file)).toBeGreaterThanOrEqual(GOAL)
  expect(await score(await write({ quality: kept.quality - 8 }))).toBeLessThan(GOAL)
})
