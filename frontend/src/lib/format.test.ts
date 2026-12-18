import { expect, test, vi } from 'vitest'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'pt-BR' }, t: (key: string) => key }))

import { stamp } from './format'

test('a message sent today shows its time; earlier ones, the day; other years, the year', () => {
  const now = new Date(2026, 11, 18, 15, 0)
  expect(stamp(new Date(2026, 11, 18, 9, 5).getTime(), now)).toBe('09:05')
  expect(stamp(new Date(2026, 11, 17, 23, 59).getTime(), now)).toBe('17 de dez., 23:59')
  expect(stamp(new Date(2025, 0, 3, 8, 0).getTime(), now)).toBe('3 de jan. de 2025, 08:00')
})
