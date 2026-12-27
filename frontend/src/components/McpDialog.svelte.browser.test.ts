// The MCP servers' screen by the keyboard alone, in a real browser: the focus goes into the
// add form and back to its button, and Esc leaves what is open before it leaves the screen.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  call: async () => ({}),
  svc: {
    McpPairs: async () => [{ key: 'TOKEN', value: 'MY_VAR' }],
    McpOAuth: async () => ({ clientId: '', clientSecret: '', scope: '', redirectUri: '', callbackPort: 0, callbackPath: '', prompt: '' }),
  },
  errorText: String,
}))

import McpDialog from './McpDialog.svelte'
import { TabState } from '../lib/tab.svelte'
import { guardFocus } from '../lib/focus'

guardFocus(window)

let app: Record<string, unknown> | null = null
let tab: TabState
beforeEach(() => page.viewport(900, 700))
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})
async function settle() {
  for (let i = 0; i < 6; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}
async function press(keys: string) {
  await userEvent.keyboard(keys)
  await settle()
}
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)
const named = (text: string, n = 0) => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent!.trim() === text)[n]
const at = () => document.activeElement
/** By the keyboard to a button of the screen. */
async function reach(el: () => HTMLElement) {
  for (let i = 0; i < 60 && at() !== el(); i++) await userEvent.keyboard('{Tab}')
  expect(at()).toBe(el())
}

async function open(list: string) {
  document.body.innerHTML = '<button id="opener">opener</button>'
  q('#opener')!.focus()
  tab = new TabState('tab-1', '/home/me/proj', {})
  tab.handle({ type: 'available_commands_update', commands: [{ name: 'mcp', subcommands: [{ name: 'list' }] }] })
  tab.mcp.show()
  await settle()
  tab.handle({ type: 'command_output', text: list })
  app = mount(McpDialog, { target: document.body, props: { tab, home: '/home/me' } })
  await settle()
}
const LIST = 'files | stdio | enabled | npx [user]\nweb | http | enabled | https://ex.com/mcp [project]'

test.each([
  ['Esc', LIST, () => press('{Escape}')],
  ['Back', LIST, async () => (await reach(() => named('Back')), await press('{Enter}'))],
  ['Esc, from an empty list', 'No MCP servers configured.', () => press('{Escape}')],
])('adding a server starts at its name; %s goes back to the button, and the form keeps what was typed', async (_how, list, back) => {
  await open(list)
  await reach(() => named('Add server'))
  await press('{Enter}')
  const name = () => q<HTMLInputElement>('.form input')!
  expect(at()).toBe(name())
  await press('docs')
  await back()
  expect(q('.form')).toBeNull()
  expect(tab.mcp.open).toBe(true)
  expect(at()).toBe(named('Add server'))
  await press('{Enter}')
  expect(name().value).toBe('docs')
  expect(at()).toBe(name())
  await press('{Escape}{Escape}')
  expect(tab.mcp.open).toBe(false)
})

test('Esc closes an edit with nothing changed and gives the focus back; the next one closes the screen', async () => {
  await open(LIST)
  await reach(() => named('Edit'))
  await press('{Enter}')
  expect(q('.edit .pair')).not.toBeNull()
  await reach(() => q('.edit .pair input')!)
  await press('{Escape}')
  expect(q('.edit')).toBeNull()
  expect(tab.mcp.open).toBe(true)
  expect(at()).toBe(named('Edit'))
  await press('{Escape}')
  expect(tab.mcp.open).toBe(false)
})

test('an edit with changes is not lost to Esc, to closing the screen, nor to another edit, without a yes', async () => {
  await open(LIST)
  await reach(() => named('Edit'))
  await press('{Enter}')
  const key = () => q<HTMLInputElement>('.edit .pair input')!
  await reach(key)
  await press('{End}2')

  // Esc, and Esc again: back to the field, as it was.
  await press('{Escape}')
  expect(q('.edit [role="alertdialog"]')!.textContent).toContain('Discard the changes to files?')
  expect(at()).toBe(named('Keep editing'))
  await press('{Escape}')
  expect(q('[role="alertdialog"]')).toBeNull()
  expect(key().value).toBe('TOKEN2')
  expect(at()).toBe(key())

  // The screen's own button.
  const close = () => q('[aria-label="Close"]')!
  await reach(close)
  await press('{Enter}')
  expect(tab.mcp.open).toBe(true)
  await press('{Enter}')
  expect(key().value).toBe('TOKEN2')
  expect(at()).toBe(close())

  // Another server's edit, which opens once the changes are given up.
  await reach(() => named('Edit', 1))
  await press('{Enter}')
  expect(q('.edit [role="alertdialog"]')).not.toBeNull()
  await press('{Tab}{Enter}')
  expect(document.querySelectorAll('.edit')).toHaveLength(1)
  expect(key().value).toBe('TOKEN')
  expect(q('.edit')!.closest('.row')!.textContent).toContain('web')

  await reach(key)
  await press('3{Escape}{Tab}{Enter}')
  expect(q('.edit')).toBeNull()
  expect(at()).toBe(named('Edit', 1))
  expect(tab.mcp.open).toBe(true)
})

test('an edit with changes under the add form: closing the screen brings the edit back to ask', async () => {
  await open(LIST)
  await reach(() => named('Edit'))
  await press('{Enter}')
  await reach(() => q('.edit .pair input')!)
  await press('{End}2')
  await reach(() => named('Add server'))
  await press('{Enter}')
  await reach(() => q('[aria-label="Close"]')!)
  await press('{Enter}')
  expect(q('.edit [role="alertdialog"]')).not.toBeNull()
  await press('{Tab}{Enter}')
  expect(tab.mcp.open).toBe(false)
})
