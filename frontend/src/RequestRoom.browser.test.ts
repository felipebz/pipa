// A pending request in a real browser, at the window sizes and interface sizes where it
// used to lose its answers: its title, its target and every answer must be on screen,
// or else only the button that opens it, never an answer shown alone.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'
import 'highlight.js/styles/github-dark.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = { frames: (_tab: string, _frames: unknown[]) => {} }
  /** the answers given to omp's requests */
  const answers: unknown[] = []
  return { overrides, svc, emit, answers }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (_tab: string, command: string) => (command === 'get_state' ? { sessionFile: '/s/a.jsonl' } : null),
    respond: async (_tab: string, response: unknown) => void go.answers.push(response),
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onClosed: off,
    onRestarting: off,
    onRestarted: off,
    onCloseRequested: off,
    onActivateTab: off,
    onSessionsChanged: off,
    onSearch: off,
    onFocusChanged: off,
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'

const HISTORY = Array.from({ length: 6 }, (_, i) => [
  { role: 'user', content: `Step ${i + 1}: look at the cluster`, timestamp: i * 2 + 1 },
  { role: 'assistant', content: [{ type: 'text', text: 'Checked. '.repeat(40) }], timestamp: i * 2 + 2 },
]).flat()

const CONTENT = Array.from({ length: 60 }, (_, i) => `line ${i + 1}: some content of the file`).join('\n')
const DIFF = Array.from({ length: 30 }, (_, i) => `@@ -${i + 1},1 +${i + 1},1 @@\n-old ${i}\n+new ${i}`).join('\n')
const LONG = `kubectl --context prod-cluster -n monitoring rollout restart daemonset/node-exporter && ${'kubectl get pods -n monitoring -o wide --sort-by=.metadata.creationTimestamp && '.repeat(6)}echo done`

type Case = { name: string; frames: unknown[]; target?: string; answers: string[] }
const approval = (id: string, tool: string, args: Record<string, unknown>, title: string) => [
  { type: 'tool_execution_start', toolCallId: id, toolName: tool, args },
  { type: 'extension_ui_request', method: 'select', id: `ui-${id}`, title, options: ['Approve', 'Approve for this session', 'Deny'], approval: true, toolCallId: id },
]
const CASES: Case[] = [
  { name: 'write', frames: approval('w1', 'write', { path: 'deploy/notes.txt', content: CONTENT }, `Allow tool: write\nPath: deploy/notes.txt\nContent:\n${CONTENT}`), target: 'deploy/notes.txt', answers: ['Approve', 'Approve for this session', 'Deny'] },
  { name: 'edit', frames: approval('e1', 'edit', { path: 'src/main.go', input: DIFF }, 'Allow tool: edit\nFile: src/main.go'), target: 'src/main.go', answers: ['Approve', 'Approve for this session', 'Deny'] },
  { name: 'long command', frames: approval('b1', 'bash', { command: LONG }, `Allow tool: bash\nCommand: ${LONG}`), target: '$ kubectl', answers: ['Approve', 'Approve for this session', 'Deny'] },
  {
    name: 'question (form)',
    frames: [
      {
        type: 'extension_ui_request',
        method: 'form',
        id: 'ui-f1',
        html: '<fieldset><legend>Which node pool goes first?</legend><label><input type="radio" name="pool" value="a" checked> Pool A, the one with the database replica</label><label><input type="radio" name="pool" value="b"> Pool B</label></fieldset>',
      },
    ],
    answers: ['Skip', 'Answer'],
  },
]

let app: Record<string, unknown> | null = null
beforeEach(() => {
  go.answers.length = 0
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ locale: 'en' })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/a.jsonl', title: 'Cluster' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.OpenTab = async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/a.jsonl' } })
  go.overrides.Messages = async () => HISTORY
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
})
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

/** On screen and not under anything else: the point at its middle hits it. */
function onScreen(el: Element | null): boolean {
  if (!el) return false
  const r = el.getBoundingClientRect()
  if (r.height < 1 || r.width < 1 || r.top < 0 || r.bottom > innerHeight + 0.5) return false
  const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
  return !!hit && (hit === el || el.contains(hit))
}
const buttons = (texts: string[]) =>
  texts.map((text) => [...document.querySelectorAll<HTMLElement>('.dialog button')].find((b) => b.textContent?.includes(text)) ?? null)

async function open(w: number, h: number, scale: number, draft: boolean, c: Case) {
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: scale, codeScale: 100 })
  await page.viewport(w, h)
  app = mount(App, { target: document.body })
  await settle()
  if (draft) {
    const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
    ta.value = 'one\ntwo\nthree\nfour\nfive'
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  }
  go.emit.frames('tab-1', c.frames)
  await settle()
  await new Promise((r) => setTimeout(r, 50))
  await settle()
}

describe.each([
  [720, 480],
  [965, 625],
])('at %ix%i', (w, h) => {
  describe.each([100, 125])('at %i percent', (scale) => {
    describe.each([false, true])('with a five-line draft: %s', (draft) => {
      test.each(CASES)('$name: its title, target and every answer show, or only the button that opens it', async (c) => {
        await open(w, h, scale, draft, c)
        const review = document.querySelector('.review-btn')
        if (review && onScreen(review)) {
          // Never an answer alone: none of them shows until the request opens.
          expect(buttons(c.answers).some(onScreen)).toBe(false)
          ;(review as HTMLElement).click()
          await settle()
        }
        const box = document.querySelector('.dialog')!
        expect(onScreen(box.querySelector('.title')), 'title').toBe(true)
        if (c.target) {
          const target = box.querySelector('.target')
          expect(onScreen(target), 'target').toBe(true)
          expect(target?.textContent).toContain(c.target)
        }
        for (const [i, b] of buttons(c.answers).entries()) expect(onScreen(b), c.answers[i]).toBe(true)
        // The draft is still all there.
        if (draft) expect(document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!.value).toBe('one\ntwo\nthree\nfour\nfive')
        expect(go.answers).toEqual([])
      })
    })
  })
})

test('too short for the request: a button opens it over the conversation; Esc goes back without deciding', async () => {
  await open(720, 300, 125, true, CASES[0])
  const review = document.querySelector<HTMLElement>('.review-btn')!
  expect(onScreen(review)).toBe(true)
  expect(buttons(CASES[0].answers).some(onScreen)).toBe(false)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }))
  document.querySelector('textarea[data-composer]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }))
  await settle()
  expect(document.querySelector('.dialog.review')).not.toBeNull()
  for (const b of buttons(CASES[0].answers)) expect(onScreen(b)).toBe(true)
  document.querySelector('.dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await settle()
  expect(document.querySelector('.dialog.review')).toBeNull()
  expect(onScreen(document.querySelector('.review-btn'))).toBe(true)
  expect(go.answers).toEqual([])
  expect(document.activeElement).toBe(document.querySelector('.review-btn'))
})

/** A plan of a few tasks, from a todo call. */
const PLAN = [
  {
    type: 'tool_execution_end',
    toolCallId: 't1',
    toolName: 'todo',
    result: {
      content: [],
      details: { phases: [{ name: 'Rollout', tasks: Array.from({ length: 5 }, (_, i) => ({ content: `Drain node ${i + 1} and wait for the pods`, status: i ? 'pending' : 'in_progress' })) }] },
    },
  },
]
const BASH_200 = `kubectl -n monitoring get pods -o wide --field-selector=status.phase!=Running --sort-by=.metadata.creationTimestamp | grep node-exporter | awk '{print $1, $7}' | head -n 40 && echo all-pods-were-checked`

describe('the preview never thins to a strip', () => {
  const previews: Case[] = [
    CASES[0],
    { name: 'bash of 200 characters', frames: approval('b2', 'bash', { command: BASH_200 }, `Allow tool: bash\nCommand: ${BASH_200}`), target: '$ kubectl', answers: ['Approve', 'Deny'] },
  ]
  describe.each([100, 125])('at 720x480, %i percent', (scale) => {
    describe.each([false, true])('with the plan open: %s', (planOpen) => {
      test.each(previews)('$name: four lines of the preview show, or the button stands in', async (c) => {
        expect(BASH_200.length).toBeGreaterThanOrEqual(200)
        await open(720, 480, scale, false, { ...c, frames: [...PLAN, ...c.frames] })
        if (planOpen) {
          document.querySelector<HTMLElement>('.todos .bar')!.click()
          await settle()
          await new Promise((r) => setTimeout(r, 50))
          await settle()
        }
        expect(!!document.querySelector('.todos.open')).toBe(planOpen)
        const review = document.querySelector('.review-btn')
        if (review && onScreen(review)) return
        const preview = document.querySelector<HTMLElement>('.dialog .preview')!
        const pre = preview.querySelector<HTMLElement>('pre')!
        const line = parseFloat(getComputedStyle(pre).lineHeight)
        // What of the code shows: from its top to the bottom of what the request leaves visible.
        const scroll = preview.parentElement!.getBoundingClientRect()
        const shown = Math.min(scroll.bottom, preview.getBoundingClientRect().bottom) - pre.getBoundingClientRect().top - parseFloat(getComputedStyle(pre).paddingTop)
        const lines = pre.textContent!.split('\n').length
        expect(shown / line, 'lines of code in view').toBeGreaterThanOrEqual(Math.min(4, lines) - 0.1)
      })
    })
  })
})

describe('a request opened over the conversation holds the focus', () => {
  test.each([100, 125])('%i percent: Tab stays in it, typing does not reach the composer, Enter on no option sends nothing; Esc gives the draft back', async (scale) => {
    await open(720, 300, scale, true, CASES[0])
    const composer = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
    document.querySelector<HTMLElement>('.review-btn')!.click()
    await settle()
    const box = document.querySelector<HTMLElement>('.dialog.review')!
    // focusRequest focuses the request itself, never an option.
    expect(document.activeElement).toBe(box)
    // What is behind can't take the focus.
    expect(composer.closest('[inert]'), 'the composer is inert').not.toBeNull()
    for (let i = 0; i < 6; i++) {
      await userEvent.keyboard('{Tab}')
      expect(box.contains(document.activeElement), `Tab ${i + 1} stays in the request`).toBe(true)
    }
    for (let i = 0; i < 2; i++) {
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
      expect(box.contains(document.activeElement), `Shift+Tab ${i + 1} stays in the request`).toBe(true)
    }
    // Back on the request itself, no option focused: typing and Enter do nothing.
    box.focus()
    await userEvent.keyboard('rascunho teste{Enter}')
    await settle()
    expect(composer.value).toBe('one\ntwo\nthree\nfour\nfive')
    expect(go.answers).toEqual([])
    expect(document.querySelector('.dialog.review')).not.toBeNull()

    await userEvent.keyboard('{Escape}')
    await settle()
    expect(document.querySelector('.dialog.review')).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('.review-btn'))
    expect(composer.closest('[inert]'), 'the composer is back').toBeNull()
    expect(composer.value).toBe('one\ntwo\nthree\nfour\nfive')
    expect(go.answers).toEqual([])
  })
})
