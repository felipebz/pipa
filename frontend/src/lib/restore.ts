// The open tabs as the next start reopens them, the tabs it reopens, and the
// tabs closed in this run that Ctrl+Shift+T brings back.
import type { RestoredTabs, SavedTab, SavedTabs } from './bridge'
import { approvalMode } from './approval'
import type { Attachment } from './images'
import type { FileAttachment } from './files'
import type { Suggestion } from './suggestions'
import type { DraftText, Edit } from './draft.svelte'
import { TabState, type SidePanel } from './tab.svelte'

const PANELS: readonly SidePanel[] = ['subagents', 'changes', 'btw', 'pins']

/**
 * A tab as the next start reopens it. One nothing was sent in has no
 * session file yet: it comes back as a new conversation in its folder.
 */
export function savedTab(tab: TabState): SavedTab {
  const panel = tab.side ?? ''
  if (tab.dormant) return { ...tab.dormant, panel }
  // While its first message is edited, the conversation shows none.
  const sent = tab.loading || !!tab.draft.edit || tab.transcript.messages.some((m) => m.role === 'user' || m.role === 'assistant')
  const session = sent ? String(tab.state?.sessionFile ?? '') : ''
  const where = tab.host ? { host: tab.host, ...(tab.accounts && { accounts: tab.accounts }), cwd: tab.cwd } : { cwd: tab.cwd }
  return { ...where, profile: tab.profile, session, title: session ? tab.title : '', approval: tab.approval.info.own ?? '', panel }
}

/** The open tabs in order, and the one on show. */
export function snapshot(tabs: TabState[], activeId: string | null): SavedTabs {
  return { version: 1, tabs: tabs.map(savedTab), active: tabs.findIndex((t) => t.id === activeId) }
}

/** The reopened tabs, none started: each starts its omp the first time it shows. */
export function dormantTabs(r: RestoredTabs): TabState[] {
  return (r.tabs ?? []).map((s, i) => dormantTab(s, `saved-${i}`))
}

/** A tab that starts its omp when it shows, or when asked to if it is on another machine. */
export function dormantTab(s: SavedTab, id: string): TabState {
  const tab = new TabState(id, s.cwd, { sessionFile: s.session ?? '' }, s.profile, s.host, s.accounts)
  tab.dormant = s
  tab.side = PANELS.find((p) => p === s.panel) ?? null
  tab.approval.info = { profile: null, own: approvalMode(s.approval) }
  return tab
}

/** A tab closed in this run, kept in memory: what it had, and its unsent draft. */
export interface ClosedTab {
  saved: SavedTab
  draft: DraftText
  attachments: Attachment[]
  files: FileAttachment[]
  edit: Edit | null
  suggested: Suggestion | null
}

export function closedTab(tab: TabState): ClosedTab {
  return { saved: savedTab(tab), draft: tab.draft.saved, attachments: [...tab.draft.images], files: [...tab.draft.files], edit: tab.draft.edit, suggested: tab.suggested }
}

/** A closed tab back, not started yet, its draft in the composer. */
export function reopenedTab(c: ClosedTab, id: string): TabState {
  const tab = dormantTab(c.saved, id)
  tab.suggested = c.suggested
  tab.draft.copyFrom({ saved: c.draft, images: c.attachments, files: c.files, edit: c.edit })
  return tab
}
