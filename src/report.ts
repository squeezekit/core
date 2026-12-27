import path from 'node:path'
import type { Logger } from 'vite'

export const formatBytes = (bytes: number): string =>
  bytes < 1000
    ? `${bytes} B`
    : bytes < 1e6
      ? `${(bytes / 1000).toFixed(1)} kB`
      : `${(bytes / 1e6).toFixed(2)} MB`

/** `1 image`, `2 images` */
export const count = (amount: number, noun: string): string => `${amount} ${noun}${amount === 1 ? '' : 's'}`

export type ReportLevel = 'summary' | 'verbose' | false

/** Collects what happens during a build. Each plugin adds what it wants to print at the end. */
export class Messages {
  protected readonly level: ReportLevel
  /** Why files stayed as they are, by where they are used. */
  protected readonly reasons = new Map<string, string>()
  readonly #plugin: string
  readonly #root: string
  readonly #logger: Pick<Logger, 'info' | 'warn'>
  readonly #warned = new Set<string>()
  readonly #cached = new Set<string>()
  readonly #created = new Set<string>()
  /** Survives `clear`, because a build can have several environments. */
  readonly #known = new Set<string>()

  constructor(plugin: string, root: string, logger: Pick<Logger, 'info' | 'warn'>, level: ReportLevel) {
    this.#plugin = plugin
    this.#root = root
    this.#logger = logger
    this.level = level
  }

  /** The path from the Vite root, with forward slashes on Windows too, like in Vite's own messages. */
  relative(file: string): string {
    return path.relative(this.#root, file).replaceAll(path.sep, '/') || file
  }

  /** Counts a generated file. Files that this build already produced are not counted twice. */
  variant(file: string, cached: boolean): void {
    if (this.#created.has(file)) return
    if (cached || this.#known.has(file)) this.#cached.add(file)
    else this.#created.add(file)
    this.#known.add(file)
  }

  skipped(where: string, url: string, reason: string): void {
    this.reasons.set(`${where} ${url}`, reason)
  }

  warn(message: string): void {
    if (this.#warned.has(message)) return
    this.#warned.add(message)
    this.#logger.warn(`[${this.#plugin}] ${message}`)
  }

  info(message: string): void {
    this.#logger.info(`\n[${this.#plugin}] ${message}`)
  }

  /** How many files were created in this build, and how many were there before. */
  protected get counts(): { created: number; cached: number } {
    return { created: this.#created.size, cached: this.#cached.size }
  }

  protected clear(): void {
    this.reasons.clear()
    this.#cached.clear()
    this.#created.clear()
  }
}
