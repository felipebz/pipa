import { expect, test, vi } from 'vitest'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'pt-BR' }, t: (key: string) => key }))

import { i18n } from './i18n.svelte'
import { relTime, stamp, tokenRate } from './format'

test.each([
  ['pt-BR', ['time.now', '59 min', '23 h', '6 d', '16 dez', 'dez 2025']],
  ['en', ['time.now', '59 min', '23 h', '6 d', 'Dec 16', 'Dec 2025']],
])('how long ago is short in %s: past a week the day, in another year the month', (locale, want) => {
  vi.useFakeTimers({ now: new Date(2026, 11, 27, 12, 0) })
  i18n.locale = locale as typeof i18n.locale
  try {
    const ago = [new Date(2026, 11, 27, 11, 59, 30), new Date(2026, 11, 27, 11, 1), new Date(2026, 11, 26, 13), new Date(2026, 11, 21, 11), new Date(2026, 11, 16), new Date(2025, 11, 31)]
    expect(ago.map(relTime)).toEqual(want)
  } finally {
    i18n.locale = 'pt-BR'
    vi.useRealTimers()
  }
})

test('a message sent today shows its time; earlier ones, the day; other years, the year', () => {
  const now = new Date(2026, 11, 18, 15, 0)
  expect(stamp(new Date(2026, 11, 18, 9, 5).getTime(), now)).toBe('09:05')
  expect(stamp(new Date(2026, 11, 17, 23, 59).getTime(), now)).toBe('17 de dez., 23:59')
  expect(stamp(new Date(2025, 0, 3, 8, 0).getTime(), now)).toBe('3 de jan. de 2025, 08:00')
})

test('a rate is whole from 10 up, with one decimal below; none without tokens, without a duration or under 100 ms', () => {
  expect(tokenRate(820, 13_200)).toBe('62')
  expect(tokenRate(84, 10_000)).toBe('8.4')
  expect(tokenRate(996, 100_000)).toBe('10')
  expect(tokenRate(10, 100)).toBe('100')
  expect(tokenRate(10, 99.9)).toBe('')
  expect(tokenRate(0, 5000)).toBe('')
  expect(tokenRate(undefined, 5000)).toBe('')
  expect(tokenRate(820, undefined)).toBe('')
  expect(tokenRate(820, NaN)).toBe('')
})
