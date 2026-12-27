/** Something is wrong with the options, and the message says what to do. */
export class OptionError extends Error {
  override name = 'OptionError'
  constructor(plugin: string, message: string) {
    super(`[${plugin}] ${message}`)
  }
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]!
}

/** Continues an error message with the name that was probably meant, or with all of them. */
export function suggest(input: string, known: readonly string[]): string {
  const [best] = known
    .map((name) => ({ name, d: distance(input.toLowerCase(), name.toLowerCase()) }))
    .sort((a, b) => a.d - b.d)
  return best && best.d <= Math.max(2, Math.floor(best.name.length / 3))
    ? ` Did you mean "${best.name}"?`
    : ` Available: ${known.join(', ')}.`
}

/** A value the way the user wrote it. */
export const show = (value: unknown): string => JSON.stringify(value) ?? String(value)

/** Reads a list from an environment variable. */
export const splitList = (value: string): string[] =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

/** Reads an environment variable that turns something on. */
export const isOn = (value: string | undefined): boolean =>
  value !== undefined && !['', '0', 'false'].includes(value.toLowerCase())

/** Leaves out options that are `undefined`, so they do not replace a default. */
export const given = <T extends object>(options: T): Partial<T> =>
  Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) as Partial<T>

/** Checks of single options. All of them throw an `OptionError` with the name of the plugin. */
export class OptionChecks {
  readonly #plugin: string

  constructor(plugin: string) {
    this.#plugin = plugin
  }

  error(message: string): OptionError {
    return new OptionError(this.#plugin, message)
  }

  object(value: unknown, what = 'Options'): asserts value is object {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw this.error(`${what} must be an object, got ${show(value)}.`)
    }
  }

  keys(object: object, known: readonly string[], label = 'option'): void {
    for (const key of Object.keys(object)) {
      if (!known.includes(key)) throw this.error(`Unknown ${label} "${key}".${suggest(key, known)}`)
    }
  }

  oneOf(value: unknown, allowed: readonly unknown[], source: string): void {
    if (allowed.includes(value)) return
    throw this.error(`${source} must be one of ${allowed.map(show).join(', ')}, got ${show(value)}.`)
  }

  flag(value: unknown, source: string): asserts value is boolean {
    if (typeof value !== 'boolean') throw this.error(`${source} must be true or false, got ${show(value)}.`)
  }

  positiveInteger(value: unknown, source: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      throw this.error(`${source} must be a positive whole number, got ${show(value)}.`)
    }
    return value
  }
}
