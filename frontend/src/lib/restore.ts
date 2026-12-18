// The open tabs as the next start reopens them, and the tabs it reopens.
import type { RestoredTabs, SavedTab, SavedTabs } from './bridge'
import { approvalMode } from './approval'
import { TabState, type SidePanel } from './tab.svelte'

const PANELS: readonly SidePanel[] = ['subagents', 'changes', 'btw']

/**
 * A tab as the next start reopens it. One nothing was sent in has no
 * session file yet: it comes back as a new conversation in its folder.
 */
export function savedTab(tab: TabState): SavedTab {
  const panel = tab.side ?? ''
  if (tab.dormant) return { ...tab.dormant, panel }
  const sent = tab.loading || tab.transcript.messages.some((m) => m.role === 'user' || m.role === 'assistant')
  const session = sent ? String(tab.state?.sessionFile ?? '') : ''
  return { cwd: tab.cwd, profile: tab.profile, session, title: session ? tab.title : '', approval: tab.approval.own ?? '', panel }
}

/** The open tabs in order, and the one on show. */
export function snapshot(tabs: TabState[], activeId: string | null): SavedTabs {
  return { version: 1, tabs: tabs.map(savedTab), active: tabs.findIndex((t) => t.id === activeId) }
}

/** The reopened tabs, none started: each starts its omp the first time it shows. */
export function dormantTabs(r: RestoredTabs): TabState[] {
  return (r.tabs ?? []).map((s, i) => {
    const tab = new TabState(`saved-${i}`, s.cwd, { sessionFile: s.session ?? '' }, s.profile)
    tab.dormant = s
    tab.side = PANELS.find((p) => p === s.panel) ?? null
    tab.approval = { profile: null, own: approvalMode(s.approval) }
    return tab
  })
}
