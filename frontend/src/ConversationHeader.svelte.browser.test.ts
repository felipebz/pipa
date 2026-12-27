// The conversation's header in a real browser, at the window and interface
// sizes and in the languages where it used to cut what says which work this
// is: the name, the folder's own name, the state and the approval mode always
// show; nothing crosses; what leaves the header is in "⋯".
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = { frames: (_tab: string, _frames: unknown[]) => {} }
  return { overrides, svc, emit }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (_tab: string, command: string) => (command === 'get_state' ? { sessionFile: '/s/a.jsonl' } : null),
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
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import { setLocale, t, type Locale } from './lib/i18n.svelte'

const TITLE = 'Review the node pool rollout before the maintenance window'
const CWD = '/tmp/pipa-audit-workspace/clusters/production/infra-monitoring'
const FOLDER = 'infra-monitoring'
const file = (path: string) => ({ path, status: 'modified', staged: false, unstaged: true, binary: false, stamp: '1', added: 2, deleted: 1 })

beforeEach(() => {
  localStorage.clear()
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({})
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: CWD, profile: '', session: '/s/a.jsonl', title: TITLE }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/a.jsonl' } })
  go.overrides.Messages = async () => [{ role: 'user', content: TITLE, timestamp: 1 }]
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  // The tab's own mode, the longest label: "Write · this tab".
  go.overrides.ApprovalMode = async () => ({ profile: 'always-ask', own: 'write' })
  go.overrides.Changes = async () => ({ repo: true, root: CWD, prefix: '', files: [file('a.go'), file('b.go'), file('c.go')] })
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

let app: Record<string, unknown> | null = null

async function settle() {
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}

/** On screen, inside the header and not under anything else. */
function shown(el: Element | null, head: DOMRect): boolean {
  if (!el) return false
  const r = el.getBoundingClientRect()
  if (r.width < 1 || r.left < head.left - 0.5 || r.right > head.right + 0.5) return false
  const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
  return !!hit && (hit === el || el.contains(hit))
}
/** Not cut: its text fits it. */
const whole = (el: Element | null) => !!el && el.scrollWidth <= el.clientWidth + 1
const cross = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

/** The things in the header, what each says, and their boxes. */
const parts = (head: Element) =>
  [...head.children].filter((e) => !e.classList.contains('spacer')).map((e) => ({ name: e.getAttribute('aria-label') || e.textContent!.trim().slice(0, 30), r: e.getBoundingClientRect() }))

const CHIPS = ['app.newSession', 'tree.open', 'btw.chip', 'changes.title', 'app.subagents'] as const

describe.each([
  [720, 480],
  [965, 625],
  [1280, 860],
])('at %ix%i', (w, h) => {
  describe.each([100, 125])('at %i percent', (scale) => {
    describe.each(['en', 'pt-BR'] as Locale[])('in %s', (locale) => {
      test.each([false, true])('with a request pending: %s', async (pending) => {
        setLocale(locale)
        go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true }, editor: { preset: 'auto' }, uiScale: scale, codeScale: 100 })
        await page.viewport(w, h)
        app = mount(App, { target: document.body })
        await settle()
        if (pending) {
          go.emit.frames('tab-1', [
            { type: 'agent_start' },
            { type: 'tool_execution_start', toolCallId: 'b1', toolName: 'bash', args: { command: 'kubectl get pods' } },
            { type: 'extension_ui_request', method: 'select', id: 'ui-b1', title: 'Allow tool: bash', options: ['Approve', 'Deny'], approval: true, toolCallId: 'b1' },
          ])
        }
        await settle()
        await new Promise((r) => setTimeout(r, 80))
        await settle()

        const head = document.querySelector('header.head')!
        const hr = head.getBoundingClientRect()
        const title = head.querySelector('.title')!
        expect(shown(title, hr), 'the name').toBe(true)
        expect(title.getBoundingClientRect().width, 'some of the name').toBeGreaterThan(40)
        const folder = head.querySelector('.path .name')!
        expect(folder.textContent).toBe(FOLDER)
        expect(shown(folder, hr) && whole(folder), "the folder's own name, whole").toBe(true)
        const phase = head.querySelector('.phase')
        if (pending) expect(phase, 'a pending request shows its state').not.toBeNull()
        if (phase) expect(shown(phase, hr) && whole(phase), 'the state').toBe(true)
        const approval = head.querySelector('.wrap > .chip')!
        expect(shown(approval, hr), 'the approval mode').toBe(true)
        expect(approval.textContent).toContain(locale === 'pt-BR' ? 'esta aba' : 'this tab')

        // Nothing crosses anything else, nor leaves the header.
        const boxes = parts(head)
        for (const b of boxes) expect(b.r.left >= hr.left - 0.5 && b.r.right <= hr.right + 0.5, `${b.name} inside the header`).toBe(true)
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(cross(boxes[i].r, boxes[j].r), `${boxes[i].name} × ${boxes[j].name}`).toBe(false)

        // What left the header is in "⋯", with its label.
        const labels = [...CHIPS.map((k) => t(k)), t('notify.toggle')]
        const inHead = (label: string) => [...head.querySelectorAll(':scope > .chip, :scope > .pop > .chip')].some((c) => (c.getAttribute('aria-label') || c.textContent!).includes(label))
        const out = labels.filter((l) => !inHead(l))
        const more = head.querySelector<HTMLButtonElement>('.pop > .chip')
        if (!out.length) {
          expect(more, 'no "⋯" when everything fits').toBeNull()
          return
        }
        expect(more, '"⋯" when something left').not.toBeNull()
        more!.click()
        await settle()
        const menu = [...head.querySelectorAll('.hmenu .item')].map((i) => i.textContent!)
        for (const l of out) {
          const label = l === t('notify.toggle') ? t('notify.turnOff') : l
          expect(menu.some((m) => m.includes(label)), `${l} in "⋯"`).toBe(true)
        }
      })
    })
  })
})

// Where omp offers /mcp and the plugins' commands, "⋯" is always there, at the right end after everything else; a faint
// divider sets the actions apart from the panels while both show.
describe.each([
  [720, 480],
  [1280, 860],
])('with /mcp and plugins offered, at %ix%i', (w, h) => {
  test('"⋯" ends the header, the divider sits between actions and panels, and the menu has their screens', async () => {
    go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100 })
    await page.viewport(w, h)
    app = mount(App, { target: document.body })
    await settle()
    go.emit.frames('tab-1', [{ type: 'available_commands_update', commands: ['mcp', 'marketplace', 'plugins'].map((name) => ({ name, subcommands: [{ name: 'list' }] })) }])
    await settle()
    await new Promise((r) => setTimeout(r, 80))
    await settle()

    const head = document.querySelector('header.head')!
    const hr = head.getBoundingClientRect()
    const more = head.querySelector<HTMLButtonElement>('.pop > .chip')
    expect(more, '"⋯" is always there').not.toBeNull()
    expect(head.lastElementChild, '"⋯" is the last thing in the header').toBe(more!.parentElement)
    expect(shown(more, hr)).toBe(true)

    const boxes = parts(head)
    for (const b of boxes) expect(b.r.left >= hr.left - 0.5 && b.r.right <= hr.right + 0.5, `${b.name} inside the header`).toBe(true)
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(cross(boxes[i].r, boxes[j].r), `${boxes[i].name} × ${boxes[j].name}`).toBe(false)

    const sep = head.querySelector('.sep')
    const chip = head.querySelector<HTMLElement>(':scope > .chip')!
    const before = [...head.querySelectorAll(':scope > .chip')].filter((c) => sep && c.compareDocumentPosition(sep) & Node.DOCUMENT_POSITION_FOLLOWING)
    const after = [...head.querySelectorAll(':scope > .chip')].filter((c) => sep && c.compareDocumentPosition(sep) & Node.DOCUMENT_POSITION_PRECEDING)
    if (sep) {
      expect(before.length && after.length, 'the divider has actions on one side and panels on the other').toBeTruthy()
      expect(sep.getBoundingClientRect().height, 'shorter than the buttons').toBeLessThan(chip.getBoundingClientRect().height)
    } else {
      // No room for both groups' chips: one of them is in "⋯".
      expect(head.querySelectorAll(':scope > .chip').length).toBeLessThan(5)
    }

    more!.click()
    await settle()
    const menu = [...head.querySelectorAll('.hmenu .item')].map((i) => i.textContent!.trim())
    expect(menu.slice(-2)).toEqual([t('mcp.title'), t('plugins.title')])
  })
})

// The folders added to the conversation: "+N" keeps its place after the folder's name, which stays whole,
// and its list opens under it, inside the window and not cut by the header; the folders scroll in it, and
// the way to add one stays on show. With the sidebar as it comes, and as wide or narrow as the user made it.
describe.each([
  [720, 480],
  [776, 480],
  [800, 480],
  [1280, 860],
])('with folders added, at %ix%i', (w, h) => {
  const LONG = Array.from({ length: 9 }, (_, i) => `${CWD}/../a-library-with-a-long-name-${i}/and/some/folders/under/it/that/take/more/than/a/line`)

  /** The app with these folders added, and its list open. */
  async function openList(extra: string[], sidebar: string | null) {
    if (sidebar) localStorage.setItem('pipa.width.sidebar', sidebar)
    go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true }, editor: { preset: 'auto' }, uiScale: 125, codeScale: 100 })
    await page.viewport(w, h)
    app = mount(App, { target: document.body })
    await settle()
    go.emit.frames('tab-1', [
      { type: 'available_commands_update', commands: ['dirs', 'add-dir', 'remove-dir'].map((name) => ({ name })) },
      { type: 'command_output', text: `Workspace directories:\n  ${CWD} (working directory)\n${extra.map((d) => `  ${d}`).join('\n')}` },
    ])
    await settle()
    await new Promise((r) => setTimeout(r, 80))
    await settle()
    const head = document.querySelector('header.head')!
    const plus = head.querySelector<HTMLButtonElement>('.path .dirs')!
    return { head, plus, list: () => document.querySelector<HTMLElement>(`[aria-label="${t('dirs.title')}"]`) }
  }
  const clickable = (b: Element) => {
    const box = b.getBoundingClientRect()
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
    return hit === b || b.contains(hit)
  }

  describe.each([null, '200', '300'])('the sidebar dragged to %s', (sidebar) => {
    test('"+N" shows whole after the folder, and opens its list', async () => {
      const { head, plus, list: opened } = await openList(['/srv/data', `${CWD}/../a-library-with-a-long-name/and/some/folders/under/it`], sidebar)
      const hr = head.getBoundingClientRect()
      const folder = head.querySelector('.path .name')!
      expect(plus.textContent).toBe('+2')
      expect(shown(plus, hr) && whole(plus), '"+2" on show').toBe(true)
      expect(shown(folder, hr) && whole(folder), "the folder's own name, whole").toBe(true)
      expect(cross(folder.getBoundingClientRect(), plus.getBoundingClientRect())).toBe(false)

      plus.click()
      await settle()
      const list = opened()!
      const r = list.getBoundingClientRect()
      expect(r.left >= 0 && r.right <= w && r.top >= plus.getBoundingClientRect().bottom && r.bottom <= h, 'the list inside the window').toBe(true)
      for (const b of list.querySelectorAll('button')) expect(clickable(b), `${b.textContent} can be clicked`).toBe(true)
    })

    test('with more folders than fit, they scroll and the way to add one stays; the keys show each folder whole', async () => {
      const { plus, list: opened } = await openList(LONG, sidebar)
      plus.click()
      await settle()
      const list = opened()!
      const add = [...list.querySelectorAll('button')].at(-1)!
      const foot = add.parentElement!
      const r = list.getBoundingClientRect()
      expect(list.scrollHeight, 'they scroll').toBeGreaterThan(list.clientHeight)
      expect(r.left >= 0 && r.right <= w && r.bottom <= h, 'the list inside the window').toBe(true)
      expect(h - r.bottom, 'down to the end of the window').toBeLessThan(12)
      for (const top of [0, 77, list.scrollHeight]) {
        list.scrollTop = top
        const f = foot.getBoundingClientRect()
        expect(clickable(add), `"${add.textContent}" on show at ${top}`).toBe(true)
        expect(f.bottom, 'on the bottom of the list, nothing under it').toBeCloseTo(r.bottom - 1, 0)
        expect(getComputedStyle(foot).backgroundColor).toBe(getComputedStyle(list).backgroundColor)
      }
      // Scrolled to the end, the last folder is all above the footer.
      const rows = [...list.querySelectorAll('.row')]
      expect(rows.at(-1)!.getBoundingClientRect().bottom).toBeLessThanOrEqual(foot.getBoundingClientRect().top)

      list.scrollTop = 0
      const wholeRow = (at: string) => {
        const row = document.activeElement!.closest('.row')!.getBoundingClientRect()
        expect(row.top, `${at}: its top`).toBeGreaterThanOrEqual(r.top)
        expect(row.bottom, `${at}: its end above the footer`).toBeLessThanOrEqual(foot.getBoundingClientRect().top)
      }
      for (let i = 0; i < LONG.length; i++) {
        await userEvent.keyboard('{ArrowDown}')
        expect(document.activeElement).toBe(rows[i + 1].querySelector('button'))
        wholeRow(`down to ${i}`)
      }
      await userEvent.keyboard('{ArrowDown}')
      expect(document.activeElement).toBe(add)
      for (let i = LONG.length - 1; i >= 0; i--) {
        await userEvent.keyboard('{ArrowUp}')
        wholeRow(`up to ${i}`)
      }
      await userEvent.keyboard('{End}')
      expect(document.activeElement).toBe(add)
      await userEvent.keyboard('{Home}')
      wholeRow('Home')
      await userEvent.keyboard('{Escape}')
      await settle()
      expect(opened()).toBeNull()
    })
  })
})
