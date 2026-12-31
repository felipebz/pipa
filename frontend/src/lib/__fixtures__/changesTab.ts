import { vi } from 'vitest'
import { newTranscript } from '../transcript'
import type { TabState } from '../tab.svelte'
import { changeCount, type ChangeTracker } from '../changes.svelte'
import type { Subagents } from '../subagents.svelte'

type Writable<T, K extends keyof T> = { -readonly [P in K]: T[P] }

/** The change tracker as the changes panel reads it; its getters are plain fields a test sets. */
export type PanelChanges = Writable<ChangeTracker, 'status' | 'shown' | 'during' | 'touched' | 'toolWritten' | 'replyWritten' | 'touchedOnly' | 'showDuring' | 'copyDuring' | 'agentFiles'> &
  Pick<ChangeTracker, 'read' | 'revert' | 'trust' | 'count'>

/** The tab as the changes panel reads it: a field it starts reading fails the check here. */
export type ChangesPanelTab = Writable<TabState, 'id' | 'cwd' | 'transcript' | 'working' | 'blocked' | 'toast' | 'changesFile' | 'commitOffered' | 'canCommit' | 'commit'> & {
  subagents: Pick<Subagents, 'byId'>
  changes: PanelChanges
}

/** A tab with nothing changed, nothing marked and nobody at work; `over` sets what a test needs. */
export function changesTab(over: { changes?: Partial<PanelChanges>; changesFile?: string; commitOffered?: boolean; canCommit?: boolean } = {}): ChangesPanelTab {
  return {
    id: 'tab-1',
    cwd: '/w',
    transcript: newTranscript(),
    subagents: { byId: {} },
    working: false,
    blocked: false,
    toast: vi.fn(),
    changesFile: over.changesFile ?? null,
    commitOffered: over.commitOffered ?? false,
    canCommit: over.canCommit ?? true,
    commit: vi.fn(async () => {}),
    changes: {
      status: null,
      shown: [],
      during: [],
      touched: new Set(),
      toolWritten: new Map(),
      replyWritten: new Set(),
      touchedOnly: false,
      showDuring: false,
      copyDuring: false,
      agentFiles: null,
      read: vi.fn(async () => {}),
      revert: vi.fn(async () => null),
      trust: vi.fn(async () => null),
      ...over.changes,
      // As the tracker counts, from the fields above.
      get count() {
        return changeCount(this)
      },
    },
  }
}
