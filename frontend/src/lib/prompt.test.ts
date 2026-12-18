import { describe, expect, test } from 'vitest'
import { promptParts, promptText } from './prompt'

describe('prompt parts', () => {
  test('fenced blocks and inline code are code; the rest stays as typed', () => {
    const text = 'Why does `foo_bar` fail?\n```go title\nfunc main() {}\n```\n# not a title, _not italic_ <T>'
    expect(promptParts(text)).toEqual([
      { kind: 'text', text: 'Why does ' },
      { kind: 'inline', text: 'foo_bar' },
      { kind: 'text', text: ' fail?' },
      { kind: 'code', text: 'func main() {}', lang: 'go' },
      { kind: 'text', text: '# not a title, _not italic_ <T>' },
    ])
  })

  test('a fence closes only with the same character, at least as long', () => {
    expect(promptParts('~~~~\n```\nx\n~~~\n~~~~~')).toEqual([{ kind: 'code', text: '```\nx\n~~~', lang: '' }])
  })

  test('an open fence or a lone backtick is text', () => {
    expect(promptParts('```js\nlet a\nno end')).toEqual([{ kind: 'text', text: '```js\nlet a\nno end' }])
    expect(promptParts("it's `half and\n`spanning`")).toEqual([
      { kind: 'text', text: "it's `half and\n" },
      { kind: 'inline', text: 'spanning' },
    ])
  })

  test('longer backtick runs hold backticks', () => {
    expect(promptParts('use `` a`b `` here')).toEqual([
      { kind: 'text', text: 'use ' },
      { kind: 'inline', text: 'a`b' },
      { kind: 'text', text: ' here' },
    ])
  })

  test('search reads the code without fences or backticks', () => {
    expect(promptText('see `x`:\n```sh\nls\n```\ndone')).toBe('see x:\nls\ndone')
  })
})
