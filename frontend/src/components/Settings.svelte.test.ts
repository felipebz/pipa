// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The Go service's preferences, and what the dialog asked of it.
const go = vi.hoisted(() => {
  const calls: [string, unknown?][] = []
  const initial = () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true }, editor: { preset: 'auto', command: '' }, checkUpdates: true })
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
    OmpAutoUpdate: async () => false,
    SetOmpAutoUpdate: async (on: boolean) => void calls.push(['SetOmpAutoUpdate', on]),
    CheckPipaUpdate: async (now: boolean) => (calls.push(['CheckPipaUpdate', now]), found),
    OpenURL: async (url: string) => void calls.push(['OpenURL', url]),
    CheckOmpUpdate: async () => void calls.push(['CheckOmpUpdate']),
    InstallOmpUpdate: async () => void calls.push(['InstallOmpUpdate']),
    // omp's hideThinkingBlock, by profile; reads are kept apart from the writes.
    HideThinking: async (profile: string) => (thinkingReads.push(profile), hidden[profile] ?? false),
    SetHideThinking: async (profile: string, on: boolean) => {
      calls.push(['SetHideThinking', [profile, on]])
      hidden[profile] = on
    },
    // omp's thinkingTitles, by profile; the "old" profile stands for an omp without it.
    ThinkingTitles: async (profile: string) => {
      if (profile === 'old') throw 'Error: Unknown setting: thinkingTitles'
      return titles[profile] ?? false
    },
    SetThinkingTitles: async (profile: string, on: boolean) => {
      calls.push(['SetThinkingTitles', [profile, on]])
      if (profile === 'locked') throw 'Error: config.yml: permission denied'
      titles[profile] = on
    },
  }
  const found = { disabled: false, last: { at: 1, result: 'available', version: '9.1.0' }, notice: '9.1.0', url: 'https://example.test/v9.1.0' }
  const thinkingReads: string[] = []
  const hidden: Record<string, boolean> = {}
  const titles: Record<string, boolean> = {}
  return { calls, svc, thinkingReads, reset: () => (prefs = initial()) }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, errorText: String }))

import Settings from './Settings.svelte'
import { loadPrefs } from '../lib/prefs.svelte'
import { setLocale } from '../lib/i18n.svelte'
import { ompUpdates } from '../lib/ompUpdate.svelte'
import { pipaUpdates } from '../lib/pipaUpdate.svelte'
import { thinkingHidden } from '../lib/thinking.svelte'

const INFO = { version: '0.1.0', ompVersion: '19.8.2', ompPath: '/bin/omp', configDir: '/cfg/pipa' }
let cmp: Record<string, unknown> | null = null
let closed = 0

beforeEach(async () => {
  go.calls.length = 0
  go.reset()
  ompUpdates.status = { disabled: false, running: '', target: '', last: null }
  ompUpdates.error = ''
  pipaUpdates.status = { disabled: true, last: null, notice: '', url: '' }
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
  expect([...document.querySelectorAll('.sections .section')].map((b) => b.textContent?.trim())).toEqual(['General', 'Editor', 'Notifications', 'Accounts', 'Models', 'omp', 'About'])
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

test('Esc, a click outside and the × close it; a click inside does not', async () => {
  ;(document.querySelector('.box') as HTMLElement).click()
  expect(closed).toBe(0)
  document.querySelector('.box')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(closed).toBe(1)
  const dlg = document.querySelector('dialog')!
  dlg.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  dlg.click()
  expect(closed).toBe(2)
  // A press that starts inside (selecting text) and ends outside does not close it.
  document.querySelector('.box')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  dlg.click()
  expect(closed).toBe(2)
  ;(document.querySelector('.x') as HTMLElement).click()
  expect(closed).toBe(3)
})

test('reopening tabs is saved by the Go side', async () => {
  expect(box('set-reopen').checked).toBe(true)
  toggle(box('set-reopen'))
  await settle()
  expect(go.calls).toEqual([['SetPreferences', { reopenTabs: false }]])
  expect(box('set-reopen').checked).toBe(false)
})

test("the agent's suggestions of conversations are on until turned off", async () => {
  expect(box('set-suggest').checked).toBe(true)
  toggle(box('set-suggest'))
  await settle()
  expect(go.calls).toEqual([['SetPreferences', { suggestConversations: false }]])
  expect(box('set-suggest').checked).toBe(false)
})

test('the agent may schedule messages until turned off', async () => {
  expect(box('set-schedule').checked).toBe(true)
  toggle(box('set-schedule'))
  await settle()
  expect(go.calls).toEqual([['SetPreferences', { scheduleMessages: false }]])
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
  // This one also takes a tool from the agent.
  expect(box('set-notify-message').disabled).toBe(false)
})

test('hiding the reasoning reads and writes omp’s hideThinkingBlock in the profile of the tab on show', async () => {
  unmount(cmp!)
  cmp = mount(Settings, { target: document.body, props: { info: INFO, profile: 'work', onClose: () => {} } })
  await settle()
  expect(go.thinkingReads.at(-1)).toBe('work')
  expect(box('set-hide-thinking').checked).toBe(false)
  toggle(box('set-hide-thinking'))
  await settle()
  expect(go.calls).toEqual([['SetHideThinking', ['work', true]]])
  // The tabs of that profile follow at once.
  expect(thinkingHidden('work')).toBe(true)
  expect(thinkingHidden('')).toBe(false)
})

test('short titles of the reasoning are omp’s thinkingTitles, in the profile of the tab on show', async () => {
  const open = async (profile: string) => {
    unmount(cmp!)
    cmp = mount(Settings, { target: document.body, props: { info: INFO, profile, onClose: () => {} } })
    await settle()
    return box('set-thinking-titles')
  }
  const error = () => box('set-thinking-titles').closest('.row')!.querySelector('.error')?.textContent
  toggle(await open('work'))
  await settle()
  expect(go.calls).toEqual([['SetThinkingTitles', ['work', true]]])
  expect(error()).toBeUndefined()
  expect((await open('work')).checked).toBe(true)
  expect((await open('')).checked).toBe(false)

  // omp refuses to write it: its words, and the box as it was.
  toggle(await open('locked'))
  await settle()
  expect(error()).toBe('Error: config.yml: permission denied')
  expect(box('set-thinking-titles').checked).toBe(false)
  expect(box('set-hide-thinking').closest('.row')!.querySelector('.error')).toBeNull()

  // An omp without the setting says so, and there is nothing to switch.
  expect((await open('old')).disabled).toBe(true)
  expect(error()).toBe('Error: Unknown setting: thinkingTitles')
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

const updates = () => document.querySelector('.updates')?.textContent ?? ''
const button = (label: string) => [...document.querySelectorAll('.updates button')].find((b) => b.textContent === label) as HTMLElement | undefined

test('About: the last update check, a check now, and omp’s update.auto', async () => {
  section('About').click()
  await settle()
  expect(updates()).toContain('Not checked yet')
  expect(box('set-auto-update').checked).toBe(false)
  expect(button('Update')).toBeUndefined()

  button('Check now')!.click()
  await settle()
  ompUpdates.status = { disabled: false, running: 'check', target: '', last: null }
  await settle()
  expect(updates()).toContain('Checking…')
  expect(button('Check now')).toBeUndefined()

  ompUpdates.status = { disabled: false, running: '', target: '', last: { at: Date.now(), result: 'available', version: '19.9.0' } }
  await settle()
  expect(updates()).toContain('Version 19.9.0 available')
  button('Update')!.click()
  await settle()

  toggle(box('set-auto-update'))
  await settle()
  expect(go.calls).toEqual([['CheckOmpUpdate'], ['InstallOmpUpdate'], ['SetOmpAutoUpdate', true]])
  expect(box('set-auto-update').checked).toBe(true)
})

test('About: a failed update shows omp’s last line', async () => {
  ompUpdates.status = { disabled: false, running: '', target: '', last: { at: Date.now(), result: 'failed', message: 'Update failed: EACCES: permission denied' } }
  section('About').click()
  await settle()
  expect(updates()).toContain('Failed')
  expect(document.querySelector('.updates .error')?.textContent).toBe('Update failed: EACCES: permission denied')
})

test('About: an omp of its own (PIPA_OMP) is neither checked nor updated', async () => {
  ompUpdates.status = { disabled: true, running: '', target: '', last: null }
  section('About').click()
  await settle()
  expect(document.querySelector('.updates')).toBeNull()
  expect(document.querySelector('.content')?.textContent).toContain('PIPA_OMP is set')
})

test('About: a check for a new pipa now, the page of what it found, and the option', async () => {
  section('About').click()
  await settle()
  // A development build does not check.
  expect(document.querySelector('.content')?.textContent).toContain('Development build')
  expect(box('set-check-updates')).toBeNull()

  pipaUpdates.status = { disabled: false, last: { at: Date.now(), result: 'failed', message: 'GitHub: 403 Forbidden' }, notice: '', url: '' }
  await settle()
  expect(updates()).toContain('Failed')
  expect(updates()).toContain('GitHub: 403 Forbidden')
  expect(button('View on GitHub')).toBeUndefined()
  button('Check now')!.click()
  await settle()
  expect(updates()).toContain('Version 9.1.0 available')
  button('View on GitHub')!.click()
  expect(box('set-check-updates').checked).toBe(true)
  toggle(box('set-check-updates'))
  await settle()
  expect(go.calls).toEqual([
    ['CheckPipaUpdate', true],
    ['OpenURL', 'https://example.test/v9.1.0'],
    ['SetPreferences', { checkUpdates: false }],
    ['CheckPipaUpdate', false],
  ])
})
