/** Vite's own default for `build.target`, for targets that do not name any browser. */
const BASELINE = ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']

/** Targets that say something about JavaScript, but nothing about files. */
const OTHER_TARGETS = /^(?:es(?:next|\d+)|node|deno|hermes|rhino)/i

/** The first version of each browser that can open a format, such as `{ safari: [17, 5] }`. */
export type Support = Readonly<Record<string, readonly number[]>>

const isAtLeast = (version: number[], minimum: readonly number[]): boolean => {
  for (const [index, part] of minimum.entries()) {
    const own = version[index] ?? 0
    if (own !== part) return own > part
  }
  return true
}

/** Whether all browsers of `build.target` can open a format. A browser that is not in the list cannot. */
export function isSupported(support: Support, target: string | string[] | false | undefined): boolean {
  const named = [target || []].flat().filter((name) => !OTHER_TARGETS.test(name))
  return (named.length > 0 ? named : BASELINE).every((browser) => {
    const [, name = '', version = ''] = /^([a-z]+)([\d.]*)$/i.exec(browser) ?? []
    const minimum = support[name.toLowerCase()]
    return minimum !== undefined && version !== '' && isAtLeast(version.split('.').map(Number), minimum)
  })
}
