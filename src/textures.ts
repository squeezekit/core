import sharp, { type Sharp } from 'sharp'
import { keepDetails, type Settings } from './quality.ts'
import type { Pixels } from './similarity.ts'

export * from './quality.ts'
export * from './similarity.ts'

/**
 * - `color` is what people see, such as a painted surface.
 * - `data` are numbers for a shader, such as normals, roughness or a mask. Each channel has
 *   its own meaning, so they are never changed by a lossy format.
 */
export type TextureKind = 'color' | 'data'

export interface TextureInfo {
  format: string
  width: number
  height: number
  /** Some pixels are not opaque. */
  transparent: boolean
  /** A JPEG, AVIF or lossy WebP file. It is much smaller than a file without any loss. */
  lossy: boolean
  /** The file has an orientation. Engines treat it in different ways, so it should stay as it is. */
  turned: boolean
  /** The file has several pictures. */
  animated: boolean
  /** How many bits each number has. */
  bits: number
  /** The file has a color profile other than sRGB. Some engines use it, and others do not. */
  profile: boolean
}

export interface Size {
  width: number
  height: number
}

export interface TextureRequest {
  input: Uint8Array
  /** JPEG is for data that comes from a JPEG and gets smaller. Without any loss, it would grow. */
  format: 'webp' | 'avif' | 'jpeg'
  kind: TextureKind
  size: Size
  /** Settings of sharp for the format. */
  settings: Settings
  /** Names of settings that must not change, because the user chose them. */
  chosen?: Iterable<string>
}

/** The bytes of an AVIF depend on the number of threads, so it is the same on every computer. */
const THREADS = 4

/** Larger textures are compared at a smaller size. */
const COMPARED_PIXELS = 8_000_000

/** Identifies the tools that write textures. */
export const TEXTURE_TOOLS: string = `sharp ${sharp.versions.sharp}`

/** WebP can be lossless. That is written in the name of the part with the pixels. */
function isLossyWebp(input: Uint8Array): boolean {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('latin1', offset, offset + 4)
    if (type === 'VP8 ') return true
    if (type === 'VP8L') return false
    const size = bytes.readUInt32LE(offset + 4)
    offset += 8 + size + (size % 2)
  }
  return false
}

/**
 * Engines tell browsers to ignore color profiles, because a texture is only numbers.
 * sharp would apply them.
 */
const open = (input: Uint8Array): Sharp => sharp(input, { ignoreIcc: true, limitInputPixels: false })

/** Profiles have a name, with one or two bytes for each letter. Images without a profile are sRGB. */
const isSrgb = (profile: Buffer | undefined): boolean =>
  !profile || profile.includes('sRGB') || profile.includes('s\0R\0G\0B')

const BITS: Record<string, number> = { uchar: 8, char: 8, ushort: 16, short: 16 }

/** Only reads the start of a file, so this is fast. Returns nothing for a file that sharp cannot read. */
export async function sizeOfTexture(input: Uint8Array): Promise<Size | undefined> {
  const meta = await open(input)
    .metadata()
    .catch(() => undefined)
  return meta && { width: meta.width, height: meta.height }
}

/** Returns nothing for a file that sharp cannot read. */
export async function inspectTexture(input: Uint8Array): Promise<TextureInfo | undefined> {
  const meta = await open(input)
    .metadata()
    .catch(() => undefined)
  if (!meta) return undefined
  const format = (meta.format as string) === 'heif' ? 'avif' : (meta.format as string)
  return {
    format,
    width: meta.width,
    height: meta.height,
    transparent: meta.hasAlpha && !(await open(input).stats()).isOpaque,
    lossy: format === 'jpeg' || format === 'avif' || (format === 'webp' && isLossyWebp(input)),
    turned: (meta.orientation ?? 1) !== 1,
    animated: (meta.pages ?? 1) > 1,
    bits: BITS[meta.depth] ?? 32,
    profile: !isSrgb(meta.icc),
  }
}

/**
 * The size of a texture when its longer side may have `maxSize` pixels. With `step`,
 * both sides are a multiple of it, as compressed textures need it.
 */
export function fitTexture({ width, height }: Size, maxSize: number | false, step = 1): Size {
  const scale = maxSize ? Math.min(1, maxSize / Math.max(width, height)) : 1
  const side = (length: number): number => Math.max(step, Math.round((length * scale) / step) * step)
  return { width: side(width), height: side(height) }
}

/**
 * Reads a texture in some size. sharp mixes the colors of transparent pixels into black when it
 * changes the size, and that would show up as a dark edge. So colors and opacity are resized alone.
 */
async function resized(input: Uint8Array, size: Size, transparent: boolean): Promise<Sharp> {
  const image = open(input).toColourspace('srgb')
  const { width, height } = await image.metadata()
  if (!transparent) image.removeAlpha()
  if (width === size.width && height === size.height) return image
  const change = (part: Sharp): Sharp => part.resize({ ...size, fit: 'fill' })
  if (!transparent) return change(image)
  // sharp removes the opacity after it changes the size, so both need a step of their own.
  const part = async (only: Sharp): Promise<Sharp> => {
    const { data, info } = await only.raw().toBuffer({ resolveWithObject: true })
    return change(sharp(data, { raw: info }))
  }
  const [colors, opacity] = await Promise.all([
    part(image.clone().removeAlpha()),
    part(image.clone().extractChannel('alpha')),
  ])
  const { data, info } = await colors.raw().toBuffer({ resolveWithObject: true })
  const alpha = await opacity.extractChannel(0).raw().toBuffer()
  return sharp(data, { raw: info }).joinChannel(alpha, { raw: { ...size, channels: 1 } })
}

/** The pixels of a texture with red, green, blue and opacity. */
export async function decodeTexture(input: Uint8Array, size: Size, transparent: boolean): Promise<Pixels> {
  const image = sharp(await (await resized(input, size, transparent)).png({ compressionLevel: 1 }).toBuffer())
  const { data, info } = await image
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}

/**
 * Writes a texture. For colors, the quality is as high as it has to be to keep
 * the details. Data stays exactly the same, except as JPEG. Colors of transparent pixels stay too, because
 * engines mix them with their neighbors.
 */
export async function encodeTexture(request: TextureRequest): Promise<Uint8Array> {
  const { input, format, kind, size } = request
  const info = await inspectTexture(input)
  if (!info) throw new Error('unknown texture format')
  const prepared = await (
    await resized(input, size, info.transparent)
  )
    .png({ compressionLevel: 1 })
    .toBuffer()
  const write = (settings: Settings): Promise<Buffer> => {
    // This counts for the whole process, so another tool may have changed it.
    sharp.concurrency(THREADS)
    return sharp(prepared)
      [format]({ ...settings, ...(format === 'webp' ? { exact: true } : {}) })
      .toBuffer()
  }
  if (kind === 'data') {
    return write(
      format === 'jpeg'
        ? { quality: 92, chromaSubsampling: '4:4:4', ...request.settings }
        : { ...request.settings, lossless: true },
    )
  }

  let shrink = 1
  while ((size.width * size.height) / shrink ** 2 > COMPARED_PIXELS) shrink *= 2
  const decode = async (file: Uint8Array): Promise<Pixels> => {
    const flat = sharp(file).toColourspace('srgb')
    if (shrink > 1) flat.resize(Math.ceil(size.width / shrink))
    const { data, info: result } = await (info.transparent ? flat.ensureAlpha() : flat.removeAlpha())
      .raw()
      .toBuffer({ resolveWithObject: true })
    return { data, width: result.width, height: result.height, channels: result.channels }
  }
  const { file } = await keepDetails({
    format,
    settings: request.settings,
    fixed: new Set(request.chosen),
    original: await decode(prepared),
    lossy: info.lossy,
    encode: write,
    decode,
  })
  return file
}
