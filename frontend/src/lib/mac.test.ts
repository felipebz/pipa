import { expect, test } from 'vitest'
import { keyNames, mod } from './mac'
import en from './locales/en'
import ptBR from './locales/pt-BR'

test('names the shortcuts as a Mac does, and leaves them elsewhere', () => {
  expect(keyNames('Close (Ctrl+W)', true)).toBe('Close (⌘W)')
  expect(keyNames('Ctrl+Shift+T brings it back', true)).toBe('⇧⌘T brings it back')
  expect(keyNames('Ctrl+= and Ctrl+- change it', true)).toBe('⌘= and ⌘- change it')
  expect(keyNames('Settings (Ctrl+,)', true)).toBe('Settings (⌘,)')
  expect(keyNames('Ctrl O', true)).toBe('⌘O')
  expect(keyNames('(Ctrl+click: show in folder)', true)).toBe('(⌘-click: show in folder)')
  expect(keyNames('Alt+Enter: queue', true)).toBe('⌥Enter: queue')
  expect(keyNames('Close (Ctrl+W)', false)).toBe('Close (Ctrl+W)')
  for (const s of [...Object.values(en), ...Object.values(ptBR)]) expect(keyNames(s, true), s).not.toMatch(/Ctrl|Alt\+/)
})

test('the shortcut key is Command on a Mac, where Ctrl is left to the text field', () => {
  const key = (held: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, ...held }) as KeyboardEvent
  expect(mod(key({ metaKey: true }), true)).toBe(true)
  expect(mod(key({ ctrlKey: true }), true)).toBe(false)
  expect(mod(key({ ctrlKey: true }), false)).toBe(true)
})
