// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: {}, errorText: String }))

import ApprovalMenu from './ApprovalMenu.svelte'
import type { TabState } from '../lib/tab.svelte'
import type { ApprovalModeState } from '../lib/approvalMode.svelte'
import type { JobsState } from '../lib/jobs.svelte'
import { effectiveMode, type Approval, type ApprovalMode } from '../lib/approval'

/** The tab as the menu reads it: a field it starts reading fails the check here. Its getters are plain fields the tests set. */
type MenuTab = { -readonly [K in 'profile' | 'working' | 'shellRunning' | 'blocked']: TabState[K] } & {
  approval: Pick<ApprovalModeState, 'info' | 'mode' | 'error' | 'load' | 'setTab' | 'setProfile' | 'forget'>
  jobs: { running: number } & Pick<JobsState, 'check'>
}

/** The parts of a tab the menu reads and calls. */
function fakeTab(info: Approval, working = false, profile = '') {
  const tab = $state<MenuTab>({
    profile,
    working,
    shellRunning: false,
    blocked: false,
    approval: {
      info,
      error: '',
      load: vi.fn(async () => {}),
      get mode() {
        return effectiveMode(this.info)
      },
      setTab: vi.fn(async (_m: ApprovalMode | '') => {}),
      setProfile: vi.fn(async (_m: ApprovalMode) => true),
      forget: vi.fn(async () => {}),
    },
    jobs: {
      running: 0,
      async check() {
        return this.running
      },
    },
  })
  return tab
}

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function show(tab: ReturnType<typeof fakeTab>, onProfileChanged = () => {}) {
  app = mount(ApprovalMenu, { target: document.body, props: { tab: tab as unknown as TabState, onProfileChanged } })
  flushSync()
  return {
    chip: () => document.querySelector<HTMLButtonElement>('button.chip'),
    button: (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.menu button')].find((b) => b.textContent!.trim().startsWith(label)),
    click(el: HTMLElement | null | undefined) {
      el!.click()
      flushSync()
    },
  }
}

describe('approval chip', () => {
  test('shows the mode, yolo as a warning', () => {
    const tab = fakeTab({ profile: 'yolo', own: null })
    const ui = show(tab)
    expect(ui.chip()!.textContent).toContain('approval.mode.yolo')
    expect(ui.chip()!.classList.contains('yolo')).toBe(true)
    expect(ui.chip()!.title).toBe('approval.yoloHint')

    tab.approval.info = { profile: 'write', own: null }
    flushSync()
    expect(ui.chip()!.classList.contains('yolo')).toBe(false)
    expect(ui.chip()!.title).toBe('approval.hint {"mode":"approval.mode.write"}')
    expect(ui.chip()!.textContent).not.toContain('approval.own')
  })

  test("is hidden when omp cannot say, and shows a tab's own mode", () => {
    const tab = fakeTab({ profile: null, own: null })
    const ui = show(tab)
    expect(ui.chip()).toBeNull()
    tab.approval.info = { profile: null, own: 'always-ask' }
    flushSync()
    expect(ui.chip()!.textContent).toContain('approval.mode.always-ask')
    expect(ui.chip()!.textContent).toContain('approval.own')
  })

  test('on another machine a mode not read is no failure to try again, and one read says when', () => {
    const tab = Object.assign(fakeTab({ profile: null, own: null }), { host: 'box' })
    tab.approval.error = 'unexpected end of JSON input'
    let ui = show(tab)
    ui.click(ui.chip())
    const menu = () => document.querySelector('.menu')!
    expect(menu().textContent).toContain('approval.hostUnread')
    expect(menu().textContent).not.toContain('JSON')
    expect(menu().querySelector('[role="alert"]')).toBeNull()
    expect(ui.button('approval.retry')).toBeUndefined()
    unmount(app!)
    const read = Object.assign(fakeTab({ profile: 'write', own: null }), { host: 'box' })
    ui = show(read)
    ui.click(ui.chip())
    expect(ui.chip()!.textContent).toContain('approval.mode.write')
    expect(menu().textContent).toContain('approval.hostRead')
  })

  test('a mode that could not be read is said, never the one read before; a tab with its own mode still shows it', () => {
    const tab = fakeTab({ profile: 'yolo', own: null })
    const ui = show(tab)
    tab.approval.info = { profile: null, own: null }
    tab.approval.error = 'omp config get: Settings config is invalid'
    flushSync()
    expect(ui.chip()!.textContent).toContain('approval.unknown')
    expect(ui.chip()!.textContent).not.toContain('approval.mode.yolo')
    expect(ui.chip()!.classList.contains('unknown')).toBe(true)
    ui.click(ui.chip())
    expect(document.querySelector('.menu [role="alert"]')!.textContent).toContain('Settings config is invalid')
    ui.click(ui.button('approval.retry'))
    expect(tab.approval.load).toHaveBeenCalled()
    // Its own mode is what the tab runs with, whatever the config says.
    tab.approval.info = { profile: null, own: 'write' }
    flushSync()
    expect(ui.chip()!.textContent).toContain('approval.mode.write')
    expect(ui.chip()!.classList.contains('unknown')).toBe(false)
  })
})

describe('approval menu', () => {
  test('lists the four modes and sets one for the tab or the profile', async () => {
    const tab = fakeTab({ profile: 'yolo', own: null })
    const changed = vi.fn()
    const ui = show(tab, changed)
    ui.click(ui.chip())
    const modes = [...document.querySelectorAll('.menu .mode .name')].map((n) => n.textContent!.trim().split(' ')[0])
    expect(modes).toEqual(['approval.mode.always-ask', 'approval.mode.always-ask-cached', 'approval.mode.write', 'approval.mode.yolo'])
    expect(document.querySelector('.mode.picked .name')!.textContent).toContain('approval.mode.yolo')
    // Only the current mode is picked: setting it for the tab alone is still a change.
    ui.click(document.querySelectorAll<HTMLButtonElement>('.menu .mode')[0])
    ui.click(ui.button('approval.thisTab'))
    await vi.waitFor(() => expect(tab.approval.setTab).toHaveBeenCalledWith('always-ask'))
    expect(document.querySelector('.menu')).toBeNull()

    ui.click(ui.chip())
    ui.click(document.querySelectorAll<HTMLButtonElement>('.menu .mode')[2])
    ui.click(ui.button('approval.profile'))
    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    expect(tab.approval.setProfile).toHaveBeenCalledWith('write')
  })

  test('restarts no tab that works; a tab with its own mode can go back', async () => {
    const tab = fakeTab({ profile: 'yolo', own: 'write' }, true)
    const ui = show(tab)
    ui.click(ui.chip())
    expect(ui.button('approval.thisTab')!.disabled).toBe(true)
    expect(ui.button('approval.reset')!.disabled).toBe(true)
    tab.working = false
    flushSync()
    ui.click(ui.button('approval.reset'))
    await vi.waitFor(() => expect(tab.approval.setTab).toHaveBeenCalledWith(''))
  })

  test('nor one where a shell command of the user runs, and says that is why', () => {
    const tab = fakeTab({ profile: 'yolo', own: 'write' })
    tab.shellRunning = true
    const ui = show(tab)
    ui.click(ui.chip())
    expect(ui.button('approval.reset')!.disabled).toBe(true)
    expect(ui.button('approval.thisTab')!.title).toBe('approval.shellHint')
    tab.shellRunning = false
    flushSync()
    expect(ui.button('approval.reset')!.disabled).toBe(false)
  })

  test('with background jobs running it says that they end before the mode changes; saying no changes nothing', async () => {
    const tab = fakeTab({ profile: 'yolo', own: null })
    tab.jobs.running = 2
    const ui = show(tab)
    const ask = () => document.querySelector('[role="alertdialog"]')
    const pick = async () => {
      ui.click(ui.chip())
      ui.click(document.querySelectorAll<HTMLButtonElement>('.menu .mode')[2])
      ui.click(ui.button('approval.thisTab'))
      await tick()
      await tick()
      flushSync()
    }
    await pick()
    expect(ask()?.textContent).toContain('jobs.end')
    ui.click(ask()!.querySelector<HTMLButtonElement>('[data-autofocus]'))
    expect(ask()).toBeNull()
    expect(tab.approval.setTab).not.toHaveBeenCalled()
    await pick()
    ui.click(ask()!.querySelector<HTMLButtonElement>('.danger'))
    expect(ask()).toBeNull()
    expect(tab.approval.setTab).toHaveBeenCalledWith('write')
  })

  test('applies to the tab by default; the profile changes only through its own, named action', async () => {
    const tab = fakeTab({ profile: 'yolo', own: null }, false, 'work')
    const ui = show(tab)
    ui.click(ui.chip())
    ui.click(document.querySelectorAll<HTMLButtonElement>('.menu .mode')[2])
    // The one primary action is this tab's.
    const primary = document.querySelectorAll<HTMLButtonElement>('.menu .btn.primary')
    expect([...primary].map((b) => b.textContent!.trim())).toEqual(['approval.thisTab'])
    ui.click(primary[0])
    await vi.waitFor(() => expect(tab.approval.setTab).toHaveBeenCalledWith('write'))
    expect(tab.approval.setProfile).not.toHaveBeenCalled()

    // The profile's default is a secondary action that names the profile.
    ui.click(ui.chip())
    const profile = document.querySelector<HTMLButtonElement>('.menu .btn.profile')!
    expect(profile.classList.contains('primary')).toBe(false)
    expect(profile.textContent!.trim()).toBe('approval.profile {"profile":"work"}')
  })

  test('offers to forget remembered approvals in Ask and remember only', () => {
    const tab = fakeTab({ profile: 'write', own: null })
    const ui = show(tab)
    ui.click(ui.chip())
    expect(ui.button('approval.forget')).toBeUndefined()
    expect(ui.button('approval.reset')).toBeUndefined()
    tab.approval.info = { profile: 'always-ask-cached', own: null }
    flushSync()
    ui.click(ui.button('approval.forget'))
    expect(tab.approval.forget).toHaveBeenCalled()
  })
})
