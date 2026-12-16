import { describe, expect, it, vi } from 'vitest'
import { resultImages } from './tools'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key, tn: (key: string) => key, has: () => false }))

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
