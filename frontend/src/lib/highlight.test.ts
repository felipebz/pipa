import { describe, expect, it, vi } from 'vitest'
import { highlight, highlightLines, langForPath } from './markdown'
import { highlightDiff, parseDiff, parseNumbered } from './tools'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key, tn: (key: string) => key, has: () => false }))

/** Text of a line's HTML, and whether its spans are balanced. */
function text(html: string): string {
  return html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}
function balanced(html: string): boolean {
  return (html.match(/<span[^>]*>/g) ?? []).length === (html.match(/<\/span>/g) ?? []).length
}

describe('highlightLines', () => {
  it('keeps a comment that spans lines colored on each line, with balanced spans', () => {
    const lines = highlightLines('int a = 1; /* start\nmiddle\nend */ int b;', 'c')
    expect(lines.map(text)).toEqual(['int a = 1; /* start', 'middle', 'end */ int b;'])
    expect(lines.every(balanced)).toBe(true)
    expect(lines[1]).toMatch(/^<span class="hljs-comment">middle<\/span>$/)
  })

  it('gives one line per source line, empty ones included, and escapes unknown languages', () => {
    expect(highlightLines('a\n\n<b>', 'nope')).toEqual(['a', '', '&lt;b&gt;'])
  })
})

describe('langForPath', () => {
  it('maps extensions, aliases and file names', () => {
    expect(langForPath('Tests/Telas/AcaoTemporaria.cs')).toBe('cs')
    expect(langForPath('C:\\src\\pkg\\vendas.pkb')).toBe('pkb')
    expect(langForPath('/work/proj/Dockerfile')).toBe('dockerfile')
    expect(langForPath('build/install.PS1')).toBe('ps1')
    expect(highlight('select 1 from dual', langForPath('x.pks'))).toContain('hljs-keyword')
  })

  it('is undefined for unknown or missing extensions', () => {
    expect(langForPath('notes.unknownext')).toBeUndefined()
    expect(langForPath('LICENSE')).toBeUndefined()
    expect(langForPath(undefined)).toBeUndefined()
  })
})

describe('highlightDiff', () => {
  it('highlights removed lines with the old text and the rest with the new one', () => {
    // The edit closes a string the old text left open on the next line.
    const diff = parseDiff([' 1|const a = 1', '-2|const s = "open', '+2|const s = "closed"', ' 3|done"'].join('\n'))
    const html = highlightDiff(diff, 'js')
    expect(html.map(text)).toEqual(['const a = 1', 'const s = "open', 'const s = "closed"', 'done"'])
    expect(html.every(balanced)).toBe(true)
    // In the new text line 3 starts outside a string, so "done" is no string there.
    expect(html[3]).not.toMatch(/^<span class="hljs-string">done/)
    expect(html[2]).toContain('<span class="hljs-string">&quot;closed&quot;</span>')
  })
})

describe('parseNumbered', () => {
  it('reads the header and the numbered lines of a read result', () => {
    expect(parseNumbered('[config.cmd#BB32]\n1:@ECHO OFF\n2:REM a: b\n')).toEqual({
      header: '[config.cmd#BB32]',
      lines: [
        { num: '1', text: '@ECHO OFF' },
        { num: '2', text: 'REM a: b' },
      ],
    })
  })

  it('is null for output that is mostly not numbered', () => {
    expect(parseNumbered('Directory listing\nsrc/\nREADME.md\n1:x')).toBeNull()
    expect(parseNumbered('')).toBeNull()
  })
})
