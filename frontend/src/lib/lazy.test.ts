import { describe, expect, test, vi } from 'vitest'
import { estimateHeight, plainText } from './lazy.svelte'
import { fromHistory } from './transcript'
import { history } from './__fixtures__/recordings'

vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, has: () => true }))

describe('a message far from the view', () => {
  test('shows its text as written and a line per tool call, so the browser search still finds it', () => {
    const reply = fromHistory(history('reopen-edit')).messages.find((m) => m.role === 'assistant' && JSON.stringify(m.content).includes('toolCall'))!
    const text = plainText(reply)
    expect(text).toContain('hello.go')
    const msg = {
      key: 'k',
      role: 'assistant',
      streaming: false,
      content: [
        { type: 'thinking', thinking: 'secret plan' },
        { type: 'text', text: '## Title\n\n```go\nfunc x() {}\n```' },
        { type: 'toolCall', id: 't', name: 'bash', arguments: { command: 'go test ./...' } },
      ],
    }
    expect(plainText(msg)).toBe('## Title\n\n```go\nfunc x() {}\n```\n\ntool.bash go test ./...')
  })

  test('takes room close to its rendered height before it is laid out', () => {
    const short = { key: 'a', role: 'assistant', streaming: false, content: [{ type: 'text', text: 'Done.' }] }
    const long = {
      key: 'b',
      role: 'assistant',
      streaming: false,
      content: [
        { type: 'text', text: 'Intro.\n\n```ts\n' + 'const x = 1\n'.repeat(60) + '```\n\n```mermaid\nflowchart LR\n a --> b\n```' },
        { type: 'toolCall', id: 'e', name: 'edit', arguments: {} },
      ],
    }
    expect(estimateHeight(short)).toBeLessThan(80)
    // 60 code lines at 20px, a diagram and an open edit diff
    expect(estimateHeight(long)).toBeGreaterThan(60 * 20 + 260 + 420)
    expect(estimateHeight(long)).toBeLessThan(60 * 20 + 260 + 420 + 300)
  })
})
