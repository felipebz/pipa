// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [] }, errorText: String }))

import Dialogs from './Dialogs.svelte'
import { frames } from '../lib/__fixtures__/recordings'
import type { TabState, UiRequest } from '../lib/tab.svelte'
import { layerOpen, pushLayer } from '../lib/layers'

/** The recorded approval of a write: Approve, Approve write for this session, Deny. */
const approval = frames('approvals').find((f) => f.type === 'extension_ui_request' && f.method === 'select') as unknown as UiRequest

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function fakeTab(ui: UiRequest[]) {
  const tab = $state({ ui, title: 'My tab', cwd: '/work', approvalTargetOf: () => null, answer: vi.fn() })
  return tab as typeof tab & TabState
}

function show(ui: UiRequest[] = [approval]) {
  const tab = fakeTab(ui)
  app = mount(Dialogs, { target: document.body, props: { tab } })
  flushSync()
  return tab
}

const box = () => document.querySelector<HTMLElement>('.dialog')!
function key(at: Element, k: string, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  at.dispatchEvent(e)
  flushSync()
  return e
}

/** The composer: a field outside the request, focused. */
function composer() {
  const ta = document.createElement('textarea')
  document.body.append(ta)
  ta.focus()
  return ta
}

describe('keys answer a request only when meant for it', () => {
  test('the request takes focus itself, not the option that allows', () => {
    show()
    expect(document.activeElement).toBe(box())
    expect(document.querySelector('.jump')).toBeNull()
  })

  test('1 with the focus on the request approves; so does a click', () => {
    let tab = show()
    key(box(), '1')
    expect(tab.answer).toHaveBeenCalledWith(approval.id, { value: approval.options![0] })
    unmount(app!)
    tab = show()
    document.querySelectorAll<HTMLButtonElement>('.opt')[0].click()
    expect(tab.answer).toHaveBeenCalledWith(approval.id, { value: approval.options![0] })
  })

  test('Ctrl+1 and Alt+1 (switching tabs) answer nothing', () => {
    const tab = show()
    key(box(), '1', { ctrlKey: true })
    key(box(), '1', { altKey: true })
    key(box(), '1', { metaKey: true })
    expect(tab.answer).not.toHaveBeenCalled()
  })

  test('a held key answers nothing', () => {
    const tab = show()
    key(box(), '1', { repeat: true })
    key(box(), 'Enter', { repeat: true })
    expect(tab.answer).not.toHaveBeenCalled()
  })

  test('with settings open over the request, 1 and Esc answer nothing; once they close, 1 does', () => {
    const tab = show()
    const settings = document.createElement('div')
    settings.innerHTML = '<button>General</button>'
    document.body.append(settings)
    const layer = pushLayer(settings, () => layer.remove(), true)
    settings.querySelector('button')!.focus()
    key(document.activeElement!, '1')
    // Even with the focus left on the request, the layer over it takes the keys; Esc closes the layer only.
    box().focus()
    key(box(), '1')
    key(box(), 'Escape')
    expect(tab.answer).not.toHaveBeenCalled()
    expect(layerOpen()).toBe(false)
    key(box(), '1')
    expect(tab.answer).toHaveBeenCalledWith(approval.id, { value: approval.options![0] })
  })

  test('Esc in the composer leaves the request alone; Esc on the request cancels it', () => {
    const tab = show()
    const ta = composer()
    key(ta, 'Escape')
    key(ta, '1')
    expect(tab.answer).not.toHaveBeenCalled()
    box().focus()
    key(box(), 'Escape')
    expect(tab.answer).toHaveBeenCalledWith(approval.id, { cancelled: true })
  })

  test('a request that arrives while typing keeps the composer focused, says it waits, and Alt+↑ reaches it', () => {
    const ta = composer()
    const tab = show()
    expect(document.activeElement).toBe(ta)
    expect(document.querySelector('.jump')?.textContent).toContain('dialog.waiting')
    key(ta, '1')
    expect(tab.answer).not.toHaveBeenCalled()
    key(ta, 'ArrowUp', { altKey: true })
    expect(document.activeElement).toBe(box())
    expect(document.querySelector('.jump')).toBeNull()
    key(box(), '1')
    expect(tab.answer).toHaveBeenCalledWith(approval.id, { value: approval.options![0] })
  })

  test('a request that replaces another ignores a key pressed before it appeared', () => {
    const next = { ...approval, id: 'next' }
    const tab = show([approval, next])
    key(box(), '1')
    expect(tab.answer).toHaveBeenCalledTimes(1)
    const early = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true })
    tab.ui = [next]
    flushSync()
    expect(document.activeElement).toBe(box())
    box().dispatchEvent(early)
    key(box(), '1', { repeat: true })
    expect(tab.answer).toHaveBeenCalledTimes(1)
    key(box(), '1')
    expect(tab.answer).toHaveBeenLastCalledWith('next', { value: approval.options![0] })
  })

  test('a request back with its tab shows whether it has focus', () => {
    const tab = show()
    tab.ui = []
    flushSync()
    const ta = composer()
    tab.ui = [approval]
    flushSync()
    expect(document.activeElement).toBe(ta)
    expect(document.querySelector('.jump')).not.toBeNull()
    ta.remove()
    tab.ui = []
    flushSync()
    tab.ui = [approval]
    flushSync()
    expect(document.activeElement).toBe(box())
    expect(document.querySelector('.jump')).toBeNull()
  })
})

describe('every kind of request', () => {
  const confirm = { id: 'c', method: 'confirm', title: 'Proceed?' } as UiRequest
  const input = { id: 'i', method: 'input', title: 'Name?' } as UiRequest
  const ask = { id: 'a', method: 'ask', questions: [{ id: 'q', question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }] } as unknown as UiRequest
  const form = { id: 'f', method: 'form', html: '<form><label>Name <input name="n"></label></form>' } as unknown as UiRequest

  test('confirm: the request has focus, not Yes; Enter on it answers nothing', () => {
    const tab = show([confirm])
    expect(document.activeElement).toBe(box())
    key(box(), 'Enter')
    key(box(), '1')
    expect(tab.answer).not.toHaveBeenCalled()
  })

  test('input and form focus their field; ask focuses the request', () => {
    show([input])
    expect(document.activeElement).toBe(document.querySelector('.dialog input'))
    unmount(app!)
    show([form])
    expect(document.activeElement).toBe(document.querySelector('.dialog form input'))
    unmount(app!)
    show([ask])
    expect(document.activeElement).toBe(box())
  })

  test.each([
    ['confirm', confirm],
    ['input', input],
    ['ask', ask],
    ['form', form],
  ])('%s: arriving while typing keeps the composer; its Esc cancels nothing', (_, r) => {
    const ta = composer()
    const tab = show([r])
    expect(document.activeElement).toBe(ta)
    key(ta, 'Escape')
    expect(tab.answer).not.toHaveBeenCalled()
  })
})
