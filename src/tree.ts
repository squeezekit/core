/** A syntax tree node. Parsers disagree on types, so transforms check what they use. */
// oxlint-disable-next-line typescript/no-explicit-any
export type Node = any

/** Calls `visit` for every node, parents first. Return `false` to skip the children. */
export function walk(node: Node, visit: (node: Node) => boolean | void): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node.type === 'string' && visit(node) === false) return
  for (const key in node) if (key !== 'parent') walk(node[key], visit)
}
