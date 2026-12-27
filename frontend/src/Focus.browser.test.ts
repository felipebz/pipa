// Where the keyboard focus goes in the real app: the composer after a choice in a menu, after
// Stop and once a panel or the search closes; the menu's button after Esc; never the page itself.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = {
    frames: (_tab: string, _frames: unknown[]) => {},
    restarting: (_tab: string, _attempt: number, _max: number, _reason: string) => {},
    restarted: (_tab: string, _state: unknown, _newSession: boolean) => {},
  }
  /** omp's plan mode, as /plan turns it */
  const omp = { plan: false }
  return { overrides, svc, emit, omp }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  const state = () => ({ sessionFile: '/s/a.jsonl', model: { provider: 'p', id: 'one', name: 'Model One' }, thinkingLevel: 'medium', planModeEnabled: go.omp.plan })
  return {
    svc: go.svc,
    call: async (_tab: string, command: string, params?: { message?: string; question?: string }) => {
      if (command === 'get_state') return state()
      if (command === 'get_available_thinking_levels') return { levels: ['low', 'medium', 'high'] }
      if (command === 'get_model_picker')
        return {
          rows: [
            { provider: 'p', id: 'one', name: 'Model One', current: true },
            { provider: 'p', id: 'two', name: 'Model Two' },
          ],
          recent: 0,
        }
      if (command === 'prompt' && params?.message?.startsWith('/plan')) {
        go.omp.plan = params.message === '/plan on'
        // Not the model's: there is no output to wait for.
        return { agentInvoked: true }
      }
      if (command === 'btw') return { record: { id: 'b1', question: params?.question, answer: '', status: 'running', createdAt: 1, updatedAt: 1 } }
      return null
    },
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => ((go.emit.frames = fn), () => {}),
    onSlept: () => () => {},
    onWoke: () => () => {},
    onRestarting: (fn: typeof go.emit.restarting) => ((go.emit.restarting = fn), () => {}),
    onRestarted: (fn: typeof go.emit.restarted) => ((go.emit.restarted = fn), () => {}),
    onClosed: off,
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
import { guardFocus } from './lib/focus'

// As main.ts does, once.
guardFocus(window)

const HISTORY = [
  { role: 'user', content: 'Look at the cluster', timestamp: 1 },
  { role: 'assistant', content: [{ type: 'text', text: 'The node pool is healthy.' }], timestamp: 2 },
]

let app: Record<string, unknown> | null = null
beforeEach(async () => {
  go.omp.plan = false
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ locale: 'en' })
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100 })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/a.jsonl', title: 'Cluster' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/a.jsonl', model: { provider: 'p', id: 'one', name: 'Model One' }, thinkingLevel: 'medium' } })
  go.overrides.Messages = async () => HISTORY
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  go.overrides.ApprovalMode = async () => ({ profile: 'yolo', own: '' })
  go.overrides.SetProfileApprovalMode = async () => ({ profile: 'write', own: '' })
  await page.viewport(1400, 800)
  app = mount(App, { target: document.body })
  await settle()
  composer().focus()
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
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const composer = () => $<HTMLTextAreaElement>('textarea[data-composer]')
const button = (scope: string, text: string) => [...document.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find((b) => b.textContent!.trim().startsWith(text))!
async function click(el: Element) {
  await userEvent.click(el)
  await settle()
}
async function press(keys: string) {
  await userEvent.keyboard(keys)
  await settle()
}
/** What has the focus, named so that a failure says where it went. */
function focused() {
  const at = document.activeElement
  if (at === composer()) return 'composer'
  if (!at || at === document.body) return 'body'
  return `${at.tagName.toLowerCase()}.${[...at.classList].filter((c) => !c.startsWith('svelte-')).join('.')} "${at.textContent!.trim().slice(0, 30)}"`
}

test('the Enter that confirms a new name for the conversation is not typed in the composer, which takes the focus', async () => {
  await press('half a thought')
  // Shown with the pointer over the tab.
  $('.side .tabs .item .x').click()
  await settle()
  expect(focused()).toContain('input.rename')
  await press('Another name{Enter}')
  expect(document.querySelector('input.rename')).toBeNull()
  expect(focused()).toBe('composer')
  expect(composer().value).toBe('half a thought')
})

describe.each([
  {
    menu: 'the model picker',
    opener: () => $('.bar .model > .chip'),
    choices: {
      'a model by Enter': () => press('{ArrowDown}{Enter}'),
      'a model by a click': () => click([...document.querySelectorAll('.picker .row')][1]),
    },
  },
  {
    menu: 'the reasoning menu',
    opener: () => $('.bar .chip[title="Thinking level"]'),
    choices: {
      'a level by a click': () => click(button('.menu[role="listbox"]', 'high')),
      'a level by Enter': () => press('{ArrowDown}{Enter}'),
    },
  },
  {
    menu: 'the mode menu',
    opener: () => $('.chip.mode'),
    choices: {
      'Plan turned on by a click': () => click(button('[data-mode="plan"]', 'Turn on')),
      'Plan turned on by Enter': () => press('{ArrowDown}{Enter}'),
    },
  },
  {
    menu: 'the approval menu',
    opener: () => $('header .wrap > .chip'),
    choices: {
      '"This tab only"': async () => {
        await click(button('.menu', 'Write'))
        await click(button('.menu', 'This tab only'))
      },
      'the profile default': async () => {
        await click(button('.menu', 'Write'))
        await click($('.menu .profile'))
      },
    },
  },
])('$menu', ({ opener, choices }) => {
  test.each(Object.entries(choices))('%s: the focus goes to the composer', async (_name, choose) => {
    await click(opener())
    await choose()
    expect(focused()).toBe('composer')
    // Enter chose; it typed nothing.
    expect(composer().value).toBe('')
  })

  test('Esc gives the focus back to the button that opened it', async () => {
    await click(opener())
    await press('{Escape}')
    expect(document.activeElement, focused()).toBe(opener())
  })
})

test.each([
  ['the model picker', '.bar .model > .chip'],
  ['the reasoning menu', '.bar .chip[title="Thinking level"]'],
  ['the mode menu', '.chip.mode'],
])('%s: a click outside gives the focus back to the button that opened it', async (_name, opener) => {
  await click($(opener))
  // On the corner of what covers the page under the menu.
  await userEvent.click($('.backdrop'), { position: { x: 5, y: 5 } })
  await settle()
  expect(document.activeElement, focused()).toBe($(opener))
})

describe("the objective's form, opened from the mode menu", () => {
  beforeEach(async () => {
    await click($('.chip.mode'))
    await click($('[data-mode="goal"] button'))
    expect(document.activeElement, focused()).toBe($('.setter textarea'))
  })

  test.each([
    ['Esc', () => press('{Escape}')],
    ['Cancel', () => click(button('.setter', 'Cancel'))],
  ])('%s gives the focus back to the Mode chip', async (_name, leave) => {
    await leave()
    expect($('.setter')).toBeNull()
    expect(document.activeElement, focused()).toBe($('.chip.mode'))
  })

  test('Enter sets it: the focus goes to the composer', async () => {
    await press('Make the tests pass{Enter}')
    expect($('.setter')).toBeNull()
    expect(focused()).toBe('composer')
  })
})

test('Plan turned off again: the focus goes to the composer', async () => {
  await click($('.chip.mode'))
  await click(button('[data-mode="plan"]', 'Turn on'))
  // omp says its mode as the next state is read.
  await click($('.chip.mode'))
  await click(button('[data-mode="plan"]', 'Turn off'))
  expect(focused()).toBe('composer')
})

test('the model picker stays in hand when its own button goes away; Esc then goes to the model chip', async () => {
  go.overrides.ModelRoles = async () => ({ profile: { default: 'p/two' }, project: {} })
  await click($('.bar .model > .chip'))
  await click($('.picker .start button'))
  expect($('.picker .start')).toBeNull()
  expect($('.picker').contains(document.activeElement), focused()).toBe(true)
  await press('{Escape}')
  expect(document.activeElement, focused()).toBe($('.bar .model > .chip'))
})

test('"This tab only" restarts omp: the composer has the focus once it is back', async () => {
  go.overrides.SetTabApprovalMode = async () => go.emit.restarting('tab-1', 1, 1, '')
  await click($('header .wrap > .chip'))
  await click(button('.menu', 'Write'))
  await click(button('.menu', 'This tab only'))
  expect(composer().disabled).toBe(true)
  go.emit.restarted('tab-1', { sessionFile: '/s/a.jsonl' }, false)
  await settle()
  expect(focused()).toBe('composer')
})

describe('Stop', () => {
  test.each(['click', 'Enter'])("the bar's, by %s: the focus is in the composer, before and after the reply ends", async (how) => {
    go.emit.frames('tab-1', [{ type: 'agent_start' }])
    await settle()
    if (how === 'click') await click($('.bar .stop'))
    else {
      $('.bar .stop').focus()
      await press('{Enter}')
    }
    expect(focused()).toBe('composer')
    go.emit.frames('tab-1', [{ type: 'agent_end', messages: [] }])
    await settle()
    expect($('.bar .stop')).toBeNull()
    expect(focused()).toBe('composer')
    expect(composer().value).toBe('')
  })

  test('"Stop reply", while a request waits: the focus is in the composer', async () => {
    go.emit.frames('tab-1', [{ type: 'agent_start' }, { type: 'extension_ui_request', method: 'select', id: 'ui-1', title: 'Which one?', options: ['A', 'B'] }])
    await settle()
    await click($('.box .stop'))
    expect(focused()).toBe('composer')
  })
})

describe('opening the side question focuses its field', () => {
  const field = () => $('aside.panel textarea')

  test("by the header's button", async () => {
    await click(button('header.head', 'Aside'))
    expect(document.activeElement, focused()).toBe(field())
  })

  test.each([
    ['/btw', '/btw{Enter}{Enter}'],
    ['/btw and a question, which runs', '/btw why?{Enter}'],
  ])('by %s in the composer', async (_name, keys) => {
    await userEvent.keyboard(keys)
    await settle()
    expect(document.activeElement, focused()).toBe(field())
  })

  test('a question sent from the field leaves the focus there while it runs', async () => {
    await click(button('header.head', 'Aside'))
    await press('why?{Enter}')
    expect(document.activeElement, focused()).toBe(field())
  })

  test('back to the topics, the button pressed goes away: the focus stays in the panel', async () => {
    await click(button('header.head', 'Aside'))
    await press('why?{Enter}')
    await click($('aside.panel header .back'))
    expect(document.activeElement, focused()).toBe($('aside.panel'))
  })
})

describe('closing the search or a panel leaves the focus in the composer', () => {
  async function search() {
    $('.scroller').focus()
    await press('{Control>}f{/Control}')
    expect(document.activeElement).toBe($('.search input'))
  }

  test('the search, by Esc', async () => {
    await search()
    await press('{Escape}')
    expect($('.search')).toBeNull()
    expect(focused()).toBe('composer')
  })

  test('the search, by its button', async () => {
    await search()
    await click($('.search [aria-label="Close (Esc)"]'))
    expect($('.search')).toBeNull()
    expect(focused()).toBe('composer')
  })

  test.each(['Aside', 'Changes', 'Subagents'])('the %s panel, by its close button', async (chip) => {
    await click(button('header.head', chip))
    await click($('aside.panel header > button:last-child'))
    expect($('aside.panel')).toBeNull()
    expect(focused()).toBe('composer')
  })
})

describe('a click on text takes the focus from where it was, for good', () => {
  async function stopFocused() {
    go.emit.frames('tab-1', [{ type: 'agent_start' }])
    await settle()
    $('.bar .stop').focus()
  }
  async function replyEnds() {
    go.emit.frames('tab-1', [{ type: 'agent_end', messages: [] }])
    await settle()
    expect($('.bar .stop')).toBeNull()
  }

  test("a selection in the conversation survives what had the focus going away, and the composer doesn't take it", async () => {
    await stopFocused()
    await userEvent.tripleClick($('.msg .selectable'))
    await settle()
    const selected = getSelection()!.toString()
    expect(selected).not.toBe('')
    await replyEnds()
    expect(focused()).not.toBe('composer')
    expect(getSelection()!.toString()).toBe(selected)
  })

  test("after a click on the header's title, what had the focus going away doesn't send it to the composer", async () => {
    await stopFocused()
    await click($('header.head .title'))
    expect(focused()).toBe('body')
    await replyEnds()
    expect(focused()).toBe('body')
  })
})

test('with the settings open, what had the focus going away leaves the focus in them', async () => {
  await press('{Control>},{/Control}')
  const dialog = $('dialog.modal')
  const extra = dialog.appendChild(document.createElement('button'))
  extra.focus()
  extra.remove()
  await settle()
  expect(dialog.contains(document.activeElement), focused()).toBe(true)
})
