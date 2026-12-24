// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { guardFocus } from './focus'
import { pushLayer } from './layers'

guardFocus(window)

/** The page is watched: what it saw is acted on after the change. */
const settle = () => new Promise((r) => setTimeout(r))
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const composer = () => $<HTMLTextAreaElement>('textarea[data-composer]')
const focus = (selector: string) => {
  $(selector).focus()
  expect(document.activeElement).toBe($(selector))
}

beforeEach(() => {
  document.body.innerHTML = `
    <p tabindex="-1" id="elsewhere">text</p>
    <div id="panel"><button id="close">close</button></div>
    <div role="menu" tabindex="-1" id="menu"><button id="item">item</button></div>
    <aside tabindex="-1" id="side"><button id="row">row</button></aside>
    <textarea data-composer></textarea>`
})
afterEach(async () => {
  vi.restoreAllMocks()
  ;(document.activeElement as HTMLElement | null)?.blur()
  document.body.innerHTML = ''
  await settle()
})

describe('what has the focus goes away', () => {
  test('removed with its panel: the composer takes the focus', async () => {
    focus('#close')
    $('#panel').remove()
    await settle()
    expect(document.activeElement).toBe(composer())
  })

  test('disabled: the composer takes the focus', async () => {
    focus('#close')
    $<HTMLButtonElement>('#close').disabled = true
    await settle()
    expect(document.activeElement).toBe(composer())
  })

  test('in a menu still open: the menu keeps the focus', async () => {
    focus('#item')
    $('#item').remove()
    await settle()
    expect(document.activeElement).toBe($('#menu'))
  })

  test('in a menu that goes with it: the composer takes the focus', async () => {
    focus('#item')
    $('#menu').remove()
    await settle()
    expect(document.activeElement).toBe(composer())
  })

  test('in a side panel still open: the panel keeps the focus, not the composer, where typing would go to the agent', async () => {
    focus('#row')
    $('#row').remove()
    await settle()
    expect(document.activeElement).toBe($('#side'))
  })

  test('with a modal open: the focus stays in the modal', async () => {
    const modal = document.body.appendChild(document.createElement('div'))
    modal.tabIndex = -1
    modal.innerHTML = '<button id="in-modal">ok</button>'
    const layer = pushLayer(modal, () => {}, true)
    focus('#in-modal')
    $('#in-modal').remove()
    await settle()
    expect(document.activeElement).toBe(modal)
    layer.remove()
  })

  test('the window without the focus: nothing takes it', async () => {
    focus('#close')
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    $('#panel').remove()
    await settle()
    expect(document.activeElement).toBe(document.body)
  })

  test('after the user left it for elsewhere, nothing moves', async () => {
    focus('#close')
    $('#close').blur()
    await settle()
    $('#panel').remove()
    await settle()
    expect(document.activeElement).toBe(document.body)
  })

  test('after another element took the focus, it stays there', async () => {
    focus('#close')
    focus('#elsewhere')
    $('#panel').remove()
    await settle()
    expect(document.activeElement).toBe($('#elsewhere'))
  })
})

describe('the composer closed with the focus on it', () => {
  /** Disabled, and the focus dropped from it, as an engine does: both before anyone looks. */
  async function close() {
    focus('textarea')
    composer().blur()
    composer().disabled = true
    await settle()
    expect(document.activeElement).toBe(document.body)
  }

  test('takes it back once it opens', async () => {
    await close()
    composer().disabled = false
    await settle()
    expect(document.activeElement).toBe(composer())
  })

  test('leaves it where the user clicked meanwhile', async () => {
    await close()
    $('#elsewhere').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    composer().disabled = false
    await settle()
    expect(document.activeElement).toBe(document.body)
  })
})
