// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createRawSnippet, flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => ({ PickFolder: vi.fn(async (_title: string) => '') }))
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => null), svc: new Proxy(go, { get: (o, k) => Reflect.get(o, k) ?? (async () => null) }), errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p?.dir ? `${key} ${p.dir}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))

import ConversationHeader from './ConversationHeader.svelte'
import { TabState } from '../lib/tab.svelte'
import type { Room } from '../lib/room.svelte'

let app: Record<string, unknown> | null = null
let tab: TabState
beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 4; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

function show(extra: string[] | null, commands = ['dirs', 'add-dir', 'remove-dir'], host = '') {
  tab = new TabState('t', '/home/me/app', {}, '', host)
  tab.handle({ type: 'available_commands_update', commands: commands.map((name) => ({ name })) })
  tab.dirs.list = extra && { main: '/home/me/app', extra }
  const add = vi.spyOn(tab.dirs, 'add').mockResolvedValue()
  const remove = vi.spyOn(tab.dirs, 'remove').mockResolvedValue()
  const room = { sidebarShown: true, panelShown: false, togglePanel: () => {}, openPanel: () => {} } as unknown as Room
  app = mount(ConversationHeader, {
    target: document.body,
    props: { tab, room, home: '/home/me', multiProfile: false, sidebarButton: createRawSnippet(() => ({ render: () => '<i></i>' })), onOpenTree: () => {}, onWorktree: () => {}, onRemoveWorktree: () => {}, onProfileChanged: () => {} },
  })
  flushSync()
  return { add, remove }
}
const plus = () => document.querySelector<HTMLButtonElement>('.path .dirs')
const more = () => document.querySelector<HTMLButtonElement>('.pop > .chip[aria-label="app.more"]')
const menu = () => document.querySelector<HTMLElement>('[aria-label="dirs.title"]')
const item = (root: ParentNode, text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)
const open = (b: HTMLButtonElement | null) => (b!.click(), flushSync())

test('with folders added, "+N" follows the folder and lists them: the working directory stays, the others can go', () => {
  const { remove } = show(['/home/me/lib', '/srv/data'])
  expect(plus()?.textContent).toBe('+2')
  expect(plus()?.title).toBe('dirs.more 2')
  // The way to add one is in the list: "⋯" has none of it.
  expect(more()).toBeNull()
  open(plus())
  expect([...menu()!.querySelectorAll('.row .path')].map((p) => p.textContent)).toEqual(['~/app', '~/lib', '/srv/data'])
  const rows = [...menu()!.querySelectorAll('.row')]
  expect(rows.map((r) => r.querySelector('button')?.textContent)).toEqual([undefined, 'dirs.remove', 'dirs.remove'])
  expect(rows[0].textContent).toContain('dirs.working')
  rows[2].querySelector('button')!.click()
  expect(remove).toHaveBeenCalledWith('/srv/data')
})

test('"Add folder…" asks for one with the folder dialog, and closes the list; a cancelled dialog adds none', async () => {
  const { add } = show(['/home/me/lib'])
  open(plus())
  item(menu()!, 'dirs.add')!.click()
  await settle()
  expect(go.PickFolder).toHaveBeenCalledWith('dirs.pick')
  expect(add).not.toHaveBeenCalled()
  expect(menu()).toBeNull()
  go.PickFolder.mockResolvedValueOnce('/srv/my data')
  open(plus())
  item(menu()!, 'dirs.add')!.click()
  await settle()
  expect(add).toHaveBeenCalledWith('/srv/my data')
})

test('without any, there is no "+N": the way to add one is in "⋯"', async () => {
  const { add } = show([])
  expect(plus()).toBeNull()
  open(more())
  go.PickFolder.mockResolvedValueOnce('/srv/data')
  item(document.querySelector('.hmenu')!, 'dirs.add')!.click()
  await settle()
  expect(add).toHaveBeenCalledWith('/srv/data')
  expect(document.querySelector('.hmenu')).toBeNull()
})

test('nothing shows while the folders are not known, or on an omp that cannot change them', () => {
  show(null)
  expect(plus()).toBeNull()
  expect(more()).toBeNull()
  unmount(app!)
  show([], ['dirs'])
  expect(more()).toBeNull()
})

test('during a reply the buttons are off, and their hint says why', () => {
  show(['/home/me/lib'])
  open(plus())
  const buttons = () => [item(menu()!, 'dirs.remove')!, item(menu()!, 'dirs.add')!]
  expect(buttons().map((b) => [b.disabled, b.title])).toEqual([
    [false, 'dirs.removeHint /home/me/lib'],
    [false, 'dirs.addHint'],
  ])
  tab.busy = true
  flushSync()
  expect(buttons().map((b) => [b.disabled, b.title, b.parentElement!.title])).toEqual([
    [true, 'dirs.busy', 'dirs.busy'],
    [true, 'dirs.busy', 'dirs.busy'],
  ])
  unmount(app!)
  show([])
  tab.busy = true
  flushSync()
  open(more())
  const add = item(document.querySelector('.hmenu')!, 'dirs.add')!
  expect([add.disabled, add.title, add.parentElement!.title]).toEqual([true, 'dirs.busy', 'dirs.busy'])
})

test('the list belongs to its tab, and Esc closes it', () => {
  show(['/home/me/lib'])
  open(plus())
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  flushSync()
  expect(menu()).toBeNull()
})

test('a tab on another machine names it, and offers nothing that would act on this one', () => {
  show([], ['dirs', 'add-dir', 'remove-dir', 'mcp', 'plugins', 'marketplace'], 'box')
  expect(document.querySelector('.path')?.textContent?.trim()).toBe('box:~/app')
  expect(item(document, 'changes.title')).toBeUndefined()
  expect(item(document, 'app.subagents')).toBeDefined()
  expect(more()).toBeNull()
})
