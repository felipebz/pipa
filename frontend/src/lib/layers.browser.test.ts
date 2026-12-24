// Tab at the ends of the window, in a real browser: past the last control the focus used to
// leave the page (and in WebKitGTK the keyboard stayed out until a click).
import { afterEach, expect, test } from 'vitest'
import { userEvent } from 'vitest/browser'
import { cycleFocus } from './layers'

/** ends the listeners a test added */
let over = new AbortController()
afterEach(() => {
  over.abort()
  over = new AbortController()
  document.body.innerHTML = ''
})

function show(html: string) {
  document.body.innerHTML = html
}
const el = (id: string) => document.getElementById(id)!
const focused = () => document.activeElement?.id || document.activeElement?.tagName

test('Tab past the last control goes to the first, Shift+Tab before the first goes to the last', async () => {
  show('<button id="a">a</button><input id="b"><button id="c">c</button>')
  el('c').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('a')
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('c')
})

test('Shift+Tab as WebKitGTK says it, a key with no name, goes round too', () => {
  show('<button id="a">a</button><button id="c">c</button>')
  el('a').focus()
  const e = new KeyboardEvent('keydown', { key: 'Unidentified', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
  el('a').dispatchEvent(e)
  expect(focused()).toBe('c')
  expect(e.defaultPrevented).toBe(true)
})

test('between the ends the browser moves the focus, also from something Tab does not stop at', async () => {
  show('<button id="a">a</button><div id="log" tabindex="-1">text</div><input id="b"><button id="c">c</button>')
  el('a').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('b')
  // From the conversation, focused by a click: on to the control after it, not back to the window's first.
  el('log').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('b')
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('a')
})

test('with the focus nowhere, Shift+Tab goes to the last control', async () => {
  show('<button id="a">a</button><button id="c">c</button>')
  expect(document.activeElement).toBe(document.body)
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('c')
})

test('what Tab cannot reach is not an end: disabled, not shown, in a closed fold', async () => {
  show(`
    <button id="a">a</button><button id="b">b</button>
    <button id="off" disabled>off</button>
    <button id="none" style="display: none">none</button>
    <span style="display: none"><button id="inside">inside</button></span>
    <button id="unseen" style="visibility: hidden">unseen</button>
    <details><summary id="fold">fold</summary><button id="folded">folded</button></details>`)
  el('fold').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('a')
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('fold')
})

test('a row that holds controls: Shift+Tab from the first of them goes to the row', async () => {
  show('<div id="row" tabindex="0"><button id="x">x</button></div><button id="c">c</button>')
  el('x').focus()
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('row')
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('c')
})

test('a field that takes Tab for itself keeps it', async () => {
  show('<button id="a">a</button><textarea id="t"></textarea>')
  el('t').addEventListener('keydown', (e) => e.key === 'Tab' && e.preventDefault())
  el('t').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('t')
})

test('inside a layer that keeps the focus, the ends are its own; from outside, Tab goes into it', async () => {
  show('<button id="behind">behind</button><div id="box" tabindex="-1"><button id="one">one</button><button id="two">two</button></div><button id="after">after</button>')
  window.addEventListener('keydown', (e) => cycleFocus(e, el('box')), { capture: true, signal: over.signal })
  el('two').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('one')
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('two')
  // The box itself, focused as it opens: Shift+Tab has nothing before it inside.
  el('box').focus()
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
  expect(focused()).toBe('two')
  el('behind').focus()
  await userEvent.keyboard('{Tab}')
  expect(focused()).toBe('one')
})
