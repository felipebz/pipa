// The plan's task actions in a real browser, with real key presses: out of the
// row until the mouse or the keyboard is on it, and reached with Tab.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '../style.css'

/** the lists sent to omp */
const sent = vi.hoisted(() => [] as unknown[])
vi.mock('../lib/bridge', () => ({
  call: async (_tab: string, command: string, args?: { phases?: unknown }) => {
    if (command !== 'set_todos') return null
    sent.push(args!.phases)
    return null
  },
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import TodoPanel from './TodoPanel.svelte'
import { TabState } from '../lib/tab.svelte'
import { t } from '../lib/i18n.svelte'
import { guardFocus } from '../lib/focus'

// As in the app: when what has the focus goes away and nothing takes it, the composer does.
guardFocus(window)

let app: Record<string, unknown> | null = null
let tab: TabState
/** where the mouse rests: outside the panel */
let away: HTMLElement
beforeEach(async () => {
  sent.length = 0
  tab = new TabState('tab-1', '/work', {}, '')
  tab.todos = [
    {
      name: '',
      tasks: [
        { content: 'Write the parser', status: 'in_progress' },
        { content: 'Test the parser', status: 'pending' },
      ],
    },
  ]
  app = mount(TodoPanel, { target: document.body, props: { tab } })
  away = document.body.appendChild(Object.assign(document.createElement('div'), { textContent: 'away' }))
  document.body.appendChild(document.createElement('textarea')).dataset.composer = ''
  await userEvent.hover(away)
  flushSync()
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 3; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}

async function press(keys: string) {
  await userEvent.keyboard(keys)
  await settle()
}

const header = () => document.querySelector<HTMLButtonElement>('.fold .bar')!
const rows = () => [...document.querySelectorAll<HTMLElement>('.task')]
const action = (row: number, key: Parameters<typeof t>[0]) => rows()[row].querySelector<HTMLButtonElement>(`button[aria-label="${t(key)}"]`)!
/** Visible to the user: a box, opaque, and the point at its middle hits it. */
function visible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect()
  if (r.width < 1 || r.height < 1) return false
  for (let e: Element | null = el; e; e = e.parentElement) if (getComputedStyle(e).opacity !== '1') return false
  return document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) === el
}
/** how far the row's text stops short of the row's end: none when the actions take no room */
const taken = (row: number) => rows()[row].getBoundingClientRect().right - rows()[row].querySelector('.text')!.getBoundingClientRect().right
const shown = (row: number) => [...rows()[row].querySelectorAll('button')].filter(visible).map((b) => b.ariaLabel)

describe('with the agent stopped', () => {
  test('rows without the mouse or the focus show no actions and give the text the whole width', () => {
    for (const row of [0, 1]) {
      expect(shown(row)).toEqual([])
      expect(taken(row)).toBe(0)
    }
  })

  test('the mouse over a row shows its actions only', async () => {
    await userEvent.hover(rows()[1])
    expect(shown(1)).toEqual([t('todo.markDone'), t('todo.abandon'), t('todo.edit')])
    expect(shown(0)).toEqual([])
    await userEvent.hover(away)
    expect(shown(1)).toEqual([])
    expect(taken(1)).toBe(0)
  })

  test('Tab from the header goes through each row’s actions, visible while the focus is in the row', async () => {
    header().focus()
    await press('{Tab}')
    expect(document.activeElement).toBe(action(0, 'todo.markDone'))
    expect(visible(action(0, 'todo.markDone'))).toBe(true)
    expect(taken(1)).toBe(0)

    await press('{Tab}{Tab}{Tab}')
    expect(document.activeElement).toBe(action(1, 'todo.markDone'))
    expect(visible(action(1, 'todo.markDone'))).toBe(true)
    expect(shown(0)).toEqual([])
    expect(taken(0)).toBe(0)

    // And back up, into the last action of the row above.
    await press('{Shift>}{Tab}{/Shift}')
    expect(document.activeElement).toBe(action(0, 'todo.edit'))
    expect(visible(action(0, 'todo.edit'))).toBe(true)
  })

  test('a task closed or reopened with the keyboard leaves the focus on its row, on the edit button that stays', async () => {
    action(1, 'todo.markDone').focus()
    await press('{Enter}')
    expect(sent).toHaveLength(1)
    expect(document.activeElement).toBe(action(1, 'todo.edit'))
    expect(shown(1)).toEqual([t('todo.reopen'), t('todo.edit')])

    await press('{Shift>}{Tab}{/Shift}{Enter}')
    expect(sent).toHaveLength(2)
    expect(document.activeElement).toBe(action(1, 'todo.edit'))
    expect(shown(1)).toEqual([t('todo.markDone'), t('todo.abandon'), t('todo.edit')])
  })

  test('a task closed with the mouse hides its actions once the mouse leaves', async () => {
    await userEvent.hover(rows()[1])
    await userEvent.click(action(1, 'todo.markDone'))
    await settle()
    await userEvent.hover(away)
    expect(shown(1)).toEqual([])
  })

  test.each([
    ['Enter', 'Test the lexer'],
    ['Escape', 'Test the parser'],
  ])('%s ends rewording a task with the focus back on its edit button', async (key, text) => {
    action(1, 'todo.edit').focus()
    await press('{Enter}')
    await userEvent.fill(document.querySelector<HTMLInputElement>('.edit')!, 'Test the lexer')
    await press(`{${key}}`)
    expect(rows()[1].querySelector('.text')?.textContent).toBe(text)
    expect(document.activeElement).toBe(action(1, 'todo.edit'))
    expect(visible(action(1, 'todo.edit'))).toBe(true)
    expect(sent).toHaveLength(key === 'Enter' ? 1 : 0)
  })
})
