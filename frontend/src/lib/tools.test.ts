import { describe, expect, it, vi } from 'vitest'
import { editPreview, evalCells, findResult, parsePartialJson, resultImages, toolSummary } from './tools'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key, tn: (key: string) => key, has: () => false }))

describe('parsePartialJson', () => {
  it('reads arguments the model is still writing', () => {
    const full = JSON.stringify({ input: '@@:open a.cs\n@@:find\n\tvar s = "x\\"y";\n', i: 2, tasks: [{ name: 'A', task: 'go' }] })
    // Every prefix parses, to an object that grows towards the whole.
    let last: unknown = {}
    for (let n = 1; n <= full.length; n++) {
      const got = parsePartialJson(full.slice(0, n))
      expect(got, full.slice(0, n)).toBeTypeOf('object')
      last = got
    }
    expect(last).toEqual(JSON.parse(full))
  })

  it('drops a member whose value has not begun, and keeps the string written so far', () => {
    expect(parsePartialJson('{"input":"@@:open a\\n@@:fi')).toEqual({ input: '@@:open a\n@@:fi' })
    expect(parsePartialJson('{"input":"x","pa')).toEqual({ input: 'x' })
    expect(parsePartialJson('{"input":"x","path":')).toEqual({ input: 'x' })
    expect(parsePartialJson('{"input":"a\\')).toEqual({ input: 'a' })
    expect(parsePartialJson('{"input":"a\\u00')).toEqual({ input: 'a' })
    expect(parsePartialJson('{"ok":tr')).toEqual({})
    expect(parsePartialJson('{"tasks":[{"name":"x","ta')).toEqual({ tasks: [{ name: 'x' }] })
  })
})

describe('editPreview', () => {
  it('shows an edit as a diff before omp applies it', () => {
    const input = [
      '@@:open src/a.ts',
      '@@:find',
      'const a = 1',
      '@@:rep',
      'const a = 2',
      '\\@@:open literal',
      '@@:find',
      'anchor()',
      '@@:before',
      'first()',
      '@@:open src/b.ts',
      '@@:find',
      'old()',
      '@@:rep',
      '',
    ].join('\n')
    expect(editPreview(input).map((l) => l.kind + l.text)).toEqual([
      '@src/a.ts',
      '-const a = 1',
      '+const a = 2',
      '+@@:open literal',
      '+first()',
      ' anchor()',
      '@src/b.ts',
      '-old()',
    ])
  })
})

describe('evalCells', () => {
  it('takes the cells omp reported, with output, failure and duration', () => {
    const details = {
      language: 'python',
      cells: [
        { index: 0, code: 'print(1)', language: 'python', title: 'one', output: '1\n', status: 'complete', exitCode: 0, durationMs: 12 },
        { index: 1, code: 'raise X', language: 'python', output: 'Traceback…', status: 'error', exitCode: 1, durationMs: 801 },
      ],
    }
    expect(evalCells({ code: 'ignored' }, details, 'combined')).toEqual([
      { code: 'print(1)', language: 'python', title: 'one', output: '1\n', failed: false, running: false, ms: 12 },
      { code: 'raise X', language: 'python', title: undefined, output: 'Traceback…', failed: true, running: false, ms: 801 },
    ])
  })

  it('falls back to the arguments before omp reported the cells', () => {
    expect(evalCells({ code: 'await tab.goto(url)', language: 'js', title: 'Open the page' }, undefined, '')).toEqual([
      { code: 'await tab.goto(url)', language: 'js', title: 'Open the page', output: '', failed: false, running: false },
    ])
  })

  it('heads the card with the title, else the first line of code', () => {
    expect(toolSummary('eval', { language: 'js', code: 'x', title: 'Take a screenshot' })).toBe('Take a screenshot')
    expect(toolSummary('eval', { language: 'js', code: '\n  const tab = browser.tab("mmd");\nawait 1' })).toBe('const tab = browser.tab("mmd");')
  })
})

describe('resultImages', () => {
  it('takes the images of a tool result, as omp sends a read of an image file', () => {
    const image = { type: 'image', mimeType: 'image/webp', data: 'UklGRg==' }
    const result = { content: [{ type: 'text', text: 'Read image file [image/png] (displayed as image/webp)' }, image] }
    expect(resultImages(result)).toEqual([image])
  })

  it('skips blocks that cannot be shown and results without content', () => {
    const result = { content: [{ type: 'image', mimeType: 'image/png', data: '' }, { type: 'image', data: 'x' }, null, 'text'] }
    expect(resultImages(result)).toEqual([])
    expect(resultImages(undefined)).toEqual([])
    expect(resultImages({ content: 'plain text' })).toEqual([])
  })
})

describe('findResult', () => {
  const stats = { listed: 59, judged: 59, filesRead: 20, filesVerified: 2, requests: 2, inputTokens: 19000, outputTokens: 1000, cost: 0.0004, apiMs: 638 }
  const hit = (rel: string, ranges: { start: number; end: number; p: number; snippet: string }[], truncated = false) => ({ rel, contentScore: 0.96, nameScore: 0.2, ranges, linesSeen: 914, truncated })

  it('lists the files, inside the folder searched, with their passages', () => {
    const r = findResult({
      cwd: 'D:\\work\\app',
      scopePath: 'src/',
      coverage: 'complete',
      stats,
      hits: [hit('src/pack/tela.pkb', [{ start: 1, end: 747, p: 0.96, snippet: 'PACKAGE BODY PACK_TELA IS' }, { start: 800, end: 800, p: 0.5, snippet: 'END;' }], true), hit('docs/a.md', [])],
      lexicalFallback: [{ rel: 'src/b.ts', line: 12, snippet: 'const x' }],
    })!
    expect(r.hits.map((h) => [h.path, h.dir, h.file, h.seen, h.partial])).toEqual([
      ['src/pack/tela.pkb', 'pack/', 'tela.pkb', 914, true],
      ['docs/a.md', 'docs/', 'a.md', 914, false],
    ])
    expect(r.hits[0].ranges).toEqual([
      { lines: '1-747', snippet: 'PACKAGE BODY PACK_TELA IS' },
      { lines: '800', snippet: 'END;' },
    ])
    expect(r.literal).toEqual([{ path: 'src/b.ts', dir: '', file: 'b.ts', line: 12, snippet: 'const x' }])
    expect(r.incomplete).toBeUndefined()
    expect([r.cwd, r.scope, r.listed, r.read, r.requests, r.tokens]).toEqual(['D:\\work\\app', 'src/', 59, 20, 2, 20000])
  })

  it('says how far a search went when it may have missed files', () => {
    expect(findResult({ coverage: 'complete', stats: { ...stats, filesVerified: 0 }, hits: [] })!.incomplete).toEqual({ kind: 'unverified', verified: 0, listed: 59 })
    expect(findResult({ coverage: 'complete', stats: { ...stats, filesVerified: 59 }, hits: [] })!.incomplete).toBeUndefined()
    expect(findResult({ coverage: 'partial', stats, hits: [hit('a', [])] })!.incomplete).toEqual({ kind: 'requests' })
    expect(findResult({ coverage: 'partial', timeout: { verified: 3, passages: 8 }, stats, hits: [hit('a', [])] })!.incomplete).toEqual({ kind: 'timeout', verified: 3, passages: 8 })
  })

  it('leaves to the text the searches that judged nothing', () => {
    expect(findResult({ coverage: 'unavailable', stats, hits: [] })).toBeUndefined()
    expect(findResult({ timeout: { verified: 0, passages: 4 }, stats, hits: [] })).toBeUndefined()
    expect(findResult({ stats: { ...stats, listed: 0 }, hits: [] })).toBeUndefined()
    expect(findResult(undefined)).toBeUndefined()
  })
})
