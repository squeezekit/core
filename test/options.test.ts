import { describe, expect, it } from 'vite-plus/test'
import { OptionChecks, OptionError, given, isOn, splitList, suggest } from '../src/index.ts'

const check: OptionChecks = new OptionChecks('my-plugin')

describe('OptionChecks', () => {
  it.each([
    [() => check.keys({ fromat: 1 }, ['format', 'width']), 'Unknown option "fromat". Did you mean "format"?'],
    [
      () => check.keys({ other: 1 }, ['format', 'width']),
      'Unknown option "other". Available: format, width.',
    ],
    [() => check.object([]), 'Options must be an object, got [].'],
    [
      () => check.oneOf('no', ['fail', false], '"onError"'),
      '"onError" must be one of "fail", false, got "no".',
    ],
    [() => check.flag(1, '"css"'), '"css" must be true or false, got 1.'],
    [() => check.positiveInteger(1.5, '"n"'), '"n" must be a positive whole number, got 1.5.'],
    [() => check.positiveInteger(undefined, '"n"'), '"n" must be a positive whole number, got undefined.'],
  ])('explains what is wrong (%#)', (run, message) => {
    expect(run).toThrow(OptionError)
    expect(run).toThrow(`[my-plugin] ${message}`)
  })

  it('accepts valid values', () => {
    check.keys({ format: 1 }, ['format'])
    check.object({})
    check.oneOf(false, ['fail', false], '"x"')
    check.flag(true, '"x"')
    expect(check.positiveInteger(3, '"x"')).toBe(3)
  })
})

it('suggests names without looking at upper and lower case', () => {
  expect(suggest('Formats', ['formats'])).toBe(' Did you mean "formats"?')
})

it('reads environment variables', () => {
  expect(splitList(' a, b,,c ')).toEqual(['a', 'b', 'c'])
  expect(['1', 'true', 'yes'].map(isOn)).toEqual([true, true, true])
  expect([undefined, '', '0', 'false', 'FALSE'].map(isOn)).toEqual([false, false, false, false, false])
})

it('ignores options that are undefined', () => {
  expect(given({ a: undefined, b: false, c: 0 })).toEqual({ b: false, c: 0 })
})
