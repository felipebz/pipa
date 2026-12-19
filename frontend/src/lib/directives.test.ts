import { describe, expect, it, vi } from 'vitest'
import { directiveName, stepOf } from './directives'
import { markdownHtml, markdownText } from './markdown'

vi.mock('./i18n.svelte', () => ({
  i18n: { locale: 'en' },
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
  tn: (key: string) => key,
  has: () => false,
}))

/** The tab labels and panels of the first tab group in html. */
function tabsOf(html: string) {
  return {
    tabs: [...html.matchAll(/role="tab" data-tab="\d+" aria-selected="(true|false)"[^>]*>(.*?)<\/button>/g)].map((m) => `${m[2]}${m[1] === 'true' ? '*' : ''}`),
    panels: [...html.matchAll(/<div class="tabpanel" role="tabpanel"( hidden)?>([\s\S]*?)<\/div>/g)].map((m) => `${m[2].trim()}${m[1] ? ' (hidden)' : ''}`),
  }
}

describe('names', () => {
  it("reads omp's names and aliases, case aside; anything else is no block", () => {
    expect(directiveName('NOTE')).toBe('note')
    expect(directiveName('timeline')).toBe('steps')
    expect(directiveName('danger')).toBe('caution')
    expect(directiveName('warn')).toBe('warning')
    expect(directiveName('notes')).toBeUndefined()
  })
})

describe('callouts', () => {
  it('draws a callout by kind, with its title or the default label; the body is Markdown', () => {
    const html = markdownHtml(':::warning One thing to know\nIt **was** removed.\n\nSecond paragraph.\n:::\n\nAfter.')
    expect(html).toBe(
      '<div class="callout warning"><div class="callout-title">One thing to know</div><p>It <strong>was</strong> removed.</p>\n' +
        '<p>Second paragraph.</p>\n</div><p>After.</p>\n',
    )
    expect(markdownHtml(':::tip\nx\n:::')).toContain('<div class="callout tip"><div class="callout-title">md.tip</div>')
    // An alias draws as its kind; a bracketed title is the title.
    expect(markdownHtml(':::danger [Do not]\nx\n:::')).toContain('<div class="callout caution"><div class="callout-title">Do not</div>')
  })

  it('reads a GitHub alert as the same callout', () => {
    expect(markdownHtml('> [!WARNING] Heads up\n> body line\n\nafter')).toBe(
      '<div class="callout warning"><div class="callout-title">Heads up</div><p>body line</p>\n</div><p>after</p>\n',
    )
    expect(markdownHtml('> [!NOTE]\n> x')).toContain('<div class="callout-title">md.note</div>')
    // Not a callout kind: a quote.
    expect(markdownHtml('> [!FOO] x')).toMatch(/^<blockquote>/)
  })
})

describe('tabs', () => {
  it('draws a group of tabs, the first one shown', () => {
    const html = markdownHtml('::::tabs\n:::tab Go\nA\n:::\n:::tab Rust\nB\n:::\n::::\nend')
    expect(tabsOf(html)).toEqual({ tabs: ['Go*', 'Rust'], panels: ['<p>A</p>', '<p>B</p> (hidden)'] })
    expect(html.endsWith('<p>end</p>\n')).toBe(true)
  })

  it('groups sibling tabs written without their group, past blank lines; an untitled tab is numbered', () => {
    expect(tabsOf(markdownHtml(':::tab Go\nA\n:::\n\n:::tab\nB\n:::'))).toEqual({ tabs: ['Go*', 'md.tab {"n":2}'], panels: ['<p>A</p>', '<p>B</p> (hidden)'] })
  })

  it("puts text before the first tab in the first panel, and a group with no tab shows its body", () => {
    expect(tabsOf(markdownHtml('::::tabs\nintro\n:::tab A\nx\n:::\n::::')).panels).toEqual(['<p>intro</p>\n<p>x</p>'])
    expect(markdownHtml(':::tabs\njust text\n:::')).toBe('<div class="block tabs"><p>just text</p>\n</div>')
  })
})

describe('columns', () => {
  it('draws columns side by side, titled or not', () => {
    expect(markdownHtml(':::columns\n:::column Before\nx\n:::\n:::column\ny\n:::\n:::')).toBe(
      '<div class="columns"><div class="columns-grid"><div class="column"><div class="column-title">Before</div><p>x</p>\n</div>' +
        '<div class="column"><p>y</p>\n</div></div></div>',
    )
  })
})

describe('steps', () => {
  it('reads each item of a steps list as a step marked by its status, the marker taken out', () => {
    expect(stepOf({ task: false, text: '✓ built' })).toEqual({ status: 'done', text: 'built' })
    expect(stepOf({ task: false, text: '✘ tests' })).toEqual({ status: 'failed', text: 'tests' })
    expect(stepOf({ task: true, checked: true, text: 'ship' })).toEqual({ status: 'done', text: 'ship' })
    expect(stepOf({ task: false, text: 'no marker' })).toEqual({ status: 'pending', text: 'no marker' })
  })

  it('draws a timeline of steps; other blocks of the body as they are', () => {
    const html = markdownHtml(':::timeline Release\nWhat ran:\n\n- ✓ built **all**\n- ✗ tests\n- [ ] ship\n:::')
    expect(html).toContain('<div class="block steps"><div class="block-title">Release</div><p>What ran:</p>')
    expect([...html.matchAll(/<li class="step (\w+)"><span class="step-mark"[^>]*>(.?)<\/span><div class="step-body">(.*?)<\/div>/gs)].map((m) => [m[1], m[2], m[3].trim()])).toEqual([
      ['done', '✓', '<p>built <strong>all</strong></p>'],
      ['failed', '✗', '<p>tests</p>'],
      ['pending', '', '<p>ship</p>'],
    ])
  })
})

describe('what is not a closed block shows as its text', () => {
  it('a block never closed (or still streaming) keeps its fence lines as text and its body as Markdown', () => {
    expect(markdownHtml(':::note\nstill **writing**')).toBe('<p class="directive-text">:::note</p><p>still <strong>writing</strong></p>\n')
    // Nested blocks inside one still open stay text too, closed or not.
    expect(markdownHtml('::::tabs\n:::tab Go\nA\n:::\n:::tab Rust\nB')).toBe(
      '<p class="directive-text">::::tabs</p><p class="directive-text">:::tab Go</p><p>A</p>\n' +
        '<p class="directive-text">:::</p><p class="directive-text">:::tab Rust</p><p>B</p>\n',
    )
  })

  it('a closer with fewer colons than its opener leaves it open; one with more closes it', () => {
    expect(markdownHtml('::::note\nx\n:::')).toContain('directive-text')
    expect(markdownHtml(':::note\nx\n::::')).toContain('<div class="callout note">')
  })

  it('unknown names, colons in code or in a line of text are left alone', () => {
    expect(markdownHtml(':::foo\nx\n:::')).toBe('<p>:::foo\nx\n:::</p>\n')
    expect(markdownHtml('```\n:::note\nx\n:::\n```')).not.toContain('callout')
    expect(markdownHtml('a :::note b')).toBe('<p>a :::note b</p>\n')
  })

  it('a fence in a block hides its colon lines from the block', () => {
    expect(markdownHtml(':::note\n```\n:::\n```\n:::')).toMatch(/^<div class="callout note">.*<pre><code class="hljs">:::<\/code><\/pre>.*<\/div>$/s)
  })

  it('search finds the text of every tab, column and step', () => {
    const text = markdownText('::::tabs\n:::tab Go\nalpha\n:::\n:::tab Rust\nbeta\n:::\n::::\n\n:::steps\n- ✓ gamma\n:::')
    for (const word of ['Go', 'alpha', 'Rust', 'beta', 'gamma']) expect(text).toContain(word)
  })
})
