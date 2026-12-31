// What is scheduled in a conversation, in a real browser: its chip in the
// composer's bar and the chip's menu, in the narrowest window too.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = { frames: (_tab: string, _frames: unknown[]) => {} }
  return { overrides, svc, emit, prompt: async (_tab: string, _message: string): Promise<unknown> => null }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string, params?: { message: string }) => (command === 'get_state' ? { sessionFile: `/s/${tab}.jsonl` } : command === 'prompt' ? go.prompt(tab, params!.message) : null),
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onClosed: off,
    onSlept: () => () => {},
    onWoke: () => () => {},
    onRestarting: off,
    onRestarted: off,
    onCloseRequested: off,
    onActivateTab: off,
    onLaunched: off,
    onSessionsChanged: off,
    onSearch: off,
    onFocusChanged: off,
    onSSHQuestion: off,
    onHostSessions: off,
    onGateway: off,
    onSchedules: () => () => {},
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import { setLocale } from './lib/i18n.svelte'
import { settle, until } from './test-settle'


let app: Record<string, unknown> | null = null
let paused = ''
beforeEach(() => {
  localStorage.clear()
  setLocale('pt-BR')
  const o = go.overrides
  for (const k of Object.keys(o)) delete o[k]
  o.Info = async () => ({ locale: 'pt-BR', ompVersion: '1.2.3', home: '/home/me' })
  o.StartupFolders = async () => []
  o.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  o.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  o.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/tab-1.jsonl', title: 'The open tab' }], active: 0, dropped: [] })
  o.OpenTab = async (cwd: unknown) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/tab-1.jsonl', model: { id: 'm', name: 'A model with a long name' }, thinkingLevel: 'high', contextUsage: { tokens: 1000, contextWindow: 200000, percent: 1 } } })
  o.Messages = async () => [{ role: 'user', content: 'what the tab shows', timestamp: 1 }]
  o.Changes = async () => ({ repo: false, files: [] })
  o.Schedules = async () => [{ id: 'x', file: '/s/tab-1.jsonl', prompt: 'Confira o deploy.\n'.repeat(30), every: 0, daily: '09:00', next: Date.now() + 86_400_000, paused, due: false }]
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const box = (q: string) => document.querySelector<HTMLElement>(q)!.getBoundingClientRect()

for (const [width, scale, why] of [[1300, 100, ''], [1300, 100, 'held'], [720, 100, ''], [720, 125, 'held']] as const) {
  test(`the chip is whole and so is its menu, ${width} px wide at ${scale}%${why && ', paused'}`, async () => {
    paused = why
    go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false }, editor: { preset: 'auto' }, uiScale: scale, codeScale: 100 })
    await page.viewport(width, 600)
    app = mount(App, { target: document.body })
    await until(() => expect(document.querySelector('.sched .chip')).not.toBeNull())
    await settle()
    const bar = document.querySelector<HTMLElement>('.bar')!
    expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
    const chip = document.querySelector<HTMLElement>('.sched .chip')!
    expect(chip.textContent).toMatch(why ? /pausado/ : /amanhã \d\d:\d\d/)
    expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth)
    chip.click()
    await settle()
    const menu = box('.sched .menu')
    expect(menu.left).toBeGreaterThanOrEqual(0)
    expect(menu.right).toBeLessThanOrEqual(width)
    expect(menu.top).toBeGreaterThanOrEqual(0)
    const [first, ...rest] = [...document.querySelectorAll('.sched .actions button')].map((b) => b.getBoundingClientRect())
    // On one line where there is room; never out of the menu.
    if (width > 1000) for (const r of rest) expect(r.top).toBe(first.top)
    for (const r of [first, ...rest]) expect(r.right).toBeLessThanOrEqual(menu.right)
  })
}
