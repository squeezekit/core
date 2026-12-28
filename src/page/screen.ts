import { urlsIn } from '../css.ts'

/**
 * The visitor that pages are measured for: a new one with a current browser, on a laptop with a
 * sharp screen. Phones load the same files or smaller ones.
 */
export const SCREEN: { width: number; height: number; density: number } = {
  width: 1440,
  height: 900,
  density: 2,
}

/** Formats of images, videos and sounds that current browsers show. */
const KNOWN_TYPE =
  /^(?:image\/(?:avif|webp|png|jpe?g|gif|svg\+xml)|(?:video|audio)\/(?:mp4|webm|mpeg|ogg))\b/i

export const isKnownType = (type: string | undefined): boolean =>
  !type || !/^(?:image|video|audio)\//i.test(type) || KNOWN_TYPE.test(type)

/** Splits at commas that are not inside parentheses. */
export function splitList(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i <= list.length; i++) {
    if (list[i] === '(') depth++
    else if (list[i] === ')') depth--
    else if (i === list.length || (list[i] === ',' && depth === 0)) {
      parts.push(list.slice(start, i).trim())
      start = i + 1
    }
  }
  return parts.filter(Boolean)
}

/** A length in pixels on the screen above, without an answer for `calc()` and others. */
function pixels(length: string): number | undefined {
  const [, amount, unit = ''] = /^\s*([\d.]+)(px|vw|vh|r?em)?\s*$/i.exec(length) ?? []
  if (!amount || (!unit && Number(amount) !== 0)) return undefined
  const units = { px: 1, em: 16, rem: 16, vw: SCREEN.width / 100, vh: SCREEN.height / 100, '': 0 }
  return Number(amount) * units[unit.toLowerCase() as keyof typeof units]
}

/** What media queries ask for most of the time, with the answers of a laptop. */
const FEATURES: Record<string, string> = {
  orientation: 'landscape',
  hover: 'hover',
  'any-hover': 'hover',
  pointer: 'fine',
  'any-pointer': 'fine',
  'prefers-color-scheme': 'light',
  'prefers-reduced-motion': 'no-preference',
  'prefers-reduced-data': 'no-preference',
  'prefers-contrast': 'no-preference',
}

const sizeOf = (name: string): number => (name.toLowerCase() === 'width' ? SCREEN.width : SCREEN.height)

function matchesFeature(text: string): boolean {
  const [, limit, side, length = ''] = /^(min|max)-(width|height)\s*:(.+)$/i.exec(text) ?? []
  if (limit) {
    const value = pixels(length)
    if (value === undefined) return false
    return limit.toLowerCase() === 'min' ? sizeOf(side!) >= value : sizeOf(side!) <= value
  }
  const [, density = ''] =
    /^(?:min-resolution|-webkit-min-device-pixel-ratio)\s*:\s*([\d.]+)/i.exec(text) ?? []
  if (density) return SCREEN.density * (/dpi$/i.test(text) ? 96 : 1) >= Number(density)
  // `width >= 600px`, `600px <= width` and `600px <= width < 900px`.
  const [, before, first, name, second, after] =
    /^(?:(.+?)\s*([<>]=?)\s*)?(width|height)(?:\s*([<>]=?)\s*(.+))?$/i.exec(text) ?? []
  if (name) {
    const compare = (a: number | undefined, sign: string, b: number | undefined): boolean => {
      if (a === undefined || b === undefined) return false
      return a === b ? sign.length === 2 : a < b === sign.startsWith('<')
    }
    const own = sizeOf(name)
    return (
      (!first || compare(pixels(before!), first, own)) && (!second || compare(own, second, pixels(after!)))
    )
  }
  const [feature = '', value] = text.toLowerCase().split(/\s*:\s*/)
  const answer = FEATURES[feature]
  return answer !== undefined && (value === undefined || value === answer)
}

/** Whether a media query fits the screen. Parts that this does not know do not fit. */
export const matchesMedia = (query: string): boolean =>
  splitList(query).some((part) => {
    const [, not, rest = ''] = /^(not\s+)?(.*)$/is.exec(part)!
    const fits = rest.split(/\band\b/i).every((piece) => {
      const text = piece.trim()
      const inside = /^\((.*)\)$/s.exec(text)?.[1]
      return inside === undefined ? /^(?:only\s+)?(?:screen|all)$/i.test(text) : matchesFeature(inside.trim())
    })
    return fits !== Boolean(not)
  })

/** How wide an image is on the screen, from its `sizes` attribute. */
export function shownWidth(sizes: string | undefined): number {
  for (const part of splitList(sizes ?? '')) {
    const [, media, length = ''] = /^(\(.*\)\s+)?(\S+)$/s.exec(part) ?? []
    if (length === 'auto' || (media && !matchesMedia(media.trim()))) continue
    return pixels(length) ?? SCREEN.width
  }
  return SCREEN.width
}

interface Candidate {
  url: string
  density: number
}

/** The smallest file that is sharp enough on the screen. */
function sharpEnough(candidates: Candidate[]): string | undefined {
  const sorted = candidates.toSorted((a, b) => a.density - b.density)
  // Widths are rounded, so a file can be a pixel too small.
  return (sorted.find(({ density }) => density >= SCREEN.density - 0.01) ?? sorted.at(-1))?.url
}

/** The file that a browser chooses from a `srcset`. */
export function chooseImage(srcset: string, sizes: string | undefined): string | undefined {
  const width = shownWidth(sizes)
  return sharpEnough(
    Array.from(srcset.matchAll(/([^\s,]\S*[^\s,])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g), (match) => {
      const [, url, amount, unit] = match
      return { url: url!, density: amount ? Number(amount) / (unit === 'w' ? width : 1) : 1 }
    }),
  )
}

/** The URL that a browser chooses from an `image-set()`: the first type it knows. */
function chooseFromSet(set: string): string | undefined {
  let chosen: string | undefined
  const candidates: Candidate[] = []
  for (const part of splitList(set)) {
    const type = /\btype\(\s*["']?([^"')]+)/i.exec(part)?.[1] ?? ''
    const url = urlsIn(part)[0] ?? /^\s*["']([^"']+)/.exec(part)?.[1]
    if (!url || !isKnownType(type) || type !== (chosen ??= type)) continue
    const [, amount, unit = ''] = /\s([\d.]+)(x|dppx|dpi)\b/i.exec(part) ?? []
    candidates.push({ url, density: Number(amount ?? 1) / (unit.toLowerCase() === 'dpi' ? 96 : 1) })
  }
  return sharpEnough(candidates)
}

/** `image-set()` with functions in it. Names in strings and after a backslash can have parentheses. */
const IMAGE_SET =
  /(?:-webkit-)?image-set\(((?:"[^"]*"|'[^']*'|\\.|[^()"'\\]|\((?:"[^"]*"|'[^']*'|\\.|[^()"'\\])*\))*)\)/gi

/** The URLs that a browser loads for the value of a CSS property. */
export const loadedUrls = (value: string): string[] =>
  urlsIn(
    value.replace(IMAGE_SET, (_, set: string) => {
      const url = chooseFromSet(set)
      return url ? `url("${url}")` : ''
    }),
  )
