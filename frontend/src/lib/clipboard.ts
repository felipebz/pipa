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
