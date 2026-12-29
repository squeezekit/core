import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { chooseImage, isKnownType, loadedUrls, matchesMedia, shownWidth } from './screen.ts'

type HtmlNode = DefaultTreeAdapterTypes.Node
type HtmlElement = DefaultTreeAdapterTypes.Element

/** Selectors do not look for longer values. */
const LONGEST_VALUE = 100

/** What a browser learns from an HTML file before it runs any script. */
export interface Page {
  /** URLs of scripts, images, fonts and media that load when the page opens. */
  urls: Set<string>
  /** URLs of images with `loading="lazy"`, and of videos and sounds that wait for a click. */
  later: Set<string>
  /** Which of the URLs belong to `<audio>`. Files such as WebM can be a sound or a video. */
  sounds: Set<string>
  /** How wide images are in CSS pixels. Without a number, the page does not say it. */
  widths: Map<string, number | undefined>
  /** URLs of stylesheets, in their order. */
  styles: string[]
  /** The code of `<style>` elements. */
  inlineStyles: string[]
  /** The names of elements, classes (`.a`), IDs (`#b`) and attributes (`[c]` and `[c=d]`). */
  names: Set<string>
  /** The characters that the page shows. */
  characters: Set<string>
  /** The address that other URLs start from, when the page has a `<base>`. */
  base: string | undefined
  /** The language of the page, such as `en`. */
  language: string | undefined
  /** The file has almost no content, because scripts create it. */
  empty: boolean
}

/** Pages with less text than this and without images only show that something loads. */
const LITTLE_TEXT = 100

const isElement = (node: HtmlNode): node is HtmlElement => 'tagName' in node

const get = (element: HtmlElement, name: string): string | undefined =>
  element.attrs.find((one) => one.name === name)?.value

const has = (element: HtmlElement, name: string): boolean => get(element, name) !== undefined

const wordsOf = (value: string | undefined): string[] => value?.split(/\s+/).filter(Boolean) ?? []

/** Whether a browser on the screen can use a `<source>` or a `<link>`. */
const fits = (element: HtmlElement): boolean => {
  const media = get(element, 'media')
  return isKnownType(get(element, 'type')) && (!media || matchesMedia(media))
}

/** `media="print" onload="this.media='all'"` lets a stylesheet load without blocking the page. */
const turnsOn = (element: HtmlElement): boolean => /\bmedia\b/.test(get(element, 'onload') ?? '')

/** The types of HLS and DASH. */
const PLAYLIST = /mpegurl|dash\+xml/i

const sourcesOf = (parent: HtmlElement | undefined): HtmlElement[] =>
  parent?.childNodes.filter(isElement).filter(({ tagName }) => tagName === 'source') ?? []

export function readPage(html: string): Page {
  const urls = new Set<string>()
  const later = new Set<string>()
  const sounds = new Set<string>()
  const widths = new Map<string, number | undefined>()
  const styles: string[] = []
  const inlineStyles: string[] = []
  const names = new Set<string>()
  let base: string | undefined
  let language: string | undefined
  let text = ''
  let shows = false
  let scripts = false

  const add = (url: string | undefined, list = urls): void => {
    if (url) list.add(url)
  }

  const link = (element: HtmlElement): void => {
    const href = get(element, 'href')
    const rel = wordsOf(get(element, 'rel')?.toLowerCase())
    const isStylesheet = rel.includes('stylesheet')
    if (!fits(element) && !(isStylesheet && turnsOn(element))) return
    if (isStylesheet) {
      if (href && !rel.includes('alternate') && !has(element, 'disabled')) styles.push(href)
    } else if (rel.includes('modulepreload')) add(href)
    else if (rel.includes('preload')) {
      // A link with `imagesrcset` needs no `href`.
      const srcset = get(element, 'imagesrcset')
      add((srcset && chooseImage(srcset, get(element, 'imagesizes'))) || href)
    }
  }

  const image = (element: HtmlElement, parent: HtmlElement | undefined): void => {
    const picture = parent?.tagName === 'picture' ? parent : undefined
    const source = sourcesOf(picture).find((one) => has(one, 'srcset') && fits(one)) ?? element
    const srcset = get(source, 'srcset')
    const sizes = get(source, 'sizes')
    const url = (srcset && chooseImage(srcset, sizes)) || get(element, 'src')
    if (!url) return
    // Browsers load lazy images when a visitor scrolls to them.
    add(url, get(element, 'loading')?.toLowerCase() === 'lazy' ? later : urls)
    const width = Number.parseInt(get(element, 'width') ?? '', 10) || undefined
    const shown = sizes && !/^\s*auto\s*$/i.test(sizes) ? shownWidth(sizes) : width
    // An image can be in the page twice, and then the larger one counts.
    const known = widths.has(url)
    const before = widths.get(url)
    widths.set(url, known && (!before || !shown) ? undefined : Math.max(before ?? 0, shown ?? 0) || undefined)
  }

  const media = (element: HtmlElement): void => {
    add(get(element, 'poster'))
    // A playlist says nothing about the size of a video, but the file for other browsers does.
    const source = sourcesOf(element).find((one) => fits(one) && !PLAYLIST.test(get(one, 'type') ?? ''))
    // Without `autoplay`, browsers only read the start of a file.
    const url = get(element, 'src') ?? (source && get(source, 'src'))
    add(url, has(element, 'autoplay') ? urls : later)
    if (element.tagName === 'audio') add(url, sounds)
  }

  const visit = (node: HtmlNode, parent?: HtmlElement): void => {
    if (node.nodeName === '#text') text += (node as DefaultTreeAdapterTypes.TextNode).value
    if (!isElement(node)) {
      if ('childNodes' in node) for (const child of node.childNodes) visit(child)
      return
    }
    const { tagName } = node
    names.add(tagName.toLowerCase())
    for (const { name, value } of node.attrs) {
      names.add(`[${name}]`)
      if (value.length <= LONGEST_VALUE) names.add(`[${name}=${value.toLowerCase()}]`)
    }
    if (tagName === 'html') language = get(node, 'lang')?.trim() || undefined
    if (tagName === 'base') base ??= get(node, 'href')
    if (tagName === 'script') {
      if (has(node, 'nomodule')) return
      scripts = true
      return add(get(node, 'src'))
    }
    if (tagName === 'style') {
      const media = get(node, 'media')
      const code = node.childNodes.map((child) => ('value' in child ? child.value : '')).join('')
      if (!media || matchesMedia(media)) inlineStyles.push(code)
      return
    }
    // Nobody sees these on the page.
    if (tagName === 'title' || tagName === 'noscript' || tagName === 'template') return
    for (const name of wordsOf(get(node, 'class'))) names.add(`.${name}`)
    const id = get(node, 'id')
    if (id) names.add(`#${id}`)
    for (const url of loadedUrls(get(node, 'style') ?? '')) add(url)
    if (tagName === 'link') link(node)
    else if (tagName === 'img') image(node, parent)
    else if (tagName === 'video' || tagName === 'audio') media(node)
    else if (tagName === 'use' || tagName === 'image') add(get(node, 'href'))
    if (/^(?:img|video|audio|canvas|iframe)$/.test(tagName)) shows = true
    for (const child of node.childNodes) visit(child, node)
  }
  visit(parse(html))
  return {
    urls,
    later,
    sounds,
    widths,
    styles,
    inlineStyles,
    names,
    characters: new Set(text.replace(/\s+/g, '')),
    base,
    language,
    empty: scripts && !shows && text.trim().length < LITTLE_TEXT,
  }
}
