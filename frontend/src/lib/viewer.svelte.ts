// The read-only viewer of images, Markdown and text files (FileViewer.svelte):
// what it takes, and the file it shows. One for the window: another file takes
// the place of the one shown.
import { svc } from './bridge'
import { asAddress, decoded } from './filerefs'
import type { TabOrigin } from './markdown'
import { basename } from './paths'
import { splitText, type SplitText } from './textChunks'

export type ViewKind = 'image' | 'markdown' | 'text'

const KINDS = new Map<string, ViewKind>([
  ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].map((ext) => [ext, 'image'] as const),
  ['md', 'markdown'],
  ['txt', 'text'],
])

/** What the viewer shows the file at an address as; undefined for one it does not take. */
export function viewKind(address: string): ViewKind | undefined {
  const ext = /\.([a-z]+)$/i.exec(address.replace(/[?#].*$/s, ''))
  return ext ? KINDS.get(ext[1].toLowerCase()) : undefined
}

/** More lines than this are past the height an engine gives a page. */
const MAX_LINES = 1_000_000
/** A Markdown text longer than this takes seconds to render: it shows as source only. */
export const MAX_RENDERED = 512 * 1024

export interface ViewedFile {
  /** the tab that names it */
  tab: TabOrigin
  kind: ViewKind
  name: string
  /** the whole path */
  path: string
  /** the folder it was opened from */
  base: string
  line?: number
  col?: number
  /** an image, as a data: URL */
  src?: string
  svg: boolean
  /** no longer on the disk: the image is the one its read returned */
  gone: boolean
  text: string
  source?: SplitText
}

export interface ViewRequest {
  tab: TabOrigin
  base: string
  address: string
  line?: number
  col?: number
  /** the image a read returned, for when its file is gone */
  image?: string
  /** opens the file the usual way: the viewer cannot show it */
  otherwise: () => void
}

async function read({ tab, base, address, line, col, image }: ViewRequest): Promise<ViewedFile | null> {
  const kind = viewKind(address)
  // Paths on the network are left out of this without being looked up.
  const at = (await svc.ExistingFiles(tab.id, [base], [address]))?.[address]
  if (!kind || at?.dir) return null
  const path = at?.path ?? decoded(address)
  const file: ViewedFile = { tab, kind, name: basename(path), path, base, line, col, svg: /\.svg$/i.test(path), gone: false, text: '' }
  if (kind === 'image') {
    const r = await svc.ReadImage(tab.id, base, address)
    if (!r.error) file.src = `data:${r.mimeType};base64,${r.data}`
    else if (!at && r.error === 'unreadable' && image) Object.assign(file, { src: image, gone: true })
    else return null
    // Fails for one the page cannot draw.
    const img = new Image()
    img.src = file.src!
    await img.decode()
    return file
  }
  if (!at) return null
  file.text = await svc.ReadText(tab.id, asAddress(at.path))
  file.source = splitText(file.text)
  return file.source.lines > MAX_LINES ? null : file
}

class Viewer {
  file = $state.raw<ViewedFile | null>(null)
  /** Markdown shown as written */
  source = $state(false)
  /** what failed in the viewer, shown in it until the next click: a toast would be under it */
  failure = $state('')
  private asked = 0

  /** Shows a file once it is read, unless another was asked for by then. */
  async open(req: ViewRequest) {
    this.forget()
    const mine = this.asked
    const file = await read(req).catch(() => null)
    if (mine !== this.asked) return
    if (!file) return req.otherwise()
    this.source = file.kind === 'text' || !!file.line || file.text.length > MAX_RENDERED
    this.file = file
  }

  /** Something else opens: a file still being read is not to come up over it. */
  forget() {
    this.asked++
    this.failure = ''
  }

  /** What opens will be known later: whether nothing else was asked for by then. */
  turn(): () => boolean {
    this.forget()
    const mine = this.asked
    return () => mine === this.asked
  }

  close() {
    this.forget()
    this.file = null
  }
}

export const viewer = new Viewer()
