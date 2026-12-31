// Thin typed layer over the Go service bindings.
import { Events } from '@wailsio/runtime'
import {
  OmpService,
  type DroppedFile,
  type HostSessions,
  type OmpUpdateStatus,
  type ScheduleInfo,
  type SearchBatch,
  type SSHQuestion,
} from '../../bindings/github.com/felipebz/pipa'

export type { AppInfo, HostSessions, SSHQuestion, DroppedFile, DroppedTab, OmpUpdateStatus, PipaUpdateStatus, RestoredTabs, SavedTab, SavedTabs, ScheduleInfo, SearchBatch, SearchScope, TabInfo, WorktreeRemoval, WorktreeState } from '../../bindings/github.com/felipebz/pipa'
export type { GitRefs } from '../../bindings/github.com/felipebz/pipa'
export type { SavedSubagent, SearchHit, SearchResult, SessionSummary, UpdateCheck } from '../../bindings/github.com/felipebz/pipa/internal/agent'

export type Json = any

export const svc = OmpService

export function call(tab: string, command: string, params: Record<string, Json> = {}): Promise<Json> {
  return OmpService.Call(tab, command, params) as Promise<Json>
}

export function respond(tab: string, response: Record<string, Json>): Promise<void> {
  return OmpService.Respond(tab, response) as Promise<void>
}

export function onFrames(fn: (tab: string, frames: Json[]) => void): () => void {
  return Events.On('omp:frames', (ev: any) => fn(ev.data.tab, ev.data.frames))
}

/** A step of a login in the Accounts section: an extension_ui_request (open_url, notify, input). */
export function onAccountsUi(fn: (request: Json) => void): () => void {
  return Events.On('accounts:ui', (ev: any) => fn(ev.data))
}

/** What `omp login` prints in the login dialog, in pieces, with the run it belongs to. */
export function onLoginOutput(fn: (run: number, text: string) => void): () => void {
  return Events.On('login:output', (ev: any) => fn(ev.data.run, ev.data.text))
}

/** The end of a login run: omp's exit status, or -1 when pipa ended it. */
export function onLoginExit(fn: (run: number, code: number) => void): () => void {
  return Events.On('login:exit', (ev: any) => fn(ev.data.run, ev.data.code))
}

export function onClosed(fn: (tab: string, reason: string) => void): () => void {
  return Events.On('omp:closed', (ev: any) => fn(ev.data.tab, ev.data.reason))
}

export function onRestarting(fn: (tab: string, attempt: number, max: number, reason: string) => void): () => void {
  return Events.On('omp:restarting', (ev) => fn(ev.data.tab, ev.data.attempt, ev.data.max, ev.data.reason))
}

/** A new omp serves the tab; planLost: why plan mode, on before, is now off, or ""; moveLost: as in TabInfo, after ContinueTab. */
export function onRestarted(fn: (tab: string, state: unknown, newSession: boolean, planLost: string, moveLost: string) => void): () => void {
  return Events.On('omp:restarted', (ev) => fn(ev.data.tab, ev.data.state, ev.data.newSession, ev.data.planLost, ev.data.moveLost))
}

/** The tab's omp ended because nothing went on in it. */
export function onSlept(fn: (tab: string) => void): () => void {
  return Events.On('omp:slept', (ev) => fn(ev.data))
}

/** A new omp serves a tab that slept; changed: its conversation is not what it was; the rest as in onRestarted. */
export function onWoke(fn: (tab: string, state: unknown, changed: boolean, newSession: boolean, planLost: string) => void): () => void {
  return Events.On('omp:woke', (ev) => fn(ev.data.tab, ev.data.state, ev.data.changed, ev.data.newSession, ev.data.planLost))
}

/** What is scheduled in the conversations changed, or its time came. */
export function onSchedules(fn: (list: ScheduleInfo[] | null) => void): () => void {
  return Events.On('pipa:schedules', (ev) => fn(ev.data))
}

/** The gateway of this machine, which `tabs` get their models through, ended by itself: it is back (`up`), or will not be. */
export function onGateway(fn: (tabs: string[], up: boolean, detail: string) => void): () => void {
  return Events.On('pipa:gateway', (ev) => fn(ev.data.tabs ?? [], ev.data.up, ev.data.detail))
}

/** Something the ssh of a tab being opened asks; `over` takes it back. */
export function onSSHQuestion(asked: (q: SSHQuestion) => void, over: (id: number) => void): () => void {
  const offs = [Events.On('pipa:ssh-question', (ev) => asked(ev.data)), Events.On('pipa:ssh-question-over', (ev) => over(ev.data.id))]
  return () => offs.forEach((off) => off())
}

/** The conversations of a folder being opened on another machine: ChooseHostSession says which to open. */
export function onHostSessions(fn: (l: HostSessions) => void): () => void {
  return Events.On('pipa:host-sessions', (ev) => fn(ev.data))
}

/** The user tries to close the window; the UI decides whether to quit. */
export function onCloseRequested(fn: () => void): () => void {
  return Events.On('pipa:close-requested', () => fn())
}

/** A notification was clicked: show its tab. */
export function onActivateTab(fn: (tab: string) => void): () => void {
  return Events.On('pipa:activate-tab', (ev) => fn(ev.data.tab))
}

/** pipa was launched again: the folders it was given wait in StartupFolders. */
export function onLaunched(fn: () => void): () => void {
  return Events.On('pipa:launched', () => fn())
}

/** The list of saved conversations changed on disk. */
export function onSessionsChanged(fn: () => void): () => void {
  return Events.On('pipa:sessions', () => fn())
}

/** omp's update status changed: a check or an install started or ended. */
export function onOmpUpdate(fn: (status: OmpUpdateStatus) => void): () => void {
  return Events.On('pipa:omp-update', (ev) => fn(ev.data))
}

/** A batch of results of the search with that id; the last one has done set. */
export function onSearch(fn: (batch: SearchBatch) => void): () => void {
  return Events.On('pipa:search', (ev) => fn(ev.data))
}

/** The window gained or lost the focus. */
export function onFocusChanged(fn: () => void): () => void {
  return Events.On('pipa:focus', () => fn())
}

/** Files dropped on the window, read by the Go side (WebKitGTK drops). */
export function onFilesDropped(fn: (files: DroppedFile[]) => void): () => void {
  return Events.On('pipa:files-dropped', (ev) => fn(ev.data.files ?? []))
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  try {
    return JSON.stringify(e)
  } catch {
    return String(e)
  }
}
