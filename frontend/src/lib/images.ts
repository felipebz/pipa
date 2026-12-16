// Images attached to prompts: shrinking them to fit one RPC frame, and the
// prompt payload that carries them.

/** An image in the composer, as omp's ImageContent minus `type`. */
export interface Attachment {
  mimeType: string
  /** base64, without the data: prefix */
  data: string
  name?: string
}

/** omp's ImageContent. */
export interface ImageContent {
  type: 'image'
  mimeType: string
  data: string
}

/**
 * omp reads each command as one line and asks clients to keep it within the
 * ready frame's maxFrameBytes (1 MiB), protocol v2 included: input frames are
 * never chunked.
 */
export const FRAME_LIMIT = 1 << 20
/** The longest side an image keeps; larger ones are scaled down. */
export const MAX_SIDE = 2000
/** Base64 size an image is shrunk to, so two fit in one prompt with room for text. */
export const TARGET_BYTES = 480 << 10

/** Types sent as they are when they need no shrinking. */
const SENDABLE: Record<string, true> = { 'image/png': true, 'image/jpeg': true, 'image/webp': true, 'image/gif': true }
/** Sources that are already lossy: re-encoding them as PNG only grows them. */
const LOSSY: Record<string, true> = { 'image/jpeg': true, 'image/webp': true }
const QUALITIES = [0.9, 0.8, 0.65]
const SCALES = [0.75, 0.5]

export function base64Length(bytes: number): number {
  return 4 * Math.ceil(bytes / 3)
}

/** width × height scaled down so the longest side is at most max. */
export function fitSize(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= max) return { width, height }
  const scale = max / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export interface Encoded {
  type: string
  size: number
  blob: Blob
}

/** Draws the decoded image at a size and encodes it; the result's type is what the engine produced. */
export interface Codec {
  encode(width: number, height: number, type: string, quality?: number): Promise<Encoded>
}

export interface Source {
  type: string
  size: number
  width: number
  height: number
}

export type Reduced =
  | { kind: 'original'; width: number; height: number }
  | { kind: 'encoded'; encoded: Encoded; width: number; height: number }
  | { kind: 'tooLarge'; size: number }

/**
 * Picks how to send an image: as it is when small enough, else re-encoded at
 * most MAX_SIDE wide, as PNG for lossless sources that stay under
 * TARGET_BYTES, else lossy (WebP, or JPEG where the engine cannot write WebP)
 * at falling quality and then smaller sizes. The first candidate under
 * TARGET_BYTES wins; otherwise the smallest one if it fits a frame alone.
 */
export async function reduceImage(src: Source, codec: Codec, frameBudget = FRAME_LIMIT): Promise<Reduced> {
  const fit = fitSize(src.width, src.height)
  const resized = fit.width !== src.width || fit.height !== src.height
  if (!resized && SENDABLE[src.type] && base64Length(src.size) <= TARGET_BYTES) {
    return { kind: 'original', ...fit }
  }

  let best: { encoded: Encoded; width: number; height: number } | undefined
  const consider = (encoded: Encoded, width: number, height: number) => {
    if (!best || encoded.size < best.encoded.size) best = { encoded, width, height }
    return base64Length(encoded.size) <= TARGET_BYTES
  }

  if (!LOSSY[src.type]) {
    const png = await codec.encode(fit.width, fit.height, 'image/png')
    if (consider(png, fit.width, fit.height)) return { kind: 'encoded', encoded: png, ...fit }
  }

  let webp = true
  const lossy = async (width: number, height: number, quality: number) => {
    if (webp) {
      const r = await codec.encode(width, height, 'image/webp', quality)
      if (r.type === 'image/webp') return r
      webp = false
    }
    return codec.encode(width, height, 'image/jpeg', quality)
  }
  for (const q of QUALITIES) {
    const r = await lossy(fit.width, fit.height, q)
    if (consider(r, fit.width, fit.height)) return { kind: 'encoded', encoded: r, ...fit }
  }
  for (const s of SCALES) {
    const width = Math.max(1, Math.round(fit.width * s))
    const height = Math.max(1, Math.round(fit.height * s))
    const r = await lossy(width, height, QUALITIES[1])
    if (consider(r, width, height)) return { kind: 'encoded', encoded: r, width, height }
  }
  if (best && base64Length(best.encoded.size) <= frameBudget - 1024) return { kind: 'encoded', ...best }
  return { kind: 'tooLarge', size: best?.encoded.size ?? src.size }
}

/** The parameters of the `prompt` command that sends text and images. */
export function promptParams(message: string, images: Attachment[], mode: 'prompt' | 'steer' | 'followUp' = 'prompt') {
  const params: { message: string; images?: ImageContent[]; streamingBehavior?: 'steer' | 'followUp' } = { message }
  if (images.length) params.images = images.map((i) => ({ type: 'image', mimeType: i.mimeType, data: i.data }))
  if (mode !== 'prompt') params.streamingBehavior = mode
  return params
}

const utf8 = new TextEncoder()

/**
 * Bytes the command takes on omp's stdin. The Go client re-encodes it and
 * escapes <, > and & as \u00XX (6 bytes each); 64 bytes cover the request id.
 */
export function commandBytes(command: string, params: object): number {
  const json = JSON.stringify({ id: '', type: command, ...params })
  const escaped = json.match(/[<>&\u2028\u2029]/g)?.length ?? 0
  return utf8.encode(json).length + escaped * 5 + 64
}

/** Turns ImageContent from omp (restored queue entries) back into attachments. */
export function fromContent(images: { mimeType: string; data: string }[] | undefined): Attachment[] {
  return (images ?? []).map((i) => ({ mimeType: i.mimeType, data: i.data }))
}

export function dataUrl(i: { mimeType: string; data: string }): string {
  return `data:${i.mimeType};base64,${i.data}`
}

// Browser side ---------------------------------------------------------------

interface Decoded {
  source: CanvasImageSource
  width: number
  height: number
  close(): void
}

async function decode(blob: Blob): Promise<Decoded> {
  try {
    const bmp = await createImageBitmap(blob)
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }
  } catch {
    // SVG and engines without createImageBitmap for this type.
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} }
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

function canvasCodec(img: Decoded): Codec {
  return {
    encode(width, height, type, quality) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return Promise.reject(new Error('no 2D canvas'))
      if (type === 'image/jpeg') {
        // JPEG has no alpha: transparent areas would turn black.
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, width, height)
      }
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img.source, 0, 0, width, height)
      const { promise, resolve, reject } = Promise.withResolvers<Encoded>()
      canvas.toBlob((b) => (b ? resolve({ type: b.type, size: b.size, blob: b }) : reject(new Error('encoding failed'))), type, quality)
      return promise
    },
  }
}

async function base64(blob: Blob): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  const r = new FileReader()
  r.onload = () => resolve(String(r.result))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(blob)
  const url = await promise
  return url.slice(url.indexOf(',') + 1)
}

export type Prepared = { ok: true; attachment: Attachment } | { ok: false; reason: 'unreadable' | 'tooLarge'; name: string }

/** Decodes a pasted or dropped image and shrinks it to fit a prompt. */
export async function prepareImage(file: Blob, name = (file as File).name ?? ''): Promise<Prepared> {
  let img: Decoded
  try {
    img = await decode(file)
  } catch {
    return { ok: false, reason: 'unreadable', name }
  }
  try {
    const r = await reduceImage({ type: file.type, size: file.size, width: img.width, height: img.height }, canvasCodec(img))
    if (r.kind === 'tooLarge') return { ok: false, reason: 'tooLarge', name }
    const blob = r.kind === 'original' ? file : r.encoded.blob
    return { ok: true, attachment: { mimeType: blob.type, data: await base64(blob), name } }
  } catch {
    return { ok: false, reason: 'unreadable', name }
  } finally {
    img.close()
  }
}

/**
 * The image files among dropped or pasted items. A pasted screenshot is an
 * item of kind "file" that some engines leave out of `files`.
 */
export function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const fromItems = Array.from(data.items ?? [])
    .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f)
  if (fromItems.length) return fromItems
  return Array.from(data.files).filter((f) => f.type.startsWith('image/'))
}
