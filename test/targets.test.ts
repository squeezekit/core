import { expect, it } from 'vite-plus/test'
import { isSupported } from '../src/index.ts'

const support = { chrome: [33], edge: [79], firefox: [28], safari: [17, 5], ios: [17, 5] }

it.each([
  ['safari17.4', false],
  ['safari17.5', true],
  ['safari18', true],
  [['chrome120', 'safari17.5', 'ios17.4'], false],
  [['es2022', 'chrome120'], true],
  ['opera90', false],
  // Without a browser, the list of Vite counts, and it has Safari 16.4.
  ['esnext', false],
  [undefined, false],
  [false, false],
])('%j -> %s', (target, expected) => {
  expect(isSupported(support, target as string)).toBe(expected)
})
