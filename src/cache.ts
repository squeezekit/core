import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import path from 'node:path'

/** A file that a plugin created. */
export interface Variant {
  file: string
  bytes: number
  /** True when the file was already in the cache before this build. */
  cached: boolean
}

export interface CacheConfig {
  dir: string
  /** How many files this plugin creates at the same time. */
  concurrency?: number | undefined
  /** Replace files that an earlier build left in the cache. */
  refresh?: boolean | undefined
}

/** A short hash that identifies some content. */
export const digest = (...parts: (string | Uint8Array)[]): string => {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part)
  return hash.digest('hex').slice(0, 16)
}

/** ASCII file name without its extension, and without characters that need escaping in URLs. */
export function safeStem(file: string, fallback = 'file'): string {
  const stem = path
    .parse(file)
    .name.replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return stem || fallback
}

export interface Slots {
  limit: number
  active: number
  waiting: (() => void)[]
}

/** Runs a task as soon as one of the slots is free. */
export async function inSlot<T>(slots: Slots, task: () => Promise<T>): Promise<T> {
  if (slots.active >= slots.limit) await new Promise<void>((resolve) => slots.waiting.push(resolve))
  else slots.active++
  try {
    return await task()
  } finally {
    const next = slots.waiting.shift()
    if (next) next()
    else slots.active--
  }
}

/**
 * Every plugin has its own limit. Together they also share this one, or two plugins would
 * give the computer twice the work. It lives on `globalThis`, because each plugin
 * can bring its own copy of this package.
 */
const SHARED = Symbol.for('squeezekit.slots')

function sharedSlots(limit: number): Slots {
  const store = globalThis as { [SHARED]?: Slots }
  const slots = (store[SHARED] ??= { limit, active: 0, waiting: [] })
  // Somebody who asks for more in one plugin gets it.
  slots.limit = Math.max(slots.limit, limit)
  return slots
}

/** Half of the cores, because encoders use several threads themselves. */
const automaticLimit = (): number => Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2)))

/** Files that are only created once. Their names say what is in them, so they are never outdated. */
export class Cache {
  readonly dir: string
  readonly #refresh: boolean
  readonly #own: Slots
  readonly #shared: Slots
  readonly #variants = new Map<string, Promise<Variant>>()

  constructor({ dir, concurrency, refresh = false }: CacheConfig) {
    const limit = concurrency ?? automaticLimit()
    this.dir = dir
    this.#refresh = refresh
    this.#own = { limit, active: 0, waiting: [] }
    this.#shared = sharedSlots(limit)
  }

  /** Finds a file that this or an earlier build created. */
  async find(key: string, name: string): Promise<Variant | undefined> {
    const target = path.join(this.dir, key, name)
    const known = this.#variants.get(target)
    if (known) return known
    const existing = this.#refresh ? undefined : await stat(target).catch(() => undefined)
    return existing && { file: target, bytes: existing.size, cached: true }
  }

  /** The end of a path in the cache, which is the same on every computer. */
  shortName(file: string): string | undefined {
    const [key = '', name, ...rest] = path.relative(this.dir, file).split(path.sep)
    return /^[\da-f]{16}$/.test(key) && name && rest.length === 0 ? `${key}/${name}` : undefined
  }

  /** Finds a file by a relative URL with its `shortName`. */
  locate(url: string): string | undefined {
    const [, key, name] = /^\.\/([\da-f]{16})\/([^/\\?#]+)(?:\?|$)/.exec(url) ?? []
    const file = key && name && path.join(this.dir, key, name)
    return file && existsSync(file) ? file : undefined
  }

  /**
   * Creates a file, unless this or an earlier build already did. The key identifies its content.
   * `create` must not call `store` itself, because it would wait for its own slot.
   */
  store(key: string, name: string, create: () => Promise<Uint8Array>): Promise<Variant> {
    const target = path.join(this.dir, key, name)
    let variant = this.#variants.get(target)
    if (!variant) {
      variant = this.#produce(target, create)
      this.#variants.set(target, variant)
      // In dev, a file that failed can be asked for again.
      variant.catch(() => this.#variants.delete(target))
    }
    return variant
  }

  async #produce(target: string, create: () => Promise<Uint8Array>): Promise<Variant> {
    const existing = await stat(target).catch(() => undefined)
    if (existing && !this.#refresh) return { file: target, bytes: existing.size, cached: true }
    return inSlot(this.#own, () =>
      inSlot(this.#shared, async () => {
        const output = await create()
        await mkdir(path.dirname(target), { recursive: true })
        // Rename is atomic, so an interrupted build never leaves half a file in the cache.
        const temporary = `${target}.${randomUUID()}.tmp`
        await writeFile(temporary, output)
        await rename(temporary, target)
        return { file: target, bytes: output.length, cached: false }
      }),
    )
  }
}
