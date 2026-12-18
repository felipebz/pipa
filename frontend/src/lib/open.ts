// Opening the files a conversation shows: a click opens the editor at the
// line, Ctrl/Cmd+click opens the file as a link to it does (documents in
// their app, the rest shown in the folder).
import { errorText, svc } from './bridge'
import { t } from './i18n.svelte'
import type { ConversationLinks } from './markdown'

export interface FileAt {
  line?: number
  col?: number
}

export function openFile(base: string, path: string, at: FileAt, e: MouseEvent | KeyboardEvent | undefined, fail: (message: string) => void) {
  if (e?.ctrlKey || e?.metaKey) {
    svc.OpenPath(base, path).catch((err) => fail(t('message.linkFailed', { error: errorText(err) })))
    return
  }
  svc.OpenInEditor(base, path, at.line ?? 0, at.col ?? 0).catch((err) => {
    fail(t('editor.failed', { error: errorText(err) }))
    svc.OpenPath(base, path).catch(() => {})
  })
}

/** How long a file found missing stays so: the agent may write it next. */
const MISSING_FOR = 10_000

/**
 * The links of one conversation: its folder, where failures show, opening
 * files, and which of some paths are files, asked of the Go side in one call
 * and kept while the conversation shows.
 */
export function conversationFiles(cwd: () => string, fail: (message: string) => void): ConversationLinks {
  const known = new Map<string, true | number>()
  return {
    cwd,
    fail,
    open: (path, at, e) => openFile(cwd(), path, at, e, fail),
    async existing(paths) {
      const base = cwd()
      const now = Date.now()
      const key = (p: string) => `${base}\0${p}`
      const ask = [...new Set(paths)].filter((p) => {
        const k = known.get(key(p))
        return k === undefined || (k !== true && now - k > MISSING_FOR)
      })
      if (ask.length) {
        const found = new Set(await svc.ExistingFiles(base, ask).catch(() => [] as string[]))
        for (const p of ask) known.set(key(p), found.has(p) ? true : now)
      }
      return new Set(paths.filter((p) => known.get(key(p)) === true))
    },
  }
}
