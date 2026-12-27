// The borders of the sidebar and of the side panels, dragged in a real browser with a
// real mouse and with the keyboard: what follows the pointer, what Esc and a double
// click do, what the strips over them leave free, and the conversation keeping its place.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  return { overrides, svc }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (_tab: string, command: string) => (command === 'get_state' ? { sessionFile: '/s/a.jsonl' } : null),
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
import { setLocale, type Locale } from './lib/i18n.svelte'
import { SIZES } from './lib/widths'

const PROSE = 'The rollout replaces one node at a time and waits for the workloads it held to be ready elsewhere before it takes the next. '
const MESSAGES = Array.from({ length: 60 }, (_, i) =>
  i % 2 ? { role: 'assistant', content: [{ type: 'text', text: `Reply ${i}. ${PROSE.repeat(1 + (i % 5))}\n\n${PROSE.repeat(3)}` }], timestamp: i } : { role: 'user', content: `Question ${i}`, timestamp: i },
)
const file = (path: string) => ({ path, status: 'modified', staged: false, unstaged: true, binary: false, stamp: '1', added: 122, deleted: 31 })

let app: Record<string, unknown> | null = null
beforeEach(() => {
  localStorage.clear()
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ home: '/home/me' })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/w', profile: '', session: '/s/a.jsonl', title: 'Rollout' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/a.jsonl' } })
  go.overrides.Messages = async () => MESSAGES
  go.overrides.Sessions = async () => Array.from({ length: 40 }, (_, i) => ({ file: `/s/old-${i}.jsonl`, cwd: '/w', title: `Old conversation ${i + 1}`, preview: '', modified: '2026-01-01T00:00:00Z', model: '', size: 1, branches: 1 }))
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  go.overrides.Changes = async () => ({ repo: true, root: '/w', prefix: '', files: Array.from({ length: 60 }, (_, i) => file(`f${i}.go`)) })
  go.overrides.FileDiff = async (_t: string, _r: string, path: string) => ({ text: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-old\n+new\n`, binary: false, tooLarge: false })
})
afterEach(close)

function close() {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('style')
  setLocale('en')
}

async function settle() {
  for (let i = 0; i < 6; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}

async function show(w: number, h = 700, scale = 100) {
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: scale, codeScale: 100 })
  await page.viewport(w, h)
  app = mount(App, { target: document.body })
  await settle()
}

const find = <E extends HTMLElement = HTMLElement>(selector: string) => {
  const el = document.querySelector<E>(selector)
  if (!el) throw new Error(`no ${selector}`)
  return el
}
const strip = (label: 'Sidebar' | 'Panel' | 'File list') => find(`[role=separator][aria-label="${label} width"]`)
const width = (selector: string) => find(selector).getBoundingClientRect().width
const chip = async (label: string) => {
  ;[...document.querySelectorAll<HTMLElement>('.head .chip')].find((b) => b.textContent?.includes(label))!.click()
  await settle()
}

/** The mouse itself, in the page's coordinates: what the browser makes of a press, a move and a release. */
async function mouse(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number, clickCount = 1) {
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
  const held = type !== 'mouseReleased'
  const session = cdp() as unknown as { send: (method: string, params: object) => Promise<unknown> }
  await session.send('Input.dispatchMouseEvent', { type, x: x + frame.left, y: y + frame.top, button: 'left', buttons: held ? 1 : 0, clickCount })
}
/** Presses a border's middle and moves by dx, in steps; the button stays down. */
async function pull(el: HTMLElement, dx: number) {
  const r = el.getBoundingClientRect()
  const [x, y] = [r.left + 1, r.top + r.height / 2]
  await mouse('mousePressed', x, y)
  for (let i = 1; i <= 4; i++) await mouse('mouseMoved', x + (dx * i) / 4, y)
  await settle()
  return () => mouse('mouseReleased', x + dx, y).then(settle)
}

describe('with the mouse', () => {
  test('the border goes with the pointer, the width is kept for the next run, and a double click puts the usual one back', async () => {
    await show(1300)
    const composer = find('textarea[data-composer]')
    composer.focus()
    const release = await pull(strip('Sidebar'), 70)
    expect(width('.sidebar-slot')).toBe(256 + 70)
    await release()
    expect(document.activeElement, 'the focus stays').toBe(composer)
    expect(getSelection()!.isCollapsed, 'no text selected').toBe(true)
    close()

    await show(1300)
    expect(width('.sidebar-slot')).toBe(256 + 70)
    await userEvent.dblClick(strip('Sidebar'), { position: { x: 2, y: 300 } })
    await settle()
    expect(width('.sidebar-slot')).toBe(256)
    expect(localStorage.getItem('pipa.width.sidebar')).toBeNull()
  })

  test('past the edge of the window it stops at the limit, and ends where the button is released', async () => {
    await show(1300)
    await chip('Aside')
    const release = await pull(strip('Panel'), -3000)
    expect(width('.center')).toBe(520)
    expect(document.querySelector('.sidebar-slot')).not.toBeNull()
    await release()
    await mouse('mouseMoved', 900, 300)
    await settle()
    expect(width('.center')).toBe(520)
  })

  test('Esc takes the drag back and closes nothing, not even a panel over the conversation', async () => {
    await show(720, 480)
    await chip('Aside')
    const before = width('.side-slot')
    const release = await pull(strip('Panel'), -200)
    expect(width('.side-slot')).toBe(before + 200)
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(width('.side-slot')).toBe(before)
    await release()
    expect(width('.side-slot')).toBe(before)
    expect(localStorage.getItem('pipa.width.btw')).toBeNull()
    // The next Esc is the panel's again.
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(document.querySelector('.side-slot')).toBeNull()
  })

  test('a panel closed in the middle of it ends the drag: opened again it is as before', async () => {
    await show(1300)
    await chip('Subagents')
    const before = width('.side-slot')
    const release = await pull(strip('Panel'), -100)
    await userEvent.keyboard('{Control>}j{/Control}')
    await settle()
    expect(document.querySelector('.side-slot')).toBeNull()
    await release()
    await chip('Subagents')
    expect(width('.side-slot')).toBe(before)
  })

  test('the changes panel: its outer border sets the diff, the one inside the list, the panel as wide', async () => {
    await show(1800)
    await chip('Changes')
    find('.side-slot .file').click()
    await settle()
    const list = width('.side-slot .side')
    await (await pull(strip('Panel'), -80))()
    const panel = width('.side-slot')
    expect(width('.side-slot .side')).toBeCloseTo(list, 0)
    await (await pull(strip('File list'), 60))()
    expect(width('.side-slot')).toBeCloseTo(panel, 0)
    expect(width('.side-slot .side')).toBeCloseTo(list + 60, 0)
    // The panel's own border and its two parts fill it.
    expect(1 + width('.side-slot .side') + width('.side-slot .view')).toBeCloseTo(width('.side-slot'), 1)
  })
})

test('with the keyboard: the arrows move the border, Home and End go to the limits, Enter puts the usual width back', async () => {
  await show(1300)
  await chip('Aside')
  const at = (el: HTMLElement) => ['now', 'min', 'max'].map((k) => Number(el.getAttribute(`aria-value${k}`)))
  const side = strip('Sidebar')
  side.focus()
  const [now, min, max] = at(side)
  expect([now, min]).toEqual([256, SIZES.sidebar.min])
  await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}')
  expect(at(side)[0]).toBe(256 + 16)
  await userEvent.keyboard('{End}')
  expect(at(side)[0]).toBe(max)
  expect(width('.center')).toBeCloseTo(520, 0)
  await userEvent.keyboard('{Home}')
  expect(width('.sidebar-slot')).toBe(min)
  expect(localStorage.getItem('pipa.width.sidebar')).toBe(String(min))
  await userEvent.keyboard('{Enter}')
  expect(width('.sidebar-slot')).toBe(256)

  // The panel is on the other side: its border going left widens it.
  const panel = strip('Panel')
  panel.focus()
  const before = Math.round(width('.side-slot'))
  await userEvent.keyboard('{ArrowLeft}')
  expect(width('.side-slot')).toBeCloseTo(before + 16, 0)
  expect(document.activeElement).toBe(panel)
})

test('the strips leave the scrollbars beside them free', async () => {
  await show(1700, 480)
  await chip('Changes')
  find('.side-slot .file').click()
  await settle()
  for (const el of [find('.side .scroll'), find('.scroller'), find('.side-slot .list')]) {
    expect(el.scrollHeight, 'it scrolls').toBeGreaterThan(el.clientHeight)
    const r = el.getBoundingClientRect()
    for (const x of [r.right - 9, r.right - 5, r.right - 1]) expect(document.elementFromPoint(x, r.top + r.height / 2)!.closest('[role=separator]'), `${el.className} at ${x - r.right}`).toBeNull()
  }
})

describe('the conversation, as the panels change its width', () => {
  test('keeps what is read in place, back and forth, and does not follow the end for it', async () => {
    await show(1500)
    const view = find('.scroller')
    view.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
    view.scrollTop = view.scrollHeight / 2
    await settle()
    await chip('Aside')
    // Halfway down a long paragraph: its other half is above the view.
    const text = [...view.querySelectorAll<HTMLElement>('p')].find((p) => p.textContent!.startsWith('Reply 29.'))!
    const top = view.getBoundingClientRect().top
    view.scrollTop += text.getBoundingClientRect().top - top + text.offsetHeight / 2
    await settle()
    const above = () => (top - text.getBoundingClientRect().top) / text.offsetHeight
    expect(above()).toBeCloseTo(0.5, 1)
    const heights = new Set<number>()
    strip('Panel').focus()
    for (const key of ['{End}', '{Home}', '{End}', '{ArrowRight}{ArrowRight}', '{Enter}']) {
      await userEvent.keyboard(key)
      await settle()
      expect(above(), key).toBeCloseTo(0.5, 1)
      heights.add(text.offsetHeight)
    }
    expect(heights.size, 'its text wrapped anew').toBeGreaterThan(1)
    expect(view.scrollHeight - view.scrollTop - view.clientHeight).toBeGreaterThan(500)
  })

  test('at its end, stays at the end', async () => {
    await show(1500)
    await chip('Aside')
    const view = find('.scroller')
    strip('Panel').focus()
    for (const key of ['{End}', '{Home}', '{Enter}']) {
      await userEvent.keyboard(key)
      await settle()
      expect(view.scrollHeight - view.scrollTop - view.clientHeight, key).toBeLessThan(2)
    }
  })
})

describe.each([90, 100, 125])('as narrow as they go, at %i percent', (scale) => {
  test.each(['en', 'pt-BR'] as Locale[])('in %s, nothing in the sidebar or a panel is cut', async (locale) => {
    for (const p of Object.keys(SIZES)) localStorage.setItem(`pipa.width.${p}`, '0')
    setLocale(locale)
    await show(1300, 700, scale)
    const cut = (root: string) =>
      [...document.querySelectorAll<HTMLElement>(`${root}, ${root} *`)]
        .filter((e) => {
          const s = getComputedStyle(e)
          return e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis' && (s.overflowX === 'hidden' || s.overflowX === 'visible') && !e.closest('[role=separator]')
        })
        .map((e) => `${e.tagName}.${e.className}: ${e.scrollWidth} in ${e.clientWidth}`)
    expect(cut('.sidebar-slot .side')).toEqual([])
    // Subagents, the changes with a diff open, and the side questions.
    const chips = [...document.querySelectorAll<HTMLElement>('.head .chip')].slice(-6).filter((c) => /Suba|Chang|Mudan|Aside|Paral/.test(c.textContent!))
    expect(chips.length).toBe(3)
    for (const c of chips) {
      c.click()
      await settle()
      document.querySelector<HTMLElement>('.side-slot .file')?.click()
      await settle()
      expect(cut('.side-slot > .panel'), c.textContent!).toEqual([])
    }
  })
})
