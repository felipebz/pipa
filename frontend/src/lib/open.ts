// Opening the files a conversation shows: a click opens pipa's own viewer for
// the files it takes, the editor at the line for the rest; Ctrl/Cmd+click opens
// the file as a link to it does (documents in their app, the rest shown in the
// folder). A web page opens in the browser.
import { errorText, svc } from './bridge'
import { INTERNAL } from './changes'
import { asAddress } from './filerefs'
import { localFile, localGone } from './localFiles.svelte'
import { t } from './i18n.svelte'
import type { ConversationLinks, FoundPath, TabOrigin } from './markdown'
import { webPage, withoutSelector } from './tools'
import { viewer, viewKind } from './viewer.svelte'

export interface FileAt {
  line?: number
  col?: number
}

/** The address of a file a tool or an output names: the name as it is, or a file: address. */
const addressOf = (path: string) => (/^file:/i.test(path) ? path : asAddress(path))

/** Says that a file is on another machine, where nothing here can open it; false for one of this machine. */
function elsewhere(tab: TabOrigin, fail: (message: string) => void): boolean {
  if (tab.host) fail(t('host.files', { host: tab.host }))
  return !!tab.host
}

/** Opens a file a tab names in the editor, whatever it is; Ctrl/Cmd+click as a link to it does. */
export function openFile(tab: TabOrigin, base: string, path: string, at: FileAt, e: MouseEvent | KeyboardEvent | undefined, fail: (message: string) => void) {
  if (elsewhere(tab, fail)) return
  const address = addressOf(path)
  if (e?.ctrlKey || e?.metaKey) {
    svc.OpenPath(tab.id, base, address).catch((err) => fail(t('message.linkFailed', { error: errorText(err) })))
    return
  }
  svc.OpenInEditor(tab.id, base, address, at.line ?? 0, at.col ?? 0).catch((err) => {
    fail(t('editor.failed', { error: errorText(err) }))
    svc.OpenPath(tab.id, base, address).catch(() => {})
  })
}

/**
 * Follows a link of a reply: a text file opens in the editor when the link names
 * a line or no app is its own; the rest, and Ctrl/Cmd+click, open as openFile's
 * Ctrl/Cmd+click does.
 */
export function followLink(tab: TabOrigin, base: string, path: string, at: FileAt, e: MouseEvent, fail: (message: string) => void) {
  if (elsewhere(tab, fail)) return
  const failed = (err: unknown) => fail(t('message.linkFailed', { error: errorText(err) }))
  if (e.ctrlKey || e.metaKey) {
    svc.OpenPath(tab.id, base, path).catch(failed)
    return
  }
  svc.OpenLink(tab.id, base, path, at.line ?? 0, at.col ?? 0).catch((err) => {
    failed(err)
    svc.OpenPath(tab.id, base, path).catch(() => {})
  })
}

/** What the address a tool works on leads to: a web page, or a file on the disk. */
export type Target = { page: string } | { file: string }

/**
 * What the address a read, write or edit names leads to, from the call and, once
 * there is one, its result's details: the page omp fetched, or the file it worked
 * on, which is not always where the call says (local://, or a missing file omp
 * found by the end of its path). Null for one of its places with no file known.
 */
export function targetOf(tool: string, address: string, details?: any): Target | null {
  const page = details?.kind === 'url' && typeof details.url === 'string' ? details.url : webPage(address)
  if (page) return { page }
  // A write says it in resolvedPath, an edit in path; a read in resolvedPath or, without it, as its source.
  const source = details?.meta?.source
  const file = [details?.resolvedPath, source?.type === 'path' ? source.value : null, details?.path].find((p) => typeof p === 'string' && p && !INTERNAL.test(p))
  if (file) return { file }
  // file:// is written like omp's places, but names a file.
  if (INTERNAL.test(address) && !/^file:/i.test(address)) return null
  return { file: tool === 'read' ? withoutSelector(address) : address }
}

/** A target a click can open: a page always, a file when it is on this machine. */
export function openable(tab: TabOrigin | undefined, target: Target | null): Target | null {
  return target && 'file' in target && tab?.host ? null : target
}

export function openTarget(tab: TabOrigin, base: string, target: Target, at: FileAt, e: MouseEvent, fail: (message: string) => void) {
  if ('file' in target) openFile(tab, base, target.file, at, e, fail)
  else svc.OpenURL(target.page).catch((err) => fail(t('message.linkFailed', { error: errorText(err) })))
}

/** What a plain click on a file of the conversation does, for its tooltip. */
export function fileHint(path: string): string {
  return t(viewKind(addressOf(path)) ? 'viewer.openHint' : 'editor.openHint')
}

/** What a click on a target does, for its tooltip, where files open in the editor. */
export function openHint(target: Target): string {
  return t('file' in target ? 'editor.openHint' : 'browser.openHint')
}

/** How long a file found missing stays so: the agent may write it next. */
const MISSING_FOR = 10_000

/**
 * The links of one conversation: its tab, its folder, where failures show,
 * opening files, and where some paths lead: its folder first, then those added
 * to it, in order. Asked of the Go side in one call and kept while the
 * conversation shows, until its folders are others. The files of one on another
 * machine are not looked for here: a path may be there too, and be another file.
 */
export function conversationFiles(tab: () => TabOrigin, cwd: () => string, dirs: () => string[], fail: (message: string) => void): ConversationLinks {
  let folders = ''
  /** what each path leads to, or when it was found missing */
  let known = new Map<string, FoundPath | number>()
  /** A plain click on a file the viewer takes opens it there; any other click, and a file it cannot show, goes on as it would. */
  const show = (base: string, address: string, at: FileAt, e: MouseEvent | KeyboardEvent | undefined, otherwise: () => void, image?: string) => {
    if (e?.ctrlKey || e?.metaKey || tab().host || !viewKind(address)) {
      viewer.forget()
      otherwise()
    } else void viewer.open({ tab: tab(), base, address, line: at.line, col: at.col, image, otherwise })
  }
  return {
    tab,
    cwd,
    fail,
    open(path, at, e, base, image) {
      const from = base || cwd()
      show(from, addressOf(path), at, e, () => openFile(tab(), from, path, at, e, fail), image)
    },
    follow(address, at, e, base) {
      const from = base || cwd()
      show(from, address, at, e, () => followLink(tab(), from, address, at, e, fail))
    },
    takesLocal() {
      if (tab().host) return false
      tab().locals?.want()
      return !!tab().locals?.offered
    },
    async openLocal(address, e, link = false) {
      const from = tab()
      if (elsewhere(from, fail) || !from.locals) return
      const { file, line } = localFile(address)
      // Another file asked for before omp answers opens in its place.
      const mine = viewer.turn()
      try {
        const path = await from.locals.path(file)
        if (!path || !mine()) return
        if (link) this.follow(asAddress(path), { line }, e)
        else this.open(path, { line }, e)
      } catch (err) {
        fail(localGone(err) ? t('message.localGone', { file }) : t('message.linkFailed', { error: errorText(err) }))
      }
    },
    mentioned(path) {
      if (elsewhere(tab(), fail)) return
      svc.OpenPath(tab().id, cwd(), path).catch((err) => fail(t('message.linkFailed', { error: errorText(err) })))
    },
    media(path, e) {
      const address = addressOf(path)
      // Not as a link does: a 3D model written as text would go to the editor.
      show(cwd(), address, {}, e, () => {
        svc.OpenPath(tab().id, cwd(), address).catch((err) => fail(t('message.linkFailed', { error: errorText(err) })))
      })
    },
    async existing(paths) {
      if (tab().host) return new Map()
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
        const found = new Map(Object.entries((await svc.ExistingFiles(tab().id, bases, ask).catch(() => null)) ?? {}))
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
