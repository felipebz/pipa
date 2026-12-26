// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ svc: { CancelSearch: async () => {}, SearchMessages: async () => {} }, errorText: String, onSearch: () => () => {} }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import FolderScreen from './FolderScreen.svelte'
import { sessionMenu } from '../lib/sessionMenu.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  sessionMenu.hide()
})

test('a right click on a conversation of the folder, open or saved, offers its file\'s menu in place of the system\'s', async () => {
  const sessions = [
    { file: '/s/open.jsonl', title: 'Open one', preview: '', branches: 1, modified: new Date(), model: '' },
    { file: '/s/saved.jsonl', title: 'Saved one', preview: '', branches: 1, modified: new Date(), model: '' },
  ]
  app = mount(FolderScreen, {
    target: document.body,
    props: { dir: '/w', home: '/home', sessions, openFiles: new Set(['/s/open.jsonl']), multiProfile: false, canGoBack: false, onNew: () => {}, onOpenHost: () => {}, onOpen: () => {}, onOpenResult: () => {}, onBack: () => {} },
  })
  await tick()
  flushSync()
  const rows = [...document.querySelectorAll<HTMLElement>('.row')]
  expect(rows).toHaveLength(2)
  for (const [i, file] of ['/s/open.jsonl', '/s/saved.jsonl'].entries()) {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 20 })
    rows[i].dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(sessionMenu.at).toEqual({ file, tab: '', x: 10, y: 20 })
    sessionMenu.hide()
  }
})
