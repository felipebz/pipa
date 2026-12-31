// Copy buttons: they say "copied" once the text is on the clipboard, not
// before, and say so on the button when it could not be put there.
import { t } from './i18n.svelte'

/** The reason a copy failed, as the button's tooltip shows it. */
export function copyError(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Copies text and tells it on button: "copied" for a moment once written,
 * "copy failed" with the reason as its tooltip when not; then the label is
 * back.
 */
export async function copyFrom(button: Element, text: string) {
  const label = t('message.copy')
  try {
    await navigator.clipboard.writeText(text)
    button.textContent = t('message.copied')
    setTimeout(() => (button.textContent = label), 1200)
  } catch (e) {
    button.textContent = t('message.copyFailed')
    button.setAttribute('title', copyError(e))
    setTimeout(() => {
      button.textContent = label
      button.removeAttribute('title')
    }, 4000)
  }
}

/**
 * Copying messages that mention conversations (data-address) puts their
 * addresses on the clipboard in place of the titles shown: pasted back, they
 * mention the same ones. A part of a title is copied as it is.
 */
export function copyAddresses(e: ClipboardEvent) {
  const sel = getSelection()
  if (!sel?.rangeCount || sel.isCollapsed || !e.clipboardData) return
  const range = sel.getRangeAt(0)
  const chips = [...(e.currentTarget as Element).querySelectorAll<HTMLElement>('[data-address]')].filter((c) => range.intersectsNode(c))
  if (!chips.length || (chips[0].contains(range.commonAncestorContainer) && sel.toString() !== chips[0].textContent)) return
  const { anchorNode, anchorOffset, focusNode, focusOffset } = sel
  // The text between them as the browser gives it, line breaks of the layout included.
  const shown = (r: Range) => {
    if (r.collapsed) return ''
    sel.removeAllRanges()
    sel.addRange(r)
    return sel.toString()
  }
  let text = ''
  let rest = range.cloneRange()
  for (const chip of chips) {
    const before = rest.cloneRange()
    before.setEndBefore(chip)
    text += shown(before) + chip.dataset.address
    if (chip.contains(range.endContainer)) {
      rest.collapse(false)
      break
    }
    rest.setStartAfter(chip)
  }
  text += shown(rest)
  sel.setBaseAndExtent(anchorNode!, anchorOffset, focusNode!, focusOffset)
  e.clipboardData.setData('text/plain', text)
  e.preventDefault()
}
