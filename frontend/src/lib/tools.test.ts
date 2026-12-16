import { describe, expect, it, vi } from 'vitest'
import { evalCells, resultImages, toolSummary } from './tools'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key, tn: (key: string) => key, has: () => false }))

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
