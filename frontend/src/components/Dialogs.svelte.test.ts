// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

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
  const tab = $state({ ui, title: 'My tab', cwd: '/work', approvalTargetOf: () => null, answer: vi.fn(), requestDrafts: new Map() })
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

  test('a request that shows again with the same id, left for the composer, keeps the composer focused', () => {
    const tab = show()
    const ta = composer()
    tab.ui = []
    flushSync()
    tab.ui = [approval]
    flushSync()
    expect(document.activeElement).toBe(ta)
    expect(document.querySelector('.jump')).not.toBeNull()
  })
})

describe('an option that writes a permission later sessions keep', () => {
  /** omp's "Ask and remember" approval of a read: the folder or the file, for the session or for good; once; or no. */
  const OPTIONS = ['Approve Directory: /work', 'Approve File', 'Always Approve Directory: /work', 'Always Approve File', 'Approve Once', 'Deny']
  const cached = { ...approval, id: 'cached', options: OPTIONS } as UiRequest
  const options = () => [...document.querySelectorAll<HTMLButtonElement>('.opt')]
  const numbers = () => options().map((o) => o.querySelector('kbd')?.textContent ?? '')

  test('has no number and answers to no number key; the others keep the number of their place', () => {
    const tab = show([cached])
    expect(numbers()).toEqual(['1', '2', '', '', '5', '6'])
    key(box(), '3')
    key(box(), '4')
    expect(tab.answer).not.toHaveBeenCalled()
    key(box(), '5')
    expect(tab.answer).toHaveBeenCalledWith('cached', { value: 'Approve Once' })
  })

  test('is chosen by a click, or by Enter on it once Tab reached it', () => {
    const tab = show([cached])
    // Enter is left to the button, which the browser then clicks.
    options()[3].focus()
    expect(key(options()[3], 'Enter').defaultPrevented).toBe(false)
    options()[3].click()
    expect(tab.answer).toHaveBeenCalledWith('cached', { value: 'Always Approve File' })
  })

  test('"Always Approve", alone, is one too; the same words in a choice that is no approval keep their number', () => {
    let tab = show([{ ...approval, id: 'tool', options: ['Approve', 'Always Approve', 'Deny'] } as UiRequest])
    expect(numbers()).toEqual(['1', '', '3'])
    key(box(), '2')
    expect(tab.answer).not.toHaveBeenCalled()
    unmount(app!)
    tab = show([{ id: 'plain', method: 'select', title: 'Which?', options: OPTIONS } as UiRequest])
    expect(numbers()).toEqual(['1', '2', '3', '4', '5', '6'])
    key(box(), '3')
    expect(tab.answer).toHaveBeenCalledWith('plain', { value: OPTIONS[2] })
  })

  describe("omp's question whether tool calls written as text may run, which is no approval", () => {
    const OFF = 'Keep off (recommended)'
    const ON = 'Dangerously enable for this model (saved)'
    const asked = (options: string[]) => ({ id: 'text-tools', method: 'select', title: 'Dangerously enable in-band text tool calls?', options }) as UiRequest

    test('the saved answer takes a click, or Tab and Enter; the other keeps its 1', () => {
      const tab = show([asked([OFF, ON])])
      expect(numbers()).toEqual(['1', ''])
      expect(options().map((o) => o.title)).toEqual(['', 'dialog.permanentHint'])
      key(box(), '2')
      expect(tab.answer).not.toHaveBeenCalled()
      options()[1].focus()
      expect(key(options()[1], 'Enter').defaultPrevented).toBe(false)
      options()[1].click()
      expect(tab.answer).toHaveBeenCalledWith('text-tools', { value: ON })
      key(box(), '1')
      expect(tab.answer).toHaveBeenLastCalledWith('text-tools', { value: OFF })
    })

    test.each([
      ['its first answer reworded', ['Keep off', ON], 2],
      ['its saved answer reworded', [OFF, 'Enable for this model (saved)'], 2],
      ['another answer beside them', [OFF, ON, 'Ask me later'], 2],
      ['the saved answer among others', ['Yes', ON], 2],
    ])('%s: a choice as any other', (_name, texts, n) => {
      const tab = show([asked(texts)])
      expect(numbers()).toEqual(texts.map((_, i) => `${i + 1}`))
      key(box(), `${n}`)
      expect(tab.answer).toHaveBeenCalledWith('text-tools', { value: texts[n - 1] })
    })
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

describe('a request left for another tab comes back as it was', () => {
  const form = {
    id: 'f1',
    method: 'form',
    html:
      '<form><fieldset><legend>Database</legend>' +
      '<label><input type="radio" name="db" value="sqlite" checked> SQLite</label>' +
      '<label><input type="radio" name="db" value="postgres"> Postgres</label></fieldset>' +
      '<label>Notes <textarea name="notes"></textarea></label></form>',
  } as unknown as UiRequest
  const ask = {
    id: 'a1',
    method: 'ask',
    questions: [{ id: 'q', question: 'Which database?', recommended: 0, options: [{ label: 'SQLite' }, { label: 'Postgres' }] }],
  } as unknown as UiRequest

  /** Dialogs follows the active tab, as in the window: away() and back() are Ctrl+1 / Ctrl+2. */
  function tabs(first: UiRequest[]) {
    const a = fakeTab(first)
    const b = fakeTab([])
    const props = $state<{ tab: TabState }>({ tab: a })
    app = mount(Dialogs, { target: document.body, props })
    flushSync()
    const to = async (t: TabState) => {
      props.tab = t
      flushSync()
      await tick()
      const frame = Promise.withResolvers<number>()
      requestAnimationFrame(frame.resolve)
      await frame.promise
      flushSync()
    }
    return { a, away: () => to(b), back: () => to(a) }
  }
  function type(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
    el.focus()
    el.value = text
    el.setSelectionRange(3, 3)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }))
    flushSync()
  }
  const radios = () => Array.from(document.querySelectorAll<HTMLInputElement>('.dialog input[type=radio]'))
  const other = () => document.querySelector<HTMLInputElement>('.dialog input.other')!

  test('form: "Other", the other fields and the focus come back after two switches; the default does not', async () => {
    const { a, away, back } = tabs([form])
    expect(radios()[0].checked).toBe(true)
    const notes = document.querySelector<HTMLTextAreaElement>('.dialog textarea')!
    notes.value = 'replica too'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    type(other(), 'postgres on staging')
    expect(radios().some((r) => r.checked)).toBe(false)

    await away()
    expect(document.querySelector('.dialog')).toBeNull()
    await back()
    expect(other().value).toBe('postgres on staging')
    expect(radios().map((r) => r.checked)).toEqual([false, false])
    expect(document.querySelector<HTMLTextAreaElement>('.dialog textarea')!.value).toBe('replica too')
    expect(document.activeElement).toBe(other())
    expect(other().selectionStart).toBe(3)

    await away()
    await back()
    expect(other().value).toBe('postgres on staging')
    expect(radios().some((r) => r.checked)).toBe(false)
    document.querySelector<HTMLButtonElement>('.dialog .btn.primary')!.click()
    expect(a.answer).toHaveBeenCalledWith('f1', { data: { db: 'postgres on staging', notes: 'replica too' } })
  })

  test('form: a radio picked over the default stays picked', async () => {
    const { away, back } = tabs([form])
    radios()[1].click()
    flushSync()
    await away()
    await back()
    expect(radios().map((r) => r.checked)).toEqual([false, true])
  })

  test('ask: the option chosen over the recommended one and the "Other" text come back', async () => {
    const { a, away, back } = tabs([ask])
    const on = () => Array.from(document.querySelectorAll('.dialog .opt.on'), (o) => o.textContent?.trim())
    expect(on()).toEqual(['◉ SQLite'])
    document.querySelectorAll<HTMLButtonElement>('.dialog .opt')[1].click()
    flushSync()
    type(document.querySelector<HTMLInputElement>('.dialog input.field')!, 'postgres on staging')
    await away()
    await back()
    await away()
    await back()
    expect(on()).toEqual(['◉ Postgres'])
    expect(document.querySelector<HTMLInputElement>('.dialog input.field')!.value).toBe('postgres on staging')
    document.querySelector<HTMLButtonElement>('.dialog .btn.primary')!.click()
    expect(a.answer).toHaveBeenCalledWith('a1', { answers: [{ id: 'q', selectedOptions: [], customInput: 'postgres on staging' }] })
  })

  test('editor: the text comes back, not the prefill', async () => {
    const { away, back } = tabs([{ id: 'e1', method: 'editor', title: 'Commit message', prefill: 'fix: ' } as UiRequest])
    const field = () => document.querySelector<HTMLTextAreaElement>('.dialog textarea')!
    expect(field().value).toBe('fix: ')
    type(field(), 'fix: keep the answer')
    await away()
    await back()
    expect(field().value).toBe('fix: keep the answer')
  })

  test('approval: the preview keeps its scroll; left for the composer, the focus stays there', async () => {
    const { away, back } = tabs([approval])
    const scroll = () => document.querySelector<HTMLElement>('.dialog .scroll')!
    scroll().scrollTop = 40
    scroll().dispatchEvent(new Event('scroll'))
    const ta = composer()
    await away()
    await back()
    expect(scroll().scrollTop).toBe(40)
    expect(document.activeElement).toBe(ta)
    expect(document.querySelector('.jump')).not.toBeNull()
  })

  test('back with a modal open, the focus stays in the modal', async () => {
    const { away, back } = tabs([form])
    type(other(), 'postgres')
    await away()
    const modal = document.createElement('div')
    modal.tabIndex = -1
    document.body.append(modal)
    modal.focus()
    const layer = pushLayer(modal, () => {}, true)
    await back()
    expect(document.activeElement).toBe(modal)
    expect(other().value).toBe('postgres')
    layer.remove()
  })

  test('a new request with the same title starts from its defaults', async () => {
    const { a, away, back } = tabs([form])
    type(other(), 'postgres on staging')
    await away()
    a.ui = [{ ...form, id: 'f2' } as UiRequest]
    await back()
    expect(other().value).toBe('')
    expect(radios().map((r) => r.checked)).toEqual([true, false])
  })
})
