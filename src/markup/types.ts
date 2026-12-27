import type MagicString from 'magic-string'
import type { ResolvedConfig, parseSync } from 'vite'
import type { FileTypes, Resolution, ResolveId, ResolveRequest } from '../resolve.ts'

/** An attribute as written in the source file. */
export interface Attribute {
  /** Lowercase name without framework syntax: `srcObject` and `:srcobject` are both `srcobject`. */
  name: string
  start: number
  end: number
  /** The value when it is a constant. Undefined when it is only known at runtime. */
  value?: string | undefined
  /** The file, when the value is an imported file. */
  file?: string | undefined
}

/** An element as written in the source file. */
export interface Tag {
  name: string
  start: number
  end: number
  /** Offset right after the name in the start tag. */
  nameEnd: number
  /** Offset right after the start tag. */
  openEnd: number
  /** `<audio />` has no place for children yet. */
  selfClosing: boolean
  attributes: Attribute[]
  /** Offset of the last spread (`{...props}`), which can override attributes before it. */
  spread?: number | undefined
}

export interface FoundElement {
  tag: Tag
  /** The elements directly inside. */
  children: Tag[]
  /** Whether code decides which children there are, for example with a condition or a loop. */
  dynamic: boolean
}

/** How a file type writes attributes and refers to files. */
export interface Dialect {
  /** Finds the file behind a URL. */
  resolve(url: string): Promise<Resolution>
  attribute(name: string, value: string): string
  /** An attribute with the URL of a file. Vite copies the file and fills in the URL. */
  file(name: string, file: string): string
  /** Whether `file` works for this attribute. Vue only knows some elements. */
  accepts(element: string, attribute: string): boolean
}

/** Changes one element with edits in `output`. */
export type ChangeElement = (element: FoundElement, dialect: Dialect, output: MagicString) => Promise<void>

export type ResolveImport = (specifier: string) => Promise<string | undefined>

export interface MarkupRequest {
  code: string
  /** The absolute path of the file, without a query. */
  id: string
  /** Lowercase names of the elements to change. */
  elements: readonly string[]
  /** The files that these elements point to. */
  types: FileTypes
  config: Pick<ResolvedConfig, 'root' | 'publicDir'> & ResolveRequest['config']
  change: ChangeElement
}

/** What components need in addition. */
export interface ComponentRequest extends MarkupRequest {
  /** Vite's parser. Plugins pass it in, because this package must not load a second copy of Vite. */
  parse: typeof parseSync
  /** Loads `vue/compiler-sfc` or `svelte/compiler` from the project. */
  compiler(name: string): Promise<unknown>
  resolveId: ResolveId
  /**
   * A short name for a file in the cache that is the same on every computer. Vue names scoped
   * styles by the code of a component, so the path of the cache must not be in it.
   */
  shorten(file: string): string | undefined
}

export const find = (tag: Tag, name: string): Attribute | undefined =>
  tag.attributes.find((attribute) => attribute.name === name)
