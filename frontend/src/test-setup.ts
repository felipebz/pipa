import { vi } from 'vitest'

// happy-dom rejects a canceled animation's `finished` promise without marking
// it handled, as the Web Animations spec says to: Svelte cancels the
// animation of a transition cut short (a component destroyed mid-fade), never
// reads `finished`, and Vitest then fails the run on an unhandled AbortError.
// Marked handled before the cancel, as a browser does.
if (typeof Animation !== 'undefined') {
  const cancel = Animation.prototype.cancel
  Animation.prototype.cancel = function (this: Animation) {
    this.finished.catch(() => {})
    cancel.call(this)
  }
}

// happy-dom's parser drops the first element's tag under DOMPurify, which gives
// it one block of a reply at a time: an empty element goes ahead, to be the one dropped.
vi.mock('dompurify', async (original) => {
  const { default: DOMPurify } = await original<typeof import('dompurify')>()
  if (typeof document === 'undefined') return { default: DOMPurify }
  const ahead = (purifier: typeof DOMPurify) => {
    const sanitize = purifier.sanitize as (html: string, config?: object) => string
    purifier.sanitize = ((html: string, config?: object) => sanitize.call(purifier, `<i></i>${html}`, config)) as typeof purifier.sanitize
    return purifier
  }
  return { default: Object.assign((root: Window & typeof globalThis) => ahead(DOMPurify(root)), ahead(DOMPurify)) }
})
