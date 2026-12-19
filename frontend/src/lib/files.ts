// Files attached to prompts. A text file whose path pipa knows (picked,
// dropped on Linux, pasted from a file manager) goes as an @ mention with
// that absolute path: omp reads it, outside the conversation's folder too
// (utils/file-mentions.ts resolves an absolute path as it is). A binary file
// or a text file larger than omp reads goes by its path only, as plain text:
// a mention would have omp try to read it; the agent opens it with its tools
// if it needs to. A file the page has without its path (dropped or pasted
// where the webview hands over the file itself) goes inside the message, as
// a block under its name, and only if it is text.

/** A file in the composer. */
export interface FileAttachment {
  name: string
  /** bytes */
  size: number
  /** absolute path: sent as an @ mention, or as plain text when pathOnly */
  path?: string
  /** the agent gets only the path: the file is binary, or larger than omp reads */
  pathOnly?: boolean
  /** the file's text, when its path is unknown */
  text?: string
}

/** The largest file put inside the message: it has to fit omp's command frame with the rest. */
export const MAX_INLINE_BYTES = 256 << 10
/** How much of a file tells text from binary. */
const SNIFF_BYTES = 8 << 10

/** An @ mention omp reads as the file: quoted, so spaces stay in the path. */
export function mention(path: string): string {
  return path.includes('"') ? `@'${path}'` : `@"${path}"`
}

/** A file's text as a block in the message, under its name; the fence is longer than any run of backticks in it. */
export function block(name: string, text: string): string {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${name}:\n${fence}\n${text.replace(/\n$/, '')}\n${fence}`
}

/** The message with its files after the text: the mentions on one line, the path-only files one per line, each block apart. */
export function withFiles(message: string, files: FileAttachment[]): string {
  if (!files.length) return message
  const mentions = files.flatMap((f) => (f.path && !f.pathOnly ? [mention(f.path)] : [])).join(' ')
  const paths = files.flatMap((f) => (f.path && f.pathOnly ? [`Attached file (path only): ${f.path}`] : [])).join('\n')
  const blocks = files.flatMap((f) => (!f.path && f.text !== undefined ? [block(f.name, f.text)] : []))
  return [message, mentions, paths, ...blocks].filter(Boolean).join('\n\n')
}

export type ReadText = { ok: true; file: FileAttachment } | { ok: false; reason: 'binary' | 'tooLarge' | 'unreadable'; name: string; size: number }

/** Reads a file the page has without its path: text only, up to MAX_INLINE_BYTES. */
export async function readTextFile(file: File): Promise<ReadText> {
  const name = file.name || '—'
  if (file.size > MAX_INLINE_BYTES) return { ok: false, reason: 'tooLarge', name, size: file.size }
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    return { ok: false, reason: 'unreadable', name, size: file.size }
  }
  if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return { ok: false, reason: 'binary', name, size: file.size }
  try {
    return { ok: true, file: { name, size: file.size, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) } }
  } catch {
    return { ok: false, reason: 'binary', name, size: file.size }
  }
}

/**
 * The files among dropped or pasted items. A pasted screenshot is an item of
 * kind "file" that some engines leave out of `files`.
 */
export function transferFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const fromItems = Array.from(data.items ?? [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f)
  return fromItems.length ? fromItems : Array.from(data.files ?? [])
}

/** The local files a file manager put on the clipboard, as file:// URIs; none for anything else. */
export function copiedFileUris(data: DataTransfer | null): string[] {
  const list = data?.getData('text/uri-list') ?? ''
  return list
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && /^file:/i.test(l))
}
