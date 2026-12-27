import { similarity, toPlanes, type Pixels } from './similarity.ts'

/** Part of the key in the cache. Raise it when the same input can give another quality. */
export const QUALITY_VERSION = 1

/** Formats that sharp writes. */
export type ImageFormat = 'avif' | 'webp' | 'jpeg' | 'png' | 'jxl'

export type Settings = Record<string, unknown>

/**
 * How similar a file has to look. Below this, textures such as water, leaves and cloth
 * start to look smooth. Chosen by looking at enlarged parts of faces, landscapes, paintings,
 * drawings, text and noise.
 */
export const GOAL = 0.978
/** A file that is so little better than the goal is good enough. */
const CLOSE = 0.002
/** Higher numbers cost a lot of bytes and show nothing new. */
const MAX_QUALITY = 95
/** For images that do not reach the goal with any quality, such as thin red lines on blue. */
const BACKUP: Partial<Record<ImageFormat, Settings[]>> = {
  avif: [{ lossless: true }],
  webp: [{ lossless: true }],
  jpeg: [{ chromaSubsampling: '4:4:4' }],
  jxl: [{ lossless: true }],
}

export interface Trial {
  format: ImageFormat
  settings: Settings
  /** Names of settings that the user chose. They are not changed. */
  fixed: ReadonlySet<string>
  original: Pixels
  /** The source lost quality before, so a file without any loss would be huge. */
  lossy?: boolean
  encode(settings: Settings): Promise<Buffer>
  decode(file: Buffer): Promise<Pixels>
}

/** A file that looks good enough, and what a search for a smaller one has to know about it. */
export interface Kept {
  file: Buffer
  quality: number
  /** The file to compare with. It is another one when a lossless file is smaller. */
  reference: Buffer
}

/** sharp accepts some names in British and American English. */
const spelling = (name: string): string => name.replace('ization', 'isation').replace('izeScans', 'iseScans')

/** Checks if a setting may be used for an image. What the user chose stays as it is. */
function permission(fixed: ReadonlySet<string>): (changes: Settings) => boolean {
  const names = new Set([...fixed].map(spelling))
  return (changes) => Object.keys(changes).every((name) => !names.has(name))
}

const smallest = <T extends { file: Buffer }>(files: T[]): T | undefined =>
  files.reduce<T | undefined>(
    (best, item) => (best && best.file.length <= item.file.length ? best : item),
    undefined,
  )

/**
 * Encodes an image so that its details stay visible. Most images are fine with the
 * normal quality. For the others, it finds the lowest quality that is good enough.
 * A quality that the user chose is not changed. `draft` are settings that take less time.
 * They find the quality, and are used when they give the smaller file.
 */
export async function keepDetails(trial: Trial, draft?: Settings): Promise<Kept> {
  const { format, settings, encode } = trial
  const quality = Number(settings.quality)
  const allowed = permission(trial.fixed)
  const source = toPlanes(trial.original)
  const score = async (file: Buffer): Promise<number> =>
    similarity(source, toPlanes(await trial.decode(file)))
  const run = async (changes: Settings) => {
    const file = await encode({ ...settings, ...changes })
    return { file, score: await score(file), quality: Number(changes.quality ?? quality) }
  }
  type Result = Awaited<ReturnType<typeof run>>
  const good = (result: Result): boolean => result.score >= GOAL

  // Drawings and screenshots are often smaller without any loss.
  const exact =
    format === 'webp' && !trial.lossy && !settings.lossless && allowed({ lossless: true, nearLossless: true })
  const [lossless, first] = await Promise.all([
    exact ? encode({ ...settings, lossless: true }) : undefined,
    run({ ...draft }),
  ])
  const finish = (result: Result): Kept => ({
    file: lossless && lossless.length < result.file.length ? lossless : result.file,
    quality: result.quality,
    reference: result.file,
  })

  const unchanged = settings.lossless || !(quality > 0) || !allowed({ quality })
  if (unchanged || good(first)) {
    if (!draft) return finish(first)
    const second = await run({})
    return finish(smallest([first, second].filter((result) => unchanged || good(result)))!)
  }

  /** Finds the lowest quality that reaches the goal with some settings. Less effort is enough for that. */
  const raise = async (style: Settings): Promise<Result | undefined> => {
    const attempt = (at: number): Promise<Result> => run({ ...style, ...draft, quality: at })
    let low = first
    let found: Result | undefined
    // Most images only need a little more, so larger steps come later.
    for (let step = 8; !found && low.quality < MAX_QUALITY; step *= 2) {
      const result = await attempt(Math.min(low.quality + step, MAX_QUALITY))
      if (good(result)) found = result
      else low = result
    }
    if (!found) return undefined
    // The look changes evenly between two qualities, so the right one is easy to guess.
    while (found.quality - low.quality > 1 && found.score > GOAL + CLOSE) {
      const part = (GOAL + CLOSE / 2 - low.score) / (found.score - low.score)
      const guess = Math.round(low.quality + part * (found.quality - low.quality))
      const result = await attempt(Math.max(low.quality + 1, Math.min(found.quality - 1, guess)))
      if (good(result)) found = result
      else low = result
    }
    if (!draft) return found
    // More effort changes the look a little, so the right quality can be a bit higher.
    const results = [found]
    for (const step of [0, 2]) {
      const result = await run({ ...style, quality: Math.min(found.quality + step, 100) })
      results.push(result)
      if (good(result) || result.file.length >= found.file.length) break
    }
    return smallest(results.filter(good))
  }

  const raised = await raise({})
  if (raised) return finish(raised)
  const others: Result[] = []
  for (const style of (BACKUP[format] ?? []).filter(allowed)) {
    const result = style.lossless ? await run(style) : await raise(style)
    if (result && good(result)) return finish(result)
    if (result) others.push(result)
  }
  // Nothing reaches the goal, so the best that this format can do has to be enough.
  others.push(await run({ quality: MAX_QUALITY }))
  return finish(others.reduce((best, result) => (result.score > best.score ? result : best)))
}
