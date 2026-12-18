// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The Go service's preferences, and what the dialog asked of it.
const go = vi.hoisted(() => {
  const calls: [string, unknown?][] = []
  const initial = () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true }, editor: { preset: 'auto', command: '' } })
  let prefs = initial()
  const svc = {
    Preferences: async () => prefs,
    SetPreferences: async (c: Partial<typeof prefs>) => {
      calls.push(['SetPreferences', c])
      prefs = { ...prefs, ...c }
      return prefs
    },
    OpenConfigDir: async () => void calls.push(['OpenConfigDir']),
    Editors: async () => [
      { id: 'vscode', name: 'VS Code', available: false },
      { id: 'zed', name: 'Zed', available: true },
    ],
  }
  return { calls, svc, reset: () => (prefs = initial()) }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, errorText: String }))

import Settings from './Settings.svelte'
import { loadPrefs } from '../lib/prefs.svelte'
import { setLocale } from '../lib/i18n.svelte'

const INFO = { version: '0.1.0', ompVersion: '19.8.2', ompPath: '/bin/omp', configDir: '/cfg/pipa' }
let cmp: Record<string, unknown> | null = null
let closed = 0

beforeEach(async () => {
  go.calls.length = 0
  go.reset()
  closed = 0
  setLocale('en')
  await loadPrefs()
  cmp = mount(Settings, { target: document.body, props: { info: INFO, onClose: () => closed++ } })
  flushSync()
})

afterEach(() => {
  if (cmp) unmount(cmp)
  cmp = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

const heading = () => document.querySelector('#settings-section')?.textContent
const section = (label: string) => [...document.querySelectorAll('.sections .section')].find((b) => b.textContent?.trim() === label) as HTMLElement
const box = (id: string) => document.getElementById(id) as HTMLInputElement

function toggle(input: HTMLInputElement) {
  input.checked = !input.checked
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

test('the sections switch from the list', async () => {
  expect([...document.querySelectorAll('.sections .section')].map((b) => b.textContent?.trim())).toEqual(['General', 'Editor', 'Notifications', 'Accounts', 'About'])
  expect(heading()).toBe('General')
  section('Notifications').click()
  await settle()
  expect(heading()).toBe('Notifications')
  expect(box('set-notify')).not.toBeNull()
  section('About').click()
  await settle()
  expect(document.querySelector('.about')?.textContent).toContain('19.8.2')
  expect(document.querySelector('.about')?.textContent).toContain('/cfg/pipa')
})

test('Esc and a click outside close it; a click inside does not', async () => {
  ;(document.querySelector('.box') as HTMLElement).click()
  expect(closed).toBe(0)
  document.querySelector('.box')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(closed).toBe(1)
  ;(document.querySelector('.scrim') as HTMLElement).click()
  expect(closed).toBe(2)
})

test('reopening tabs is saved by the Go side', async () => {
  expect(box('set-reopen').checked).toBe(true)
  toggle(box('set-reopen'))
  await settle()
  expect(go.calls).toEqual([['SetPreferences', { reopenTabs: false }]])
  expect(box('set-reopen').checked).toBe(false)
})

test('each notification setting is saved, and the kinds wait while they are off', async () => {
  section('Notifications').click()
  await settle()
  toggle(box('set-notify-waiting'))
  await settle()
  toggle(box('set-notify'))
  await settle()
  expect(go.calls).toEqual([
    ['SetPreferences', { notify: { enabled: true, done: true, waiting: false, error: true } }],
    ['SetPreferences', { notify: { enabled: false, done: true, waiting: false, error: true } }],
  ])
  expect(box('set-notify-done').disabled).toBe(true)
})

test('the language changes the interface at once', async () => {
  const select = document.getElementById('set-locale') as HTMLSelectElement
  select.value = 'pt-BR'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(heading()).toBe('Geral')
  expect(document.querySelector('#settings-title')?.textContent).toBe('Configurações')
  expect(localStorage.getItem('pipa.locale')).toBe('pt-BR')
})

test('the config folder opens from About', async () => {
  section('About').click()
  await settle()
  ;([...document.querySelectorAll('.about button')].find((b) => b.textContent === 'Open folder') as HTMLElement).click()
  await settle()
  expect(go.calls).toEqual([['OpenConfigDir']])
})

test('the editor: automatic names what it found, a preset or a custom command is saved', async () => {
  section('Editor').click()
  await settle()
  const select = document.getElementById('set-editor') as HTMLSelectElement
  expect([...select.options].map((o) => o.textContent)).toEqual(['Automatic (Zed)', 'VS Code (not found)', 'Zed', 'Custom'])
  expect(select.value).toBe('auto')
  expect(document.getElementById('set-editor-command')).toBeNull()

  select.value = 'zed'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  select.value = 'custom'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  const command = document.getElementById('set-editor-command') as HTMLInputElement
  command.value = 'hx {file}:{line}'
  command.dispatchEvent(new Event('input', { bubbles: true }))
  command.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.calls).toEqual([
    ['SetPreferences', { editor: { preset: 'zed', command: '' } }],
    ['SetPreferences', { editor: { preset: 'custom', command: '' } }],
    ['SetPreferences', { editor: { preset: 'custom', command: 'hx {file}:{line}' } }],
  ])
})
