import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))

import MessageList from './MessageList.svelte'
import SearchBar from './SearchBar.svelte'
import { LazyList } from '../lib/lazy.svelte'
import { newTranscript, type Msg } from '../lib/transcript'

let apps: Record<string, unknown>[] = []
afterEach(() => {
  for (const a of apps) unmount(a)
  apps = []
  document.body.innerHTML = ''
})

const wait = (ms = 450) => new Promise((r) => setTimeout(r, ms))

// A reply with a command of several lines, the word on its third line.
async function conversation(query: string) {
  const transcript = newTranscript()
  const command = "python3 - <<'EOF'\nprint('first')\nprint('needle')\nEOF\necho done"
  transcript.tools.c1 = { id: 'c1', name: 'bash', args: { command }, status: 'done', result: { content: [{ type: 'text', text: 'ok' }] } } as any
  const messages: Msg[] = [
    { key: 'm1', role: 'assistant', streaming: false, content: [{ type: 'text', text: 'Looking for it.' }, { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command } }] },
  ]
  const scroller = document.createElement('div')
  scroller.style.cssText = 'height:400px;width:700px;overflow-y:auto;position:relative'
  document.body.append(scroller)
  const lazy = new LazyList()
  apps.push(mount(MessageList, { target: scroller, props: { messages, transcript, lazy, root: scroller } }))
  apps.push(mount(SearchBar, { target: document.body, props: { messages, lazy, root: scroller, claims: () => true, request: { query, seq: 1 } } }))
  await tick()
  flushSync()
  await wait()
  return scroller
}

test('the match on show is marked in the command, whose card opens for it', async () => {
  const scroller = await conversation('needle')
  expect(scroller.querySelector('.tool .steps, .tool pre.cmd')).not.toBeNull()
  const boxes = scroller.querySelectorAll('.search-box.current:not(.whole)')
  expect(boxes.length).toBeGreaterThan(0)
  expect(scroller.querySelector('.search-box.whole')).toBeNull()
  const at = boxes[0].getBoundingClientRect()
  const line = [...scroller.querySelectorAll('.tool .searchable')].find((e) => e.textContent?.includes('needle'))!.getBoundingClientRect()
  expect(at.top).toBeGreaterThanOrEqual(line.top - 1)
  expect(at.bottom).toBeLessThanOrEqual(line.bottom + 1)
})

// Every step lands with the mark on the word, whatever the card around it did on the way.
test('stepping through matches in commands and text keeps the current mark on its word', async () => {
  const transcript = newTranscript()
  const messages: Msg[] = []
  for (let i = 0; i < 6; i++) {
    const command = `python3 - <<'EOF'\nprint('svelte ${i}')\n${'x = 1\n'.repeat(60)}print('svelte again')\nEOF\ncd /a/svelte && echo ${i}`
    transcript.tools[`c${i}`] = { id: `c${i}`, name: 'bash', args: { command }, status: 'done', result: { content: [{ type: 'text', text: 'ok' }] } } as any
    messages.push({
      key: `m${i}`,
      role: 'assistant',
      streaming: false,
      content: [
        { type: 'text', text: `Step ${i}: svelte first.\n\n${'Some more words here. '.repeat(30)}` },
        { type: 'toolCall', id: `c${i}`, name: 'bash', arguments: { command } },
        { type: 'text', text: `After ${i}: svelte last.` },
      ],
    })
  }
  const scroller = document.createElement('div')
  scroller.style.cssText = 'height:400px;width:700px;overflow-y:auto;position:relative'
  document.body.append(scroller)
  const lazy = new LazyList()
  apps.push(mount(MessageList, { target: scroller, props: { messages, transcript, lazy, root: scroller } }))
  apps.push(mount(SearchBar, { target: document.body, props: { messages, lazy, root: scroller, claims: () => true, request: { query: 'svelte', seq: 1 } } }))
  await tick()
  flushSync()
  await wait(1500)
  const down = document.querySelectorAll<HTMLButtonElement>('.search button')[1]
  const bad: string[] = []
  for (let step = 0; step < 14; step++) {
    const count = document.querySelector('.count')?.textContent ?? ''
    const mark = scroller.querySelector<HTMLElement>('.search-box.current')
    if (!mark) bad.push(`${count}: no mark`)
    else {
      const at = mark.getBoundingClientRect()
      const hit = [...document.elementsFromPoint(at.left + at.width / 2, at.top + at.height / 2)].find((e) => e.closest('.msg'))
      const word = hit?.closest('.msg')
      const text = word?.textContent ?? ''
      const range = document.createRange()
      // the word under the mark, read from the page
      const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT)
      let found = false
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        for (let i = n.data.indexOf('svelte'); i >= 0; i = n.data.indexOf('svelte', i + 1)) {
          range.setStart(n, i)
          range.setEnd(n, i + 6)
          const r = range.getBoundingClientRect()
          if (r.width > 0 && Math.abs(r.left - at.left) < 3 && Math.abs(r.top - at.top) < 3) {
            // and the word is to be seen there, not cut off by a block around it
            const stack = document.elementsFromPoint(at.left + at.width / 2, at.top + at.height / 2)
            const top = stack.find((e) => !e.closest('.search-layer, .search'))
            if (top && n.parentElement!.contains(top)) found = true
          }
        }
      }
      if (!found) bad.push(`${count}: mark at ${Math.round(at.top)} not on a word (${text.slice(0, 20)})`)
    }
    down.click()
    await wait(500)
  }
  expect(bad).toEqual([])
}, 60000)
