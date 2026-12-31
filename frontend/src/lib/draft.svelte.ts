import type { DroppedFile } from './bridge'
import { t } from './i18n.svelte'
import { bytes } from './format'
import { fromBase64, prepareImage, type Attachment } from './images'
import { MAX_INLINE_BYTES, readTextFile, type FileAttachment } from './files'
import type { Chip } from './chips'
import type { Transcript } from './transcript'

/** What a refused file's reason says. Binary and too large come only from a file without its path, which goes inside the message. */
const REFUSALS: Record<string, 'composer.file.binary' | 'composer.file.network' | 'composer.file.tooLargeInline'> = {
  binary: 'composer.file.binary',
  network: 'composer.file.network',
  tooLarge: 'composer.file.tooLargeInline',
}

/** The composer's text and its chips; pasted: it starts with something pasted, where a ! is no shell command. */
export type DraftText = { text: string; chips: Chip[]; pasted?: boolean }

export type Selection = { start: number; end: number; dir: 'forward' | 'backward' | 'none' }

/** What only the composer on show knows of the draft. */
export type ComposerState = DraftText & {
  selection: Selection | null
  /** the sent message ↑ shows in the draft's place, and the draft it parked */
  walk: { at: DraftText; parked: ComposerState } | null
  /** the text is as omp has it: its mentions are still to be found */
  fromOmp?: boolean
}

/** All that the composer holds, as one piece. */
export type Content = ComposerState & { images: Attachment[]; files: FileAttachment[]; slot: symbol }

/** An earlier message being edited: the conversation is at the point before it. */
export type Edit = {
  /** the draft that was in the composer, back once the edit ends */
  held: Content
  /** the message's entry, and the session's leaf before the edit */
  target: string
  back: string
  /** the last message before the edited one, by its entry */
  at: string
  session: string
  /** the conversation as it showed: omp gives a reply cut short back no more */
  before: Transcript
}

const blank = (c: DraftText & { images: Attachment[]; files: FileAttachment[] }) => !c.text.trim() && !c.chips.length && !c.images.length && !c.files.length

/** What the draft reads from its tab. */
export type DraftDeps = {
  toast: (level: string, text: string) => void
  /** the model's input kinds, as get_state last gave them; undefined when omp did not say */
  modelInput: () => unknown
  /** the machine the tab runs on, '' for this one */
  host: string
}

/** What the next message holds before it is sent: its text, images and files. */
export class Draft {
  /** the composer's unsent text and its chips, kept while another tab shows */
  saved: DraftText = { text: '', chips: [] }
  /** messages sent from this tab's composer, newest first, for ↑ to bring back */
  sent: DraftText[] = []
  /** images attached to the next message */
  images = $state<Attachment[]>([])
  /** text files attached to the next message */
  files = $state<FileAttachment[]>([])
  /** queued input taken back (abort, removed chip); the composer appends it to the draft */
  restored = $state<string | null>(null)

  /** the earlier message the composer holds in place of the draft, while it is edited */
  edit = $state.raw<Edit | null>(null)
  /** content put in the composer whole, which it takes when it shows */
  placed = $state.raw<ComposerState | null>(null)
  /** the composer on show, asked for what it holds */
  composer: (() => ComposerState) | null = null
  /** the content the attachments being read are for: they take a while, and it may be put aside meanwhile */
  private slot = Symbol()

  constructor(private readonly d: DraftDeps) {}

  /** Nothing typed, chosen or attached, nor kept from before an edit. */
  get empty(): boolean {
    return blank({ ...this.saved, images: this.images, files: this.files }) && !this.keeps
  }

  /** An edit goes on, and the draft from before it has something. */
  get keeps(): boolean {
    return !!this.edit && !blank(this.edit.held)
  }

  /** The composer's content, and the draft kept from before an edit. */
  get all(): (DraftText & { images: Attachment[]; files: FileAttachment[] })[] {
    return [{ ...this.saved, images: this.images, files: this.files }, ...(this.edit ? [this.edit.held] : [])]
  }

  /** What the composer holds now. */
  private content(): Content {
    const now = this.composer?.() ?? { ...this.saved, selection: null, walk: null }
    return { ...now, images: this.images, files: this.files, slot: this.slot }
  }

  private place(c: Content) {
    this.slot = c.slot
    this.setAttachments(c.images, c.files)
    this.saved = { text: c.text, chips: c.chips, pasted: c.pasted }
    this.placed = c
  }

  /**
   * Starts the edit of an earlier message: only it is in the composer from now
   * on, and the draft is kept aside. In the middle of another edit, the draft
   * and the point to go back to are still those of the first.
   */
  startEdit(point: Omit<Edit, 'held'>, text: string, images: Attachment[]) {
    const now = this.edit
    this.edit = now ? { ...now, target: point.target, at: point.at } : { ...point, held: this.content() }
    // Sent as a message once, its ! does not start a shell command.
    this.place({ text, chips: [], pasted: text.trimStart().startsWith('!') || undefined, fromOmp: true, selection: null, walk: null, images, files: [], slot: Symbol() })
  }

  /** Puts a text pipa has in the composer, as it is, for the user to look over; after what is typed there already. */
  write(text: string) {
    if (!blank(this.content())) this.restored = text
    else this.place({ text, chips: [], pasted: text.startsWith('!') || undefined, selection: null, walk: null, images: [], files: [], slot: Symbol() })
  }

  /** Ends the edit, sent or given up: the draft is back in the composer. Gives what it takes to go on with it, null when there was none. */
  endEdit(): { edit: Edit; message: Content } | null {
    const edit = this.edit
    if (!edit) return null
    const message = this.content()
    this.edit = null
    this.place(edit.held)
    return { edit, message }
  }

  /** omp refused the edited message: the edit goes on, and what the composer holds now is kept. */
  resumeEdit({ edit, message }: { edit: Edit; message: Content }) {
    this.edit = { ...edit, held: this.content() }
    this.place(message)
  }

  /** Attachments just read go with the content they were for: the composer's, or the draft kept aside. */
  private add(slot: symbol, images: Attachment[], files: FileAttachment[]) {
    if (slot === this.slot) return this.addAttachments(images, files)
    const e = this.edit
    if (e?.held.slot === slot) this.edit = { ...e, held: { ...e.held, images: [...e.held.images, ...images], files: [...e.held.files, ...files] } }
  }

  /** Whether the model takes images. Without the model's input list, omp decides. */
  get imagesAllowed(): boolean {
    const input = this.d.modelInput()
    return !Array.isArray(input) || input.includes('image')
  }

  /**
   * Adds files the page holds (pasted, or dropped where the webview hands
   * the files over): images shrunk, other files read as text, inside the
   * message, as their paths are unknown.
   */
  async attach(files: Blob[]) {
    const slot = this.slot
    const images = files.filter((f) => f.type.startsWith('image/'))
    const others = files.filter((f) => !f.type.startsWith('image/'))
    await this.attachImages(images, slot)
    for (const r of await Promise.all(others.map((f) => readTextFile(f as File)))) {
      if (r.ok) this.add(slot, [], [r.file])
      else this.refuse(r.name, r.reason, r.size)
    }
  }

  /**
   * Adds files the Go side read (dropped, picked, pasted from a file manager): images; text
   * files, and binary or too large ones by path only, which an omp on another machine would
   * look for there. One that fails is told, and the rest goes on.
   */
  async attachDropped(files: DroppedFile[]) {
    const slot = this.slot
    const images: File[] = []
    for (const f of files) {
      if (f.error && f.kind === 'image') this.refuseImage(f.name, f.error)
      else if (f.error) this.refuse(f.name, f.error, f.size)
      else if (f.kind === 'image') {
        try {
          images.push(new File([fromBase64(f.data)], f.name, { type: f.mimeType }))
        } catch {
          this.refuseImage(f.name, 'unreadable')
        }
      } else if (this.d.host) this.d.toast('error', t('composer.file.host', { name: f.name, host: this.d.host }))
      else this.files.push({ name: f.name, size: f.size, path: f.path, ...(f.kind === 'path' ? { pathOnly: true } : {}) })
    }
    await this.attachImages(images, slot)
  }

  /** Puts these attachments in place of the ones there. */
  setAttachments(images: Attachment[], files: FileAttachment[]) {
    this.images = images
    this.files = files
  }

  /** Adds attachments after the ones there. */
  addAttachments(images: Attachment[], files: FileAttachment[] = []) {
    this.images.push(...images)
    this.files.push(...files)
  }

  /** Drops the attachments: the message took them. */
  clearAttachments() {
    this.setAttachments([], [])
  }

  /** Takes what another draft holds: a tab that starts or comes back keeps it, and the edit under way. */
  copyFrom(other: Pick<Draft, 'saved' | 'images' | 'files' | 'edit'>) {
    this.saved = other.saved
    this.edit = other.edit
    this.setAttachments(other.images, other.files)
  }

  /** Queued input taken back into the draft: its texts after what is typed, its images attached. */
  restore(texts: string[], images: Attachment[], imagesDropped: boolean) {
    if (texts.length) this.restored = texts.join('\n\n')
    this.images.push(...images)
    if (imagesDropped) this.d.toast('warning', t('composer.imagesDropped'))
  }

  /** Shrinks images and adds them to the draft. */
  private async attachImages(files: Blob[], slot: symbol) {
    if (!files.length) return
    if (!this.imagesAllowed) {
      this.d.toast('error', t('composer.imagesUnsupported'))
      return
    }
    for (const r of await Promise.all(files.map((f) => prepareImage(f)))) {
      if (r.ok) this.add(slot, [r.attachment], [])
      else this.refuseImage(r.name || '—', r.reason)
    }
  }

  /** Says why an image was not attached. */
  private refuseImage(name: string, reason: string) {
    this.d.toast('error', t(reason === 'tooLarge' ? 'composer.imageTooLarge' : 'composer.imageUnreadable', { name }))
  }

  /** Says why a file was not attached. */
  private refuse(name: string, reason: string, size: number) {
    this.d.toast('error', t(REFUSALS[reason] ?? 'composer.file.unreadable', { name, size: bytes(size), limit: bytes(MAX_INLINE_BYTES) }))
  }
}
