import { existsSync } from 'node:fs'
import path from 'node:path'
import MagicString from 'magic-string'
import { resolveFile } from '../resolve.ts'
import type { Node } from '../tree.ts'
import { escapeAttribute, importResolver, importedFiles, removeUnusedImports, urlOf } from './shared.ts'
import type { Attribute, ComponentRequest, Dialect, FoundElement, Tag } from './types.ts'

const ELEMENT = 1
const TEXT = 2
const COMMENT = 3
const ATTRIBUTE = 6
/** The kind of an element that is not a component, a slot or a template. */
const NATIVE = 0

/** The attributes that Vue turns into imports. It leaves the `src` of `<audio>` alone. */
const KNOWN: Record<string, string[]> = { video: ['src', 'poster'], source: ['src'], img: ['src'] }

interface VueCompiler {
  parse(
    code: string,
    options: { filename: string; sourceMap: boolean; sourceRoot: string },
  ): { descriptor: Node; errors: unknown[] }
}

export async function changeVue(request: ComponentRequest): Promise<MagicString | undefined> {
  const { code, id, elements, types, config, change, parse, compiler, resolveId, shorten } = request
  const { parse: parseVue } = (await compiler('vue/compiler-sfc')) as VueCompiler
  // Vue caches parsed files and removes directives from them while compiling. The
  // unused `sourceRoot` gives us our own cache entry, which nobody modifies.
  const { descriptor, errors } = parseVue(code, { filename: id, sourceMap: false, sourceRoot: 'squeezekit' })
  const root = descriptor.template?.ast as Node
  if (errors.length > 0 || !root) return undefined

  const { scriptSetup } = descriptor
  const language = /^[cm]?[jt]sx?$/.test(scriptSetup?.lang) ? scriptSetup.lang : 'js'
  const { files, statements } = await importedFiles(
    scriptSetup ? (parse(`script.${language}`, scriptSetup.content).program.body as Node[]) : [],
    importResolver(resolveId, types, existsSync),
    scriptSetup?.loc.start.offset,
  )

  const toTag = (node: Node, scope: string): Tag => {
    let spread: number | undefined
    const attributes: Attribute[] = []
    for (const prop of node.props) {
      const base = { start: prop.loc.start.offset, end: prop.loc.end.offset }
      if (prop.type === ATTRIBUTE) {
        attributes.push({ ...base, name: prop.name.toLowerCase(), value: prop.value?.content ?? '' })
      } else if (prop.name !== 'bind') attributes.push({ ...base, name: `v-${prop.name}` })
      else if (!prop.arg?.isStatic) spread = base.start
      else {
        const expression: string = prop.exp?.content.trim() ?? prop.arg.content
        const text = /^(?:'([^'\\]*)'|"([^"\\]*)"|(\d+))$/.exec(expression)
        const local = new RegExp(`(?<![\\w$])${expression.replace(/[^\w$]/g, '')}(?![\\w$])`).test(scope)
        attributes.push({
          ...base,
          name: prop.arg.content.toLowerCase(),
          value: text ? (text[1] ?? text[2] ?? text[3]) : undefined,
          file: local ? undefined : files.get(expression),
        })
      }
    }
    const start = node.loc.start.offset
    const nameEnd = start + 1 + node.tag.length
    const last = Math.max(nameEnd, ...node.props.map((prop: Node) => prop.loc.end.offset))
    return {
      name: node.tag,
      start,
      end: node.loc.end.offset,
      nameEnd,
      openEnd: code.indexOf('>', last) + 1,
      selfClosing: Boolean(node.isSelfClosing),
      attributes,
      spread,
    }
  }

  const isConditional = (node: Node): boolean =>
    node.props?.some((prop: Node) => /^(?:if|else|else-if|for)$/.test(prop.name)) ?? false

  const found: FoundElement[] = []
  const visit = (node: Node, outer: string): void => {
    let scope = outer
    if (node.type === ELEMENT) {
      // Names from v-for and slots can shadow imports.
      for (const prop of node.props) {
        if (prop.type !== ATTRIBUTE && (prop.name === 'for' || prop.name === 'slot'))
          scope += ` ${prop.exp?.loc.source ?? ''}`
      }
      if (elements.includes(node.tag)) {
        const children = node.children.filter(({ type }: Node) => type !== COMMENT && type !== TEXT)
        const isPlain = (child: Node): boolean =>
          child.type === ELEMENT && child.tagType === NATIVE && !isConditional(child)
        found.push({
          tag: toTag(node, scope),
          children: children
            .filter(({ type }: Node) => type === ELEMENT)
            .map((child: Node) => toTag(child, scope)),
          dynamic: !children.every(isPlain),
        })
      }
    }
    for (const child of node.children ?? []) visit(child, scope)
  }
  visit(root, '')
  if (found.length === 0) return undefined

  const from = path.dirname(id)
  const dialect: Dialect = {
    resolve: (url) => resolveFile({ url, from, config, types, resolveId }),
    attribute: (name, value) => `${name}="${escapeAttribute(value)}"`,
    file: (name, file) =>
      `${name}="${urlOf(shorten(file) ?? path.relative(from, file).replaceAll(path.sep, '/'))}"`,
    accepts: (element, attribute) => KNOWN[element]?.includes(attribute) ?? false,
  }
  const output = new MagicString(code)
  await Promise.all(found.map((element) => change(element, dialect, output)))
  if (!output.hasChanged()) return undefined
  removeUnusedImports(output, statements)
  return output
}
