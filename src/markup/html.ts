import path from 'node:path'
import MagicString from 'magic-string'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { resolveFile } from '../resolve.ts'
import { escapeAttribute, urlOf } from './shared.ts'
import type { Dialect, FoundElement, MarkupRequest, Tag } from './types.ts'

type HtmlNode = DefaultTreeAdapterTypes.Node
type HtmlElement = DefaultTreeAdapterTypes.Element

const isElement = (node: HtmlNode): node is HtmlElement => 'tagName' in node

function toTag(element: HtmlElement): Tag | undefined {
  const location = element.sourceCodeLocation
  if (!location) return undefined
  const start = location.startOffset
  return {
    name: element.tagName,
    start,
    end: location.endOffset,
    nameEnd: start + 1 + element.tagName.length,
    // Elements without an end tag, such as `<source>`, only have one location.
    openEnd: (location.startTag ?? location).endOffset,
    selfClosing: false,
    attributes: Object.entries(location.attrs ?? {}).map(([name, { startOffset, endOffset }]) => ({
      name,
      start: startOffset,
      end: endOffset,
      value: element.attrs.find((attribute) => attribute.name === name)?.value,
    })),
  }
}

function collect(node: HtmlNode, names: readonly string[], found: FoundElement[]): void {
  if (isElement(node) && names.includes(node.tagName)) {
    const tag = toTag(node)
    const children = node.childNodes.filter(isElement).map(toTag)
    if (tag && children.every((child) => child !== undefined)) found.push({ tag, children, dynamic: false })
  }
  if ('content' in node) collect(node.content, names, found)
  if ('childNodes' in node) for (const child of node.childNodes) collect(child, names, found)
}

/** Changes elements of an HTML file. Vite reads the new URLs afterwards. */
export async function changeHtml(request: MarkupRequest): Promise<string> {
  const { code, id, elements, types, config, change } = request
  if (!elements.some((name) => new RegExp(`<${name}\\b`, 'i').test(code))) return code
  const found: FoundElement[] = []
  collect(parse(code, { sourceCodeLocationInfo: true, scriptingEnabled: false }), elements, found)
  if (found.length === 0) return code

  const from = path.dirname(id)
  const attribute = (name: string, value: string): string => `${name}="${escapeAttribute(value)}"`
  const dialect: Dialect = {
    resolve: (url) => resolveFile({ url, from, config, types, html: true }),
    attribute,
    file: (name, file) => attribute(name, urlOf(path.relative(from, file).replaceAll(path.sep, '/'))),
    accepts: () => true,
  }
  const output = new MagicString(code)
  await Promise.all(found.map((element) => change(element, dialect, output)))
  return output.toString()
}
