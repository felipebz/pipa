import type { DroppedFile } from './bridge'
import { t } from './i18n.svelte'
import { bytes } from './format'
import { fromBase64, prepareImage, type Attachment } from './images'
import { MAX_INLINE_BYTES, readTextFile, type FileAttachment } from './files'
import type { ModelChip } from './modelMentions'

/** What a refused file's reason says. Binary and too large come only from a file without its path, which goes inside the message. */
const REFUSALS: Record<string, 'composer.file.binary' | 'composer.file.network' | 'composer.file.tooLargeInline'> = {
  binary: 'composer.file.binary',
  network: 'composer.file.network',
  tooLarge: 'composer.file.tooLargeInline',
}

/** The composer's text and its ^ model chips. */
export type DraftText = { text: string; chips: ModelChip[] }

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
  /** the composer's unsent text and its ^ model chips, kept while another tab shows */
  saved: DraftText = { text: '', chips: [] }
  /** messages sent from this tab's composer, newest first, for ↑ to bring back */
  sent: DraftText[] = []
  /** images attached to the next message */
  images = $state<Attachment[]>([])
  /** text files attached to the next message */
  files = $state<FileAttachment[]>([])
  /** queued input taken back (abort, removed chip); the composer appends it to the draft */
  restored = $state<string | null>(null)

  constructor(private d: DraftDeps) {}

  /** Nothing typed, chosen or attached. */
  get empty(): boolean {
    return !this.saved.text.trim() && !this.saved.chips.length && !this.images.length && !this.files.length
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
    const images = files.filter((f) => f.type.startsWith('image/'))
    const others = files.filter((f) => !f.type.startsWith('image/'))
    await this.attachImages(images)
    for (const r of await Promise.all(others.map((f) => readTextFile(f as File)))) {
      if (r.ok) this.files.push(r.file)
      else this.refuse(r.name, r.reason, r.size)
    }
  }

  /**
   * Adds files the Go side read (dropped, picked, pasted from a file manager): images; text
   * files, and binary or too large ones by path only, which an omp on another machine would
   * look for there. One that fails is told, and the rest goes on.
   */
  async attachDropped(files: DroppedFile[]) {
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
    await this.attachImages(images)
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

  /** Takes what another draft holds: a tab that starts or comes back keeps it. */
  copyFrom(other: Pick<Draft, 'saved' | 'images' | 'files'>) {
    this.saved = other.saved
    this.setAttachments(other.images, other.files)
  }

  /** Queued input taken back into the draft: its texts after what is typed, its images attached. */
  restore(texts: string[], images: Attachment[], imagesDropped: boolean) {
    if (texts.length) this.restored = texts.join('\n\n')
    this.images.push(...images)
    if (imagesDropped) this.d.toast('warning', t('composer.imagesDropped'))
  }

  /** Shrinks images and adds them to the draft. */
  private async attachImages(files: Blob[]) {
    if (!files.length) return
    if (!this.imagesAllowed) {
      this.d.toast('error', t('composer.imagesUnsupported'))
      return
    }
    for (const r of await Promise.all(files.map((f) => prepareImage(f)))) {
      if (r.ok) this.images.push(r.attachment)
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
