// The menu of a conversation in a list (the sidebar's, a folder's), opened where
// it was right-clicked. One for the window: the rows only say which file.
import { errorText, svc } from './bridge'
import { appToasts } from './appToasts.svelte'
import { t } from './i18n.svelte'

class SessionMenu {
  at = $state<{ file: string; tab: string; x: number; y: number } | null>(null)

  /**
   * Opens it on a row's contextmenu event, in place of the system's menu (but not over a text field).
   * tab: the started tab the row is, '' for a conversation of the list.
   */
  show(e: MouseEvent, file: string | undefined, tab = '') {
    if (!file) return
    // A field in the row (the rename's) keeps the system's menu: copy and paste.
    if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return
    e.preventDefault()
    e.stopPropagation()
    this.at = { file, tab, x: e.clientX, y: e.clientY }
  }

  hide() {
    this.at = null
  }

  /** Saves the conversation as an HTML page where the user says; nothing happens if they cancel. */
  async exportHtml(file: string, tab = '') {
    this.hide()
    let path = ''
    try {
      path = await (tab ? svc.ExportTab(tab) : svc.ExportSession(file))
    } catch (e) {
      appToasts.push('error', t('export.failed', { error: errorText(e) }))
      return
    }
    if (!path) return
    const fail = (e: unknown) => appToasts.push('error', errorText(e))
    appToasts.push('info', t('export.done'), [
      { label: t('export.open'), run: () => void svc.OpenExport(path, false).catch(fail) },
      { label: t('export.show'), run: () => void svc.OpenExport(path, true).catch(fail) },
    ])
  }
}

export const sessionMenu = new SessionMenu()
