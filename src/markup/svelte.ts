import { existsSync } from 'node:fs'
import path from 'node:path'
import MagicString from 'magic-string'
import { resolveFile } from '../resolve.ts'
import { walk, type Node } from '../tree.ts'
import { Imports, escapeAttribute, importResolver, importedFiles, removeUnusedImports } from './shared.ts'
import type { Attribute, ComponentRequest, Dialect, Tag } from './types.ts'

interface SvelteCompiler {
  parse(code: string, options: { filename: string; modern: true }): Node
}

/** Replaces style contents with spaces: SCSS would not parse, and offsets must stay the same. */
const blankStyles = (code: string): string =>
  code.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g,
    (_, open: string, content: string, close: string) => open + content.replace(/[^\n]/g, ' ') + close,
  )

export async function changeSvelte(request: ComponentRequest): Promise<MagicString | undefined> {
  const { code, id, elements, types, config, change, compiler, resolveId } = request
  const { parse } = (await compiler('svelte/compiler')) as SvelteCompiler
  let ast: Node
  try {
    ast = parse(blankStyles(code), { filename: id, modern: true })
  } catch {
    // Leave syntax errors to the Svelte plugin. It explains them better.
    return undefined
  }

  const nodes: { node: Node; scope: string }[] = []
  const visit = (root: Node, scope: string): void =>
    walk(root, (node) => {
      if (/^(?:EachBlock|SnippetBlock|AwaitBlock)$/.test(node.type)) {
        // Names declared by blocks can shadow imports.
        const names = [node.context, ...(node.parameters ?? []), node.value, node.error].filter(Boolean)
        const inner = names.map((name) => code.slice(name.start, name.end)).join(' ')
        const parts = [node.body, node.fallback, node.pending, node.then, node.catch].filter(Boolean)
        for (const part of parts) visit(part, `${scope} ${inner}`)
        return false
      }
      if (node.type === 'RegularElement' && elements.includes(node.name)) nodes.push({ node, scope })
      return undefined
    })
  visit(ast.fragment, '')
  if (nodes.length === 0) return undefined

  const { files, statements } = await importedFiles(
    ast.instance?.content.body ?? [],
    importResolver(resolveId, types, existsSync),
  )

  const toTag = (node: Node, scope: string): Tag => {
    let spread: number | undefined
    const attributes: Attribute[] = []
    for (const attribute of node.attributes) {
      const { type, name, start, end } = attribute
      if (type === 'SpreadAttribute') spread = start
      if (type !== 'Attribute') {
        attributes.push({ start, end, name: type })
        continue
      }
      const parts = attribute.value === true ? [] : [attribute.value].flat()
      const expression =
        parts.length === 1 && parts[0].type === 'ExpressionTag' ? parts[0].expression : undefined
      const local =
        expression?.type === 'Identifier' &&
        new RegExp(`(?<![\\w$])${expression.name.replace(/\$/g, '\\$')}(?![\\w$])`).test(scope)
      attributes.push({
        start,
        end,
        name: name.toLowerCase(),
        value: parts.every((part) => part.type === 'Text')
          ? parts.map((part) => part.data).join('')
          : expression?.type === 'Literal' && /^(?:string|number)$/.test(typeof expression.value)
            ? String(expression.value)
            : undefined,
        file: expression?.type === 'Identifier' && !local ? files.get(expression.name) : undefined,
      })
    }
    const nameEnd = node.start + 1 + node.name.length
    const openEnd = code.indexOf('>', Math.max(nameEnd, ...attributes.map(({ end }) => end))) + 1
    return {
      name: node.name,
      start: node.start,
      end: node.end,
      nameEnd,
      openEnd,
      selfClosing: openEnd === node.end && code[openEnd - 2] === '/',
      attributes,
      spread,
    }
  }

  const from = path.dirname(id)
  const imports = Imports.forElements(nodes, code)
  const output = new MagicString(code)
  await Promise.all(
    nodes.map(({ node, scope }, index) => {
      const dialect: Dialect = {
        resolve: (url) => resolveFile({ url, from, config, types, resolveId }),
        attribute: (name, value) => `${name}="${escapeAttribute(value).replace(/\{/g, '&#123;')}"`,
        file: (name, file) => `${name}={${imports[index]!.name(file)}}`,
        accepts: () => true,
      }
      const children: Node[] = node.fragment.nodes.filter(
        ({ type }: Node) => !/^(?:Comment|Text)$/.test(type),
      )
      const plain = children.filter(({ type }) => type === 'RegularElement')
      const element = {
        tag: toTag(node, scope),
        children: plain.map((child) => toTag(child, scope)),
        dynamic: plain.length !== children.length,
      }
      return change(element, dialect, output)
    }),
  )
  if (!output.hasChanged()) return undefined
  removeUnusedImports(output, statements)

  const added = imports.join('')
  if (added && ast.instance) output.appendRight(ast.instance.content.start, `\n${added}`)
  else if (added) output.prepend(`<script>\n${added}</script>\n\n`)
  return output
}
