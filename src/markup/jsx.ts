import { existsSync } from 'node:fs'
import path from 'node:path'
import MagicString from 'magic-string'
import { resolveFile } from '../resolve.ts'
import { walk, type Node } from '../tree.ts'
import { Imports, escapeAttribute, importResolver, importedFiles, removeUnusedImports } from './shared.ts'
import type { Attribute, ComponentRequest, Dialect, Tag } from './types.ts'

function unwrap(node: Node): Node {
  while (
    /^(?:ParenthesizedExpression|TSAsExpression|TSNonNullExpression|TSSatisfiesExpression)$/.test(node?.type)
  ) {
    node = node.expression
  }
  return node
}

function constant(value: Node): string | undefined {
  // An attribute without a value, like `controls`.
  if (value === null) return ''
  const node = unwrap(value.type === 'JSXExpressionContainer' ? value.expression : value)
  if (node.type === 'Literal' && /^(?:string|number)$/.test(typeof node.value)) return String(node.value)
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

/** Names that are declared anywhere below the top level imports, and may shadow them. */
function declaredNames(program: Node): Set<string> {
  const names = new Set<string>()
  const add = (pattern: Node): void =>
    walk(pattern, (node) => {
      if (node.type === 'Identifier') names.add(node.name)
    })
  walk(program, (node) => {
    if (node.type === 'VariableDeclarator') add(node.id)
    else if (Array.isArray(node.params)) add(node.params)
    else if (node.params?.items) add(node.params.items)
    else if (node.type === 'CatchClause') add(node.param)
  })
  return names
}

const nameOf = (element: Node): unknown => element.openingElement.name.name

/** Content that decides about children, and is not just a comment or text. */
const isCode = (child: Node): boolean =>
  child.type === 'JSXExpressionContainer'
    ? child.expression.type !== 'JSXEmptyExpression'
    : child.type === 'JSXElement'
      ? !/^[a-z]/.test(String(nameOf(child)))
      : child.type !== 'JSXText'

export async function changeJsx(request: ComponentRequest): Promise<MagicString | undefined> {
  const { code, id, elements, types, config, change, parse, resolveId } = request
  const { program, errors } = parse(id, code) as { program: Node; errors: unknown[] }
  // Leave syntax errors to the plugin that compiles the file. It explains them better.
  if (errors.length > 0) return undefined

  const nodes: Node[] = []
  walk(program, (node) => {
    if (node.type === 'JSXElement' && elements.includes(nameOf(node) as string)) nodes.push(node)
  })
  if (nodes.length === 0) return undefined

  const { files, statements } = await importedFiles(
    program.body,
    importResolver(resolveId, types, existsSync),
  )
  const shadowed = files.size > 0 ? declaredNames(program) : new Set<string>()

  const toTag = (element: Node): Tag => {
    const { name, attributes, end, selfClosing } = element.openingElement
    const list: Attribute[] = []
    let spread: number | undefined
    for (const node of attributes) {
      if (node.type === 'JSXSpreadAttribute') {
        spread = node.start
        continue
      }
      const expression =
        node.value?.type === 'JSXExpressionContainer' ? unwrap(node.value.expression) : undefined
      const variable = expression?.type === 'Identifier' ? expression.name : undefined
      list.push({
        name: String(node.name.name?.name ?? node.name.name).toLowerCase(),
        start: node.start,
        end: node.end,
        value: constant(node.value),
        file: variable && !shadowed.has(variable) ? files.get(variable) : undefined,
      })
    }
    return {
      name: String(nameOf(element)),
      start: element.start,
      end: element.end,
      nameEnd: name.end,
      openEnd: end,
      selfClosing,
      attributes: list,
      spread,
    }
  }

  const from = path.dirname(id)
  const imports = Imports.forElements(nodes, code)
  const output = new MagicString(code)
  await Promise.all(
    nodes.map((node, index) => {
      const dialect: Dialect = {
        resolve: (url) => resolveFile({ url, from, config, types, resolveId }),
        attribute: (name, value) => `${name}="${escapeAttribute(value)}"`,
        file: (name, file) => `${name}={${imports[index]!.name(file)}}`,
        accepts: () => true,
      }
      const children = node.children.filter((child: Node) => child.type === 'JSXElement').map(toTag)
      return change({ tag: toTag(node), children, dynamic: node.children.some(isCode) }, dialect, output)
    }),
  )
  if (!output.hasChanged()) return undefined
  removeUnusedImports(output, statements)

  const added = imports.join('')
  if (added) {
    // Directives such as 'use client' have to stay in front of the imports.
    const first = program.body.find((node: Node) => !node.directive)
    output.appendLeft(first ? first.start : code.length, first ? added : `\n${added}`)
  }
  return output
}
