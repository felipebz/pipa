// Where the keyboard focus is can be seen, in a real browser: a primary button draws its
// ring inside its cut corners, and every field looks different while it has the focus.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount, type Component } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  return { overrides, svc }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async () => null,
    respond: async () => {},
    onFrames: off,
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
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import BtwPanel from './components/BtwPanel.svelte'
import Dialogs from './components/Dialogs.svelte'
import FolderScreen from './components/FolderScreen.svelte'
import GoalSetter from './components/GoalSetter.svelte'
import LoopForm from './components/LoopForm.svelte'
import ModelList from './components/ModelList.svelte'
import SearchBar from './components/SearchBar.svelte'
import SubagentPanel from './components/SubagentPanel.svelte'
import { LazyList } from './lib/lazy.svelte'
import { Subagents } from './lib/subagents.svelte'
import { newTranscript } from './lib/transcript'

let app: Record<string, unknown> | null = null
beforeEach(() => {
  localStorage.clear()
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ locale: 'en' })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/a.jsonl', title: 'Cluster' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async () => ({ id: 'tab-1', cwd: '/work/proj', profile: '', state: { sessionFile: '/s/a.jsonl' } })
  go.overrides.Messages = async () => []
  go.overrides.Profiles = async () => [{ name: '' }, { name: 'work' }]
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('style')
})

async function settle() {
  for (let i = 0; i < 6; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
  await Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished))
}

async function show<P extends Record<string, any>>(component: Component<P, any, any>, props: P) {
  app = mount(component, { target: document.body, props })
  await settle()
}

async function showApp(scale: number) {
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: scale, codeScale: 100 })
  await page.viewport(965, 625)
  await show(App, {})
}

const find = <E extends HTMLElement = HTMLElement>(selector: string) => {
  const el = document.querySelector<E>(selector)
  if (!el) throw new Error(`no ${selector}`)
  return el
}

function luminance(rgb: string): number {
  const [r, g, b] = rgb.match(/[\d.]+/g)!.map((v) => {
    const c = Number(v) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** A ring wholly inside the button, with its cut corners (they clip what is outside), that stands out on it. */
function expectInnerRing(button: HTMLElement) {
  expect(getComputedStyle(button).outlineStyle, 'no square ring').toBe('none')
  const [ring, inside] = ['::before', '::after'].map((p) => getComputedStyle(button, p))
  for (const s of [ring, inside]) {
    expect(s.content).toBe('""')
    expect(s.clipPath).toMatch(/^polygon\(/)
  }
  expect(parseFloat(ring.top)).toBeGreaterThan(0)
  expect(parseFloat(inside.top) - parseFloat(ring.top), 'its width').toBeGreaterThanOrEqual(2)
  expect(inside.backgroundColor).toBe(getComputedStyle(button).backgroundColor)
  const [hi, lo] = [luminance(ring.backgroundColor), luminance(inside.backgroundColor)].sort((a, b) => b - a)
  expect((hi + 0.05) / (lo + 0.05), `${ring.backgroundColor} on ${inside.backgroundColor}`).toBeGreaterThanOrEqual(3)
}

const folderProps = { dir: '/work/proj', home: '/work', sessions: [], openFiles: new Set<string>(), multiProfile: false, canGoBack: true, onNew: () => {}, onOpenHost: () => {}, onOpen: () => {}, onOpenResult: () => {}, onBack: () => {} }

describe.each([100, 125])('a primary button at %i percent', (scale) => {
  test('the composer’s Send reached with Tab shows a ring inside it', async () => {
    await showApp(scale)
    const composer = find<HTMLTextAreaElement>('textarea[data-composer]')
    composer.focus()
    await userEvent.keyboard('hello')
    const send = find('button.send')
    for (let i = 0; i < 8 && document.activeElement !== send; i++) await userEvent.keyboard('{Tab}')
    await settle()
    expect(document.activeElement).toBe(send)
    expectInnerRing(send)
  })

  test('a wide one reached with Tab shows a ring inside it', async () => {
    document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
    await page.viewport(965, 625)
    await show(FolderScreen, folderProps)
    const button = find('.btn.primary')
    // The filter has the focus; the button comes before it, with two more between.
    await userEvent.keyboard('{Shift>}{Tab}{Tab}{Tab}{/Shift}')
    await settle()
    expect(document.activeElement).toBe(button)
    expectInnerRing(button)
  })
})

test('a primary button clicked with the mouse shows no ring', async () => {
  await show(FolderScreen, folderProps)
  const button = find('.btn.primary')
  await userEvent.click(button)
  await settle()
  expect(document.activeElement).toBe(button)
  expect(getComputedStyle(button).outlineStyle).toBe('none')
})

/** What is drawn around an element that can tell it has the focus: its visible borders, ring and shadow. */
function drawn(el: Element): string[] {
  const s = getComputedStyle(el)
  const borders = (['Top', 'Right', 'Bottom', 'Left'] as const).map((side) => (s[`border${side}Style`] === 'none' || s[`border${side}Width`] === '0px' ? '' : s[`border${side}Color`]))
  const ring = s.outlineStyle === 'none' ? '' : `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`
  return [...borders, ring, s.boxShadow]
}

/** The field and the box around it look different once it has the focus. */
async function expectFocusShows(field: HTMLElement, around = field.parentElement!, focus: () => unknown = () => field.focus()) {
  ;(document.activeElement as HTMLElement | null)?.blur()
  await settle()
  const before = [drawn(field), drawn(around)]
  await focus()
  await settle()
  expect(document.activeElement).toBe(field)
  expect([drawn(field), drawn(around)]).not.toEqual(before)
}

/** A request from omp on show in its dialog. */
async function request(req: Record<string, unknown>) {
  const tab = { ui: [{ id: 'r', title: 'A question', ...req }], title: 'Tab', cwd: '/w', approvalTargetOf: () => null, answer: vi.fn(), requestDrafts: new Map() }
  await show(Dialogs, { tab: tab as never })
}

const goalTab = { goalBlock: '', goalBusy: false }

describe('a field that has the focus looks different', () => {
  test('the sidebar’s filter', async () => {
    await showApp(100)
    await expectFocusShows(find('.side input.filter'))
  })

  test.each(['*', 'work'])('the sidebar’s profile filter, showing %s, reached with Tab', async (profile) => {
    await showApp(100)
    const select = find<HTMLSelectElement>('.side select.pf')
    await userEvent.selectOptions(select, profile)
    await expectFocusShows(select, undefined, async () => {
      find('.side input.filter').focus()
      await userEvent.keyboard('{Tab}')
    })
  })

  test('the composer', async () => {
    await showApp(100)
    const composer = find('textarea[data-composer]')
    await expectFocusShows(composer, composer.closest<HTMLElement>('.box')!)
  })

  test('the search in a conversation', async () => {
    const root = document.createElement('div')
    await show(SearchBar, { messages: [], lazy: new LazyList(), root, claims: () => true, request: { query: 'x', seq: 1 } })
    await expectFocusShows(find('.search input'), find('.search'))
  })

  test('the search of a model', async () => {
    await show(ModelList, { rows: [], query: '', recent: 0, loading: false, error: '', placeholder: 'Search models', mark: false, onPick: () => {} })
    await expectFocusShows(find('input'))
  })

  test('the instruction for a subagent', async () => {
    const subagents = new Subagents({ id: 'tab-1', call: async () => null, toast: () => {}, looping: () => false, sessionFile: () => '', transcriptOf: async () => [], remote: false })
    subagents.upsert({ id: 'Scout', agent: 'task', status: 'running' })
    const tab = { id: 'tab-1', host: '', cwd: '/work', dirs: { extra: [] }, subagents, transcript: newTranscript(), awaitingApproval: new Set(), ui: [], reachRequest: () => {}, toast: () => {} }
    await show(SubagentPanel, { tab: tab as never, selected: 'Scout', onClose: () => {} })
    await expectFocusShows(find('.steer input'))
  })

  test.each([
    ['input', 'input.field'],
    ['editor', 'textarea.field'],
  ])('a request’s %s', async (method, selector) => {
    await request({ method })
    await expectFocusShows(find(selector))
  })

  test('the other answer of a question', async () => {
    await request({ method: 'ask', questions: [{ id: 'q', question: 'Which?', options: [{ label: 'A' }] }] })
    await expectFocusShows(find('.dialog input.field'))
  })

  test.each(['input[type=text]', 'input[type=number]', 'input[type=email]', 'input[type=url]', 'textarea', 'select'])('a form’s %s', async (selector) => {
    await request({
      method: 'form',
      html: '<form><input type="text" name="t"><input type="number" name="n"><input type="email" name="e"><input type="url" name="u"><textarea name="a"></textarea><select name="s"><option>one</option></select></form>',
    })
    await expectFocusShows(find(`.form ${selector}`))
  })

  test('the filter of a folder’s conversations', async () => {
    await show(FolderScreen, folderProps)
    await expectFocusShows(find('input.filter'))
  })

  test.each(['textarea', 'input'])('the goal’s %s', async (selector) => {
    await show(GoalSetter, { tab: goalTab as never, open: true })
    await expectFocusShows(find(`.setter ${selector}`))
  })

  test('the goal’s budget while it is not a number of tokens', async () => {
    await show(GoalSetter, { tab: goalTab as never, open: true })
    const budget = find<HTMLInputElement>('.setter input')
    budget.focus()
    await userEvent.keyboard('-5')
    await settle()
    expect(budget.classList.contains('bad')).toBe(true)
    await expectFocusShows(budget)
  })

  test.each(['input.limit', 'input.command'])('the loop’s %s', async (selector) => {
    await show(LoopForm, { tab: { blocked: false } as never, onDone: () => {} })
    await expectFocusShows(find(selector))
  })

  test('the loop’s limit while it is not one', async () => {
    await show(LoopForm, { tab: { blocked: false } as never, onDone: () => {} })
    const limit = find<HTMLInputElement>('input.limit')
    await userEvent.keyboard('soon')
    await settle()
    expect(limit.classList.contains('bad')).toBe(true)
    await expectFocusShows(limit)
  })

  test('the side question', async () => {
    const tab = { btw: [], btwRunning: undefined, blocked: false, working: false, loadBtw: () => {}, view: { btwTopic: null } }
    await show(BtwPanel, { tab: tab as never, onClose: () => {} })
    await expectFocusShows(find('textarea'))
  })
})
