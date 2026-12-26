// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => ({
  svc: {
    ExportSession: vi.fn(async (_file: string) => '/home/u/Downloads/omp-session-s1.html'),
    ExportTab: vi.fn(async (_tab: string) => '/home/u/Downloads/omp-session-s1.html'),
    OpenExport: vi.fn(async (_path: string, _inFolder: boolean) => {}),
  },
}))
vi.mock('../lib/bridge', () => ({ svc: go.svc, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import SessionMenu from './SessionMenu.svelte'
import Toasts from './Toasts.svelte'
import { sessionMenu } from '../lib/sessionMenu.svelte'
import { appToasts } from '../lib/appToasts.svelte'

let app: Record<string, unknown>[] = []
beforeEach(() => {
  vi.clearAllMocks()
  appToasts.list = []
  sessionMenu.hide()
  app = [mount(SessionMenu, { target: document.body }), mount(Toasts, { target: document.body, props: { tab: null, onUpdateDetails: () => {} } })]
})
afterEach(() => {
  app.forEach((a) => unmount(a))
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 4; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
const rightClick = (tab?: string) => {
  const e = new MouseEvent('contextmenu', { clientX: 40, clientY: 60, cancelable: true, bubbles: true })
  sessionMenu.show(e, '/s/s1.jsonl', tab)
  return e
}
const item = () => document.querySelector<HTMLButtonElement>('[role="menuitem"]')!
const toasts = () => [...document.querySelectorAll('.toast')]

test('a right click on a conversation opens the menu in place of the system\'s; a row with no file opens none', async () => {
  const none = new MouseEvent('contextmenu', { cancelable: true })
  sessionMenu.show(none, undefined)
  await settle()
  expect(none.defaultPrevented).toBe(false)
  expect(document.querySelector('[role="menu"]')).toBeNull()

  const e = rightClick()
  await settle()
  expect(e.defaultPrevented).toBe(true)
  expect(item().textContent).toBe('session.exportHtml')
  expect(document.activeElement).toBe(document.querySelector('[role="menu"]'))
})

test('Cancel in the save dialog does nothing: no notice, nothing opened', async () => {
  go.svc.ExportSession.mockResolvedValueOnce('')
  rightClick()
  await settle()
  item().click()
  await settle()
  expect(go.svc.ExportSession).toHaveBeenCalledWith('/s/s1.jsonl')
  expect(toasts()).toHaveLength(0)
  expect(document.querySelector('[role="menu"]')).toBeNull()
})

test('an exported page is told with Open and Show in folder, which act on the page', async () => {
  rightClick()
  await settle()
  item().click()
  await settle()
  const [toast] = toasts()
  expect(toast.textContent).toContain('export.done')
  const button = (label: string) => [...toast.querySelectorAll('button')].find((b) => b.textContent === label)!
  button('export.open').click()
  await settle()
  expect(go.svc.OpenExport).toHaveBeenCalledWith('/home/u/Downloads/omp-session-s1.html', false)
  expect(toasts()).toHaveLength(0)

  rightClick()
  await settle()
  item().click()
  await settle()
  ;[...toasts()[0].querySelectorAll('button')].find((b) => b.textContent === 'export.show')!.click()
  await settle()
  expect(go.svc.OpenExport).toHaveBeenCalledWith('/home/u/Downloads/omp-session-s1.html', true)
})

test('a failure says omp\'s own words', async () => {
  go.svc.ExportSession.mockRejectedValueOnce(new Error('Session file is empty'))
  rightClick()
  await settle()
  item().click()
  await settle()
  expect(toasts()).toHaveLength(1)
  expect(toasts()[0].classList.contains('error')).toBe(true)
  expect(toasts()[0].textContent).toContain('Session file is empty')
  expect(go.svc.OpenExport).not.toHaveBeenCalled()
})

test('the conversation of an open tab is exported by its tab, which says where it is', async () => {
  rightClick('tab-1')
  await settle()
  document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  await settle()
  expect(go.svc.ExportTab).toHaveBeenCalledWith('tab-1')
  expect(go.svc.ExportSession).not.toHaveBeenCalled()
})
