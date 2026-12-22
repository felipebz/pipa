// Opening the files a conversation shows: a click opens the editor at the
// line, Ctrl/Cmd+click opens the file as a link to it does (documents in
// their app, the rest shown in the folder).
import { errorText, svc } from './bridge'
import { t } from './i18n.svelte'
import type { ConversationLinks, FoundPath } from './markdown'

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
 * files, and where some paths lead: its folder first, then those added to it,
 * in order. Asked of the Go side in one call and kept while the conversation
 * shows, until its folders are others.
 */
export function conversationFiles(cwd: () => string, dirs: () => string[], fail: (message: string) => void): ConversationLinks {
  let folders = ''
  /** what each path leads to, or when it was found missing */
  let known = new Map<string, FoundPath | number>()
  return {
    cwd,
    fail,
    open: (path, at, e, base) => openFile(base || cwd(), path, at, e, fail),
    async existing(paths) {
      const bases = [cwd(), ...dirs()]
      const now = Date.now()
      if (bases.join('\n') !== folders) {
        folders = bases.join('\n')
        known = new Map()
      }
      // An answer that comes after the folders changed is of the ones it was asked for.
      const of = known
      const ask = [...new Set(paths)].filter((p) => {
        const k = of.get(p)
        return k === undefined || (typeof k === 'number' && now - k > MISSING_FOR)
      })
      if (ask.length) {
        const found = new Map(Object.entries((await svc.ExistingFiles(bases, ask).catch(() => null)) ?? {}))
        for (const p of ask) of.set(p, found.get(p) ?? now)
      }
      const out = new Map<string, FoundPath>()
      for (const p of paths) {
        const k = of.get(p)
        if (typeof k === 'object') out.set(p, k)
      }
      return out
    },
  }
}
