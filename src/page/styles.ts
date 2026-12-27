import { urlsIn } from '../css.ts'
import type { Page } from './page.ts'
import { loadedUrls, matchesMedia, splitList } from './screen.ts'

interface Rule {
  /** What is in front of the braces, from the outside to the inside. */
  preludes: string[]
  /** The same number for all declarations between two braces. */
  block: number
  property: string
  value: string
}

/** Escapes, comments, strings and `url()`, which can contain braces. */
const OPAQUE =
  /\\[\s\S]|\/\*[\s\S]*?\*\/|url\(\s*(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^)"']*)\s*\)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/gi

/** All declarations of a stylesheet, with the rules around them. */
function rulesOf(css: string): Rule[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length))
  const plain = code.replace(OPAQUE, (text) => '_'.repeat(text.length))
  const rules: Rule[] = []
  const preludes: string[] = []
  let start = 0
  let block = 0
  for (const { 0: sign, index } of plain.matchAll(/[{};]/g)) {
    const text = code.slice(start, index).trim()
    if (sign === '{') {
      preludes.push(text)
      block++
    } else {
      const colon = text.indexOf(':')
      if (colon > 0 && !text.startsWith('@') && preludes.length > 0) {
        const property = text.slice(0, colon).trim()
        rules.push({
          preludes: [...preludes],
          block,
          property: property.startsWith('--') ? property : property.toLowerCase(),
          value: text.slice(colon + 1).trim(),
        })
      }
      if (sign === '}') {
        preludes.pop()
        block++
      }
    }
    start = index + 1
  }
  return rules
}

/** The stylesheets that a stylesheet loads for the screen. */
export function importsOf(css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const found: string[] = []
  // They only count in front of all rules.
  const start = /^(?:\s*@(?:charset|layer|import)\b(?:"[^"]*"|'[^']*'|\([^)]*\)|[^;{"'(])*;)*/i.exec(code)![0]
  for (const [, , quoted, plain, rest = ''] of start.matchAll(
    /@import\s*(?:url\(\s*)?(?:(["'])(.*?)\1|([^\s"')]+))\s*\)?([^;]*);/gi,
  )) {
    const media = rest.replace(/\b(?:layer|supports)\([^)]*\)|\blayer\b/gi, ' ').trim()
    if (!media || matchesMedia(media)) found.push(quoted ?? plain!)
  }
  return found
}

/** What only happens when a visitor does something. */
const LATER = /:(?:hover|active|focus(?:-within|-visible)?|checked|target|open|popover-open)\b/i

const unescape = (name: string): string =>
  name.replace(/\\(?:([\da-f]{1,6})\s?|(.))/gi, (_, hex: string | undefined, character: string) =>
    hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : character,
  )

/** `[name]` and `[name="value" i]`. */
const ATTRIBUTE =
  /(?<!\\)\[\s*(?:[\w-]*\|)?([\w-]+)\s*(?:([~|^$*]?=)\s*("[^"]*"|'[^']*'|[^\s\]]+)\s*[is]?\s*)?\]/gi

/** Whether an element can match. This only looks at names, and not at where the elements are. */
function canMatch(selector: string, { names, empty }: Page): boolean {
  return splitList(selector).some((part) => {
    const found: string[] = []
    const rest = part
      // First, because `:not([open])` does not need the attribute.
      .replace(/(?<!\\):[\w-]+\((?:[^()]|\([^()]*\))*\)/g, ' ')
      .replace(ATTRIBUTE, (_, name: string, sign?: string, value = '') => {
        const wanted = value.replace(/^(["'])(.*)\1$/s, '$2').toLowerCase()
        found.push(sign === '=' ? `[${name.toLowerCase()}=${wanted}]` : `[${name.toLowerCase()}]`)
        return ' '
      })
      .replace(/([.#])((?:\\[\da-f]{1,6}\s?|\\.|[\w-]|[^\0-\x7f])+)/gi, (_, sign: string, name: string) => {
        found.push(sign + unescape(name))
        return ' '
      })
    if (LATER.test(rest)) return false
    // Scripts will create elements that are not in the file.
    if (empty) return true
    const elements = rest.replace(/::?[\w-]+/g, ' ').match(/[a-z][\w-]*/gi) ?? []
    return [...found, ...elements.map((name) => name.toLowerCase())].every((name) => names.has(name))
  })
}

function applies(prelude: string, page: Page): boolean {
  const [, name = '', query = ''] = /^@([\w-]+)\s*(.*)$/s.exec(prelude) ?? []
  if (!name) return canMatch(prelude, page)
  if (name === 'media') return matchesMedia(query)
  if (name === 'supports') return !/^not\b/i.test(query)
  return /^(?:layer|container|scope)$/.test(name)
}

const BACKGROUND = /^background(?:-image)?$/
const SLANTED = /italic|oblique/i
/** Style, weight and size, which `font` has in front of the family. */
const BEFORE_FAMILY = /^[^"']*(?:\d[\w.%]*|\))\s+/

interface Face {
  url: string
  /** The lowest and the highest weight. */
  weight: [number, number]
  italic: boolean
  has(character: string): boolean
}

const familyName = (name: string): string =>
  name
    .trim()
    .replace(/^(["'])(.*)\1$/s, '$2')
    .toLowerCase()

const weightOf = (value: string): number => ({ normal: 400, bold: 700 })[value] ?? (Number(value) || 400)

function rangeTest(value: string | undefined): (character: string) => boolean {
  if (!value) return () => true
  const ranges = Array.from(value.matchAll(/u\+([\da-f?]+)(?:-([\da-f]+))?/gi), ([, from, to]) => [
    Number.parseInt(from!.replaceAll('?', '0'), 16),
    Number.parseInt(to ?? from!.replaceAll('?', 'f'), 16),
  ])
  return (character) => {
    const code = character.codePointAt(0)!
    return ranges.some(([from, to]) => code >= from! && code <= to!)
  }
}

/** The URL that a browser takes from the `src` of a font: the first format it knows. */
const fontUrl = (src: string): string | undefined =>
  splitList(src)
    .filter((part) => !/format\(\s*["']?(?:embedded-opentype|svg)/i.test(part))
    .flatMap(urlsIn)[0]

/** How far a font is from a weight. Browsers go to lighter ones first, or to bolder ones above 500. */
function distance([low, high]: Face['weight'], wanted: number): number {
  if (wanted >= low && wanted <= high) return 0
  const lighter = high < wanted
  const steps = lighter ? wanted - high : low - wanted
  if (wanted >= 400 && wanted <= 500 && !lighter && low <= 500) return steps
  return steps + (lighter === wanted <= 500 ? 1000 : 2000)
}

/** Every page shows these, also when scripts write its text. */
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

/** What a browser loads because of the stylesheets of a page. */
export function readStyles(
  sheets: { css: string; name: string }[],
  page: Page,
): { url: string; from: string }[] {
  const faces = new Map<string, (Face & { from: string })[]>()
  const images = new Map<string, { value: string; from: string }>()
  const variables = new Map<string, string>()
  const families = new Set<string>()
  const weights = new Set([400])
  const shows = (...names: string[]): boolean => page.empty || names.some((name) => page.names.has(name))
  // Slanted text is mostly a word in a sentence. It is only bold when a rule says both.
  const slantedWeights = new Set(shows('em', 'i', 'cite', 'address', 'dfn') ? [400] : [])
  if (shows('h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'th')) weights.add(700)

  for (const { css, name: from } of sheets) {
    const definitions = new Map<number, Record<string, string>>()
    const styles = new Map<number, { slanted?: boolean; weight?: number }>()
    for (const { preludes, block, property, value } of rulesOf(css)) {
      if (/^@font-face$/i.test(preludes.at(-1)!)) {
        definitions.set(block, { ...definitions.get(block), [property]: value })
        continue
      }
      if (!preludes.every((prelude) => applies(prelude, page))) continue
      const selector = preludes.filter((prelude) => !prelude.startsWith('@')).join(' ')
      if (property.startsWith('--')) variables.set(property, value)
      else if (property === 'font-family') families.add(value)
      else if (property === 'font') families.add(value.replace(BEFORE_FAMILY, ''))
      // The last value for an element wins. The ones before are often for older browsers.
      else if (BACKGROUND.test(property)) images.set(selector, { value, from })
      else if (urlsIn(value).length > 0) images.set(`${selector} ${property}`, { value, from })
      if (property === 'font-weight') {
        weights.add(weightOf(value))
        styles.set(block, { ...styles.get(block), weight: weightOf(value) })
      }
      if (property === 'font-style') {
        styles.set(block, { ...styles.get(block), slanted: SLANTED.test(value) })
      }
    }
    for (const { slanted, weight = 400 } of styles.values()) if (slanted) slantedWeights.add(weight)
    for (const definition of definitions.values()) {
      const url = fontUrl(definition['src'] ?? '')
      if (!url) continue
      const [low = 400, high = low] = (definition['font-weight'] ?? 'normal').split(/\s+/).map(weightOf)
      const name = familyName(definition['font-family'] ?? '')
      const face = {
        url,
        from,
        weight: [low, high] as [number, number],
        italic: SLANTED.test(definition['font-style'] ?? ''),
        has: rangeTest(definition['unicode-range']),
      }
      faces.set(name, [...(faces.get(name) ?? []), face])
    }
  }

  const resolve = (value: string, depth = 0): string =>
    depth > 9
      ? value
      : value.replace(
          /var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\([^()]*\))*))?\)/g,
          (_, name: string, other = '') => resolve(variables.get(name) ?? String(other), depth + 1),
        )

  const loaded = Array.from(images.values(), ({ value, from }) =>
    loadedUrls(resolve(value)).map((url) => ({ url, from })),
  ).flat()
  for (const value of families) {
    let missing = [...new Set([...LETTERS, ...page.characters])]
    for (const part of splitList(resolve(value))) {
      const own = faces.get(familyName(part))
      if (!own) continue
      const useful = own.filter(({ has }) => missing.some(has))
      for (const slanted of [false, true]) {
        const style = useful.some((one) => one.italic === slanted)
          ? useful.filter((one) => one.italic === slanted)
          : useful
        for (const weight of slanted ? slantedWeights : weights) {
          const nearest = Math.min(...style.map((one) => distance(one.weight, weight)))
          loaded.push(...style.filter((one) => distance(one.weight, weight) === nearest))
        }
      }
      missing = missing.filter((character) => !own.some(({ has }) => has(character)))
    }
  }
  return loaded.map(({ url, from }) => ({ url, from }))
}
