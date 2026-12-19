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
