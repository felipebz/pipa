/**
 * Tells when a row's content no longer fits it, for its buttons to show
 * icons instead of labels; and when the room the labels needed is back.
 * The row checks again when it resizes or its content changes (a count,
 * another language); while tight, only a resize can bring the labels back,
 * so the switch does not flip back and forth on its own changes.
 */
export function fit(node: HTMLElement, onChange: (tight: boolean) => void) {
  let tight = false
  /** the width the row needed with its labels */
  let need = 0
  const check = () => {
    if (!tight) {
      if (node.scrollWidth > node.clientWidth + 1) {
        need = node.scrollWidth
        tight = true
        onChange(true)
      }
    } else if (node.clientWidth >= need) {
      tight = false
      onChange(false)
    }
  }
  const resized = new ResizeObserver(check)
  resized.observe(node)
  const changed = new MutationObserver(() => !tight && check())
  changed.observe(node, { subtree: true, childList: true, characterData: true })
  check()
  return {
    destroy() {
      resized.disconnect()
      changed.disconnect()
    },
  }
}
