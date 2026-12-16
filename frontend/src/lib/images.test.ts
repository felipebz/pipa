import { describe, expect, test } from 'vitest'
import { FRAME_LIMIT, TARGET_BYTES, base64Length, commandBytes, fitSize, promptParams, reduceImage, type Codec } from './images'

/**
 * A codec whose output size is width × height × a factor per format (and
 * quality); `webp: false` behaves like an engine that writes PNG when asked
 * for WebP, as WebKit does.
 */
function fakeCodec(factors: { png: number; webp: number; jpeg: number }, webp = true) {
  const calls: string[] = []
  const codec: Codec = {
    async encode(width, height, type, quality = 1) {
      const out = type === 'image/webp' && !webp ? 'image/png' : type
      calls.push(`${type.slice(6)}${quality === 1 ? '' : ' ' + quality} ${width}x${height}`)
      const factor = out === 'image/png' ? factors.png : out === 'image/webp' ? factors.webp * quality : factors.jpeg * quality
      const size = Math.round(width * height * factor)
      return { type: out, size, blob: new Blob([]) }
    },
  }
  return { codec, calls }
}

const typical = { png: 0.4, webp: 0.12, jpeg: 0.2 }

describe('fitSize', () => {
  test('scales the longest side down to 2000 px, keeping the ratio', () => {
    expect(fitSize(4000, 3000)).toEqual({ width: 2000, height: 1500 })
    expect(fitSize(1000, 3000)).toEqual({ width: 667, height: 2000 })
    expect(fitSize(1920, 1080)).toEqual({ width: 1920, height: 1080 })
  })
})

describe('reduceImage', () => {
  test('a small image goes as it is', async () => {
    const { codec, calls } = fakeCodec(typical)
    const r = await reduceImage({ type: 'image/png', size: 100_000, width: 800, height: 600 }, codec)
    expect(r).toEqual({ kind: 'original', width: 800, height: 600 })
    expect(calls).toEqual([])
  })

  test('a large photo is scaled down and stays lossy, without a PNG attempt', async () => {
    const { codec, calls } = fakeCodec(typical)
    const r = await reduceImage({ type: 'image/jpeg', size: 3_000_000, width: 4000, height: 3000 }, codec)
    expect(r).toMatchObject({ kind: 'encoded', width: 2000, height: 1500, encoded: { type: 'image/webp' } })
    expect(calls).toEqual(['webp 0.9 2000x1500'])
  })

  test('a screenshot whose PNG is too big becomes WebP at the same size', async () => {
    const { codec, calls } = fakeCodec(typical)
    const r = await reduceImage({ type: 'image/png', size: 900_000, width: 1920, height: 1080 }, codec)
    expect(r).toMatchObject({ kind: 'encoded', width: 1920, height: 1080, encoded: { type: 'image/webp' } })
    expect(calls).toEqual(['png 1920x1080', 'webp 0.9 1920x1080'])
  })

  test('a screenshot whose PNG fits stays PNG', async () => {
    const { codec } = fakeCodec({ ...typical, png: 0.15 })
    const r = await reduceImage({ type: 'image/png', size: 900_000, width: 1920, height: 1080 }, codec)
    expect(r).toMatchObject({ kind: 'encoded', encoded: { type: 'image/png' } })
  })

  test('without WebP it falls back to JPEG once, then lowers the quality', async () => {
    const { codec, calls } = fakeCodec({ png: 1, webp: 0, jpeg: 0.25 }, false)
    const r = await reduceImage({ type: 'image/png', size: 2_000_000, width: 1920, height: 1080 }, codec)
    expect(r).toMatchObject({ kind: 'encoded', encoded: { type: 'image/jpeg' } })
    expect(calls).toEqual(['png 1920x1080', 'webp 0.9 1920x1080', 'jpeg 0.9 1920x1080', 'jpeg 0.8 1920x1080', 'jpeg 0.65 1920x1080'])
    if (r.kind === 'encoded') expect(base64Length(r.encoded.size)).toBeLessThanOrEqual(TARGET_BYTES)
  })

  test('when nothing reaches the target, the smallest result that fits a frame alone is used', async () => {
    // Every candidate is about 700 KB in base64: over the target, under the frame.
    const codec: Codec = { encode: async (_w, _h, type, q = 1) => ({ type, size: Math.round(530_000 - q * 10_000), blob: new Blob([]) }) }
    const r = await reduceImage({ type: 'image/png', size: 2_000_000, width: 1920, height: 1080 }, codec)
    expect(r.kind).toBe('encoded')
    if (r.kind === 'encoded') expect(base64Length(r.encoded.size)).toBeLessThan(FRAME_LIMIT)
  })

  test('an image that cannot fit a frame is refused', async () => {
    const codec: Codec = { encode: async (_w, _h, type) => ({ type, size: 5_000_000, blob: new Blob([]) }) }
    const r = await reduceImage({ type: 'image/png', size: 9_000_000, width: 1920, height: 1080 }, codec)
    expect(r).toEqual({ kind: 'tooLarge', size: 5_000_000 })
  })
})

describe('prompt payload', () => {
  const img = { mimeType: 'image/png', data: 'iVBORw0KGgo=', name: 'shot.png' }

  test('images go as ImageContent, without the local name, in all three modes', () => {
    const images = [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }]
    expect(promptParams('look', [img])).toEqual({ message: 'look', images })
    expect(promptParams('look', [img], 'steer')).toEqual({ message: 'look', images, streamingBehavior: 'steer' })
    expect(promptParams('look', [img], 'followUp')).toEqual({ message: 'look', images, streamingBehavior: 'followUp' })
  })

  test('text alone has no images field; an image alone has an empty message', () => {
    expect(promptParams('hi', [])).toEqual({ message: 'hi' })
    expect(promptParams('', [img])).toEqual({ message: '', images: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }] })
  })

  test('size counts UTF-8 and the escapes the Go client adds', () => {
    const base = commandBytes('prompt', { message: 'ab' })
    expect(commandBytes('prompt', { message: 'aé' })).toBe(base + 1)
    expect(commandBytes('prompt', { message: 'a<' })).toBe(base + 5)
  })

  test('two images at the target size fit one frame with text; three do not', () => {
    const big = { mimeType: 'image/webp', data: 'A'.repeat(TARGET_BYTES) }
    const text = 'x'.repeat(4000)
    expect(commandBytes('prompt', promptParams(text, [big, big]))).toBeLessThanOrEqual(FRAME_LIMIT)
    expect(commandBytes('prompt', promptParams(text, [big, big, big]))).toBeGreaterThan(FRAME_LIMIT)
  })
})
