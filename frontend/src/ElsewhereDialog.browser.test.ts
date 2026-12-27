// A conversation whose folder is gone, in a real browser: every way to it asks
// where it goes on, and an open tab keeps what it has.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = {
    closed: (_tab: string, _reason: string) => {},
    restarted: (_tab: string, _state: unknown, _fresh: boolean, _plan: string, _move: string) => {},
    search: (_batch: unknown) => {},
  }
  return { overrides, svc, emit }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string) => (command === 'get_state' ? { sessionFile: go.svc.files?.[tab as never] } : null),
    respond: async () => {},
    onFrames: off,
    onClosed: (fn: typeof go.emit.closed) => ((go.emit.closed = fn), () => {}),
    onSlept: () => () => {},
    onWoke: () => () => {},
    onRestarting: off,
    onRestarted: (fn: typeof go.emit.restarted) => ((go.emit.restarted = fn), () => {}),
    onCloseRequested: off,
    onActivateTab: off,
    onLaunched: off,
    onSessionsChanged: off,
    onSearch: (fn: typeof go.emit.search) => ((go.emit.search = fn), () => {}),
    onFocusChanged: off,
    onSSHQuestion: off,
    onHostSessions: off,
    onGateway: off,
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import { setLocale } from './lib/i18n.svelte'

const S = '/agent/sessions'
const LOST = { file: `${S}/wt/lost.jsonl`, cwd: '/wt/one', title: 'The lost one', preview: '', modified: '2026-01-01T00:00:00Z', model: '', size: 1, branches: 1, profile: '' }
let app: Record<string, unknown> | null = null
let opened: string[][]
let continued: string[][]
let picks: string[]
let there: Set<string>

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('pipa.scope', 'all')
  setLocale('en')
  opened = []
  continued = []
  picks = []
  there = new Set(['/work/proj', '/work/other'])
  const o = go.overrides
  for (const k of Object.keys(o)) delete o[k]
  const files: Record<string, string> = {}
  ;(o as Record<string, unknown>).files = files
  o.Info = async () => ({ locale: 'en', ompVersion: '1.2.3', home: '/home/me' })
  o.StartupFolders = async () => []
  o.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  o.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  o.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: `${S}/proj/a.jsonl`, title: 'The open tab', approval: '' }], active: 0, dropped: [] })
  let n = 0
  const open = (cwd: string, file: string, profile: string) => {
    if (!there.has(cwd)) throw `folder(gone): ${cwd}`
    const id = `tab-${++n}`
    files[id] = file || `${S}/new-${n}.jsonl`
    return { id, cwd, profile, state: { sessionFile: files[id] }, planLost: '', moveLost: '' }
  }
  o.OpenTab = (async (...a: string[]) => (opened.push(a.slice(0, 4)), open(a[0], a[1], a[2]))) as never
  o.ContinueSession = (async (...a: string[]) => (continued.push(a), open(a[0], a[1] && `${S}/moved/lost.jsonl`, a[2]))) as never
  o.PickFolder = async () => picks.shift() ?? ''
  o.Messages = async () => [{ role: 'user', content: 'what the tab shows', timestamp: 1 }]
  o.Changes = async () => ({ repo: true, root: '/work/proj', prefix: '', files: [] })
  o.Sessions = async () => [LOST]
  o.SessionFamily = async () => [`${S}/proj`, `${S}/wt`]
  await page.viewport(1100, 700)
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle(ms = 0) {
  await new Promise((r) => setTimeout(r, ms))
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}
async function start() {
  app = mount(App, { target: document.body })
  await settle(30)
  await settle()
}
const dialog = () => document.querySelector<HTMLElement>('dialog[open]')
const button = (text: string, root: ParentNode | null = dialog()) => [...root!.querySelectorAll('button')].find((b) => b.textContent!.trim() === text)!
const target = () => dialog()!.querySelectorAll('dd')[1].textContent
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const saved = () => document.querySelector<HTMLElement>('.side .scroll > .item')!
const main = () => document.querySelector('main')!
const GO = 'Continue in this folder'

test('from the list, a tab of the same repository suggests its folder: Enter goes on there', async () => {
  await start()
  saved().focus()
  await userEvent.keyboard('{Enter}')
  await settle()
  expect(dialog()!.textContent).toContain('/wt/one')
  expect(target()).toBe('/work/proj')
  expect(document.activeElement).toBe(button(GO))
  expect(document.querySelector('.toast')).toBeNull()
  await userEvent.keyboard('{Enter}')
  await settle()
  expect(dialog()).toBeNull()
  expect(continued).toEqual([['/work/proj', LOST.file, '', '']])
  expect(document.querySelectorAll('.side .tabs .item').length).toBe(2)
})

test('a tab of another repository suggests nothing: the user picks, and may pick again', async () => {
  go.overrides.SessionFamily = async () => [`${S}/proj`]
  picks = ['', '/work/no', '/work/other']
  await start()
  await userEvent.click(saved())
  await settle()
  expect([target(), button(GO).disabled]).toEqual(['No folder chosen', true])
  expect(document.activeElement).toBe(button('Choose a folder…'))
  await userEvent.keyboard('{Enter}')
  await settle()
  expect(button(GO).disabled).toBe(true)
  await userEvent.click(button('Choose a folder…'))
  await settle()
  expect(target()).toBe('/work/no')
  await userEvent.click(button('Choose another…'))
  await settle()
  expect([target(), document.activeElement]).toEqual(['/work/other', button(GO)])
  await userEvent.click(button(GO))
  await settle()
  expect(continued).toEqual([['/work/other', LOST.file, '', '']])
})

test('cancelled, nothing is opened, and the focus goes back to the list', async () => {
  await start()
  saved().focus()
  await userEvent.keyboard('{Enter}')
  await settle()
  await userEvent.keyboard('{Escape}')
  await settle()
  expect([dialog(), continued, document.querySelectorAll('.side .tabs .item').length]).toEqual([null, [], 1])
  expect(composer()).not.toBeNull()
})

test('a folder that cannot be looked at, or whose disk is away, says so and offers nothing', async () => {
  const open = go.overrides.OpenTab as unknown as (...a: string[]) => Promise<unknown>
  for (const [why, says] of [
    ['folder(closed): stat /wt/one: permission denied', 'could not be accessed.\n\nstat /wt/one: permission denied'],
    ['folder(unmounted): /mnt/nas', 'is on /mnt/nas, which is not mounted now.'],
  ]) {
    go.overrides.OpenTab = (async (...a: string[]) => (a[1] === LOST.file ? Promise.reject(why) : open(...a))) as never
    await start()
    await userEvent.click(saved())
    await settle()
    expect(dialog()).toBeNull()
    expect(document.querySelector('.toast')!.textContent).toContain(says)
    unmount(app!)
    app = null
    document.body.innerHTML = ''
  }
})

test('a folder with no conversation to open says it is gone in the interface’s language', async () => {
  setLocale('pt-BR')
  go.overrides.Info = async () => ({ locale: 'pt-BR', home: '/home/me' })
  go.overrides.StartupFolders = async () => ['/work/no']
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  await start()
  expect(dialog()).toBeNull()
  expect(main().textContent).toContain('A pasta /work/no não existe mais.')
})

test('omp leaves the file where it was: the tab says why', async () => {
  const go_on = go.overrides.ContinueSession as unknown as (...a: string[]) => Promise<object>
  go.overrides.ContinueSession = (async (...a: string[]) => ({ ...(await go_on(...a)), moveLost: 'Move failed: no space.' })) as never
  await start()
  await userEvent.click(saved())
  await settle()
  await userEvent.click(button(GO))
  await settle()
  expect(main().textContent).toContain('omp left its file')
  expect(main().textContent).toContain('Move failed: no space.')
  expect(composer().disabled).toBe(false)
})

describe('an open tab', () => {
  test('stops for the right reason, tries again, and goes on elsewhere with its draft', async () => {
    const restarts: string[] = []
    go.overrides.RestartTab = (async (id: string) => {
      restarts.push(id)
      throw 'folder(gone): /work/proj'
    }) as never
    go.overrides.ContinueTab = (async (...a: string[]) => void continued.push(a)) as never
    picks = ['/work/other']
    await start()
    await userEvent.fill(composer(), 'half a thought')
    go.emit.closed('tab-1', 'folder(gone): /work/proj')
    await settle()
    expect(main().textContent).toContain('The folder /work/proj no longer exists.')
    expect(main().textContent).not.toContain('folder(gone)')
    expect(main().textContent).not.toContain('omp process exited')
    await userEvent.click(button('Try again', main()))
    await settle()
    expect([restarts, document.querySelector('.toast')!.textContent]).toEqual([['tab-1'], expect.stringContaining('no longer exists')])
    await userEvent.click(button('Continue in another folder…', main()))
    await settle()
    // The tab on show is the one that lost it: there is nothing to suggest.
    expect(target()).toBe('No folder chosen')
    await userEvent.keyboard('{Enter}')
    await settle()
    await userEvent.keyboard('{Enter}')
    await settle()
    expect(continued).toEqual([['tab-1', '/work/other']])
    go.emit.restarted('tab-1', { sessionFile: `${S}/other/a.jsonl` }, false, '', '')
    await settle()
    expect(button('Try again', main())).toBeUndefined()
    expect(composer().value).toBe('half a thought')
    expect(document.querySelector('.head')!.textContent).toContain('/work/other')
  })

  test('one reopened at the start asks nothing until told to, and keeps its place', async () => {
    there.delete('/work/proj')
    picks = ['/work/other']
    await start()
    expect(dialog()).toBeNull()
    expect(main().textContent).toContain('The folder /work/proj no longer exists.')
    await userEvent.click(button('Continue in another folder…', main()))
    await settle()
    await userEvent.keyboard('{Enter}')
    await settle()
    await userEvent.keyboard('{Enter}')
    await settle()
    expect(continued).toEqual([['/work/other', `${S}/proj/a.jsonl`, '', '']])
    expect(document.querySelectorAll('.side .tabs .item').length).toBe(1)
    expect(composer()).not.toBeNull()
  })
})

test.each(['en', 'pt-BR'] as const)('fits a small window (%s)', async (locale) => {
  setLocale(locale)
  go.overrides.Info = async () => ({ locale, home: '/home/me' })
  const cwd = `/home/me/${'a-long-folder-name/'.repeat(12)}end`
  go.overrides.Sessions = async () => [{ ...LOST, cwd }]
  await start()
  await userEvent.click(saved())
  await page.viewport(720, 480)
  await settle()
  const box = dialog()!.querySelector('.box')!.getBoundingClientRect()
  expect(box.bottom).toBeLessThanOrEqual(480)
  expect(box.right).toBeLessThanOrEqual(720)
  const tops = new Set([...dialog()!.querySelectorAll('.actions button')].map((b) => Math.round(b.getBoundingClientRect().top)))
  expect(tops.size).toBe(1)
})
