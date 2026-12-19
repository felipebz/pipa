import { errorText, svc, type DroppedTab, type TabInfo } from './bridge'
import { t } from './i18n.svelte'
import { basename } from './paths'
import { TabState, reloadFreeTabs } from './tab.svelte'
import { dormantTabs, snapshot } from './restore'
import type { AttentionEvent } from './attention'

/** What the workspace asks of the app. */
export type WorkspaceDeps = {
  /** an event of a tab that needs you; the app decides where it shows */
  onAttention: (tab: TabState, e: AttentionEvent) => void
  /** opens a folder from the command line in a new tab, as the app opens one */
  openFolder: (dir: string) => Promise<void>
}

/**
 * The open tabs and which one shows, the frames for them, and their saving:
 * after each change, for the next start to reopen them, not only at exit,
 * which a crash or a shutdown skips. Made while a component starts: its
 * effects live as long as it does.
 */
export class Workspace {
  tabs = $state<TabState[]>([])
  activeId = $state<string | null>(null)
  readonly active = $derived(this.tabs.find((t) => t.id === this.activeId))
  /** the saved tabs are back in the window: saving before would forget them */
  restored = $state(false)
  /** what went wrong bringing back the last run's tabs, said once a tab shows */
  restoreNotice = $state('')
  private savedTabs = ''
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  // Frames for tabs that are still opening are held until the tab exists.
  private pending = new Map<string, any[]>()

  constructor(private d: WorkspaceDeps) {
    $effect(() => {
      const data = JSON.stringify(snapshot(this.tabs, this.activeId))
      if (!this.restored || data === this.savedTabs) return
      clearTimeout(this.saveTimer)
      this.saveTimer = setTimeout(() => void this.save(), 500)
      return () => clearTimeout(this.saveTimer)
    })
    // Each tab whose profile's credentials changed, or whose omp was updated,
    // starts omp again on its session once nothing runs in it: a reply in
    // progress would be lost.
    $effect(() => reloadFreeTabs(this.tabs))
  }

  find(id: string): TabState | undefined {
    return this.tabs.find((t) => t.id === id)
  }

  /** A tab's frames; held for a tab still opening. */
  route(id: string, frames: any[]) {
    const tab = this.find(id)
    if (!tab) {
      this.pending.set(id, [...(this.pending.get(id) ?? []), ...frames])
      return
    }
    for (const f of frames) tab.handle(f)
  }

  /** A tab for a started omp, given the frames that came before it. */
  adopt(r: TabInfo): TabState {
    const tab = new TabState(r.id, r.cwd, r.state, r.profile)
    tab.onAttention = (e) => this.d.onAttention(tab, e)
    for (const f of this.pending.get(r.id) ?? []) tab.handle(f)
    this.pending.delete(r.id)
    void tab.approval.load()
    return tab
  }

  async save() {
    clearTimeout(this.saveTimer)
    const data = snapshot(this.tabs, this.activeId)
    const text = JSON.stringify(data)
    if (!this.restored || text === this.savedTabs) return
    this.savedTabs = text
    try {
      await svc.SaveTabs(data)
    } catch {
      this.savedTabs = ''
    }
  }

  /**
   * Puts back the tabs open at the last exit, each in its place but none
   * started: the one on show starts now, the others when they first show.
   * Folders on the command line open after them.
   */
  async restore() {
    let failure = ''
    const r = await svc.RestoreTabs().catch((e) => ((failure = errorText(e)), null))
    const saved = r ? dormantTabs(r) : []
    this.tabs.push(...saved)
    const folders = (await svc.StartupFolders()) ?? []
    if (!folders.length && r && r.active >= 0) this.activeId = saved[r.active]?.id ?? null
    if (failure) this.restoreNotice = t('restore.unreadable', { error: failure })
    else if (r?.dropped?.length) this.restoreNotice = t('restore.dropped', { tabs: r.dropped.map(droppedText).join('; ') })
    // Saved tabs that could not be read are written over only once something changes after
    // the start (an open, a close, a tab switch): not with an empty list, nor with what the start opened.
    if (!failure) this.restored = true
    for (const dir of folders) await this.d.openFolder(dir)
    if (failure) {
      this.savedTabs = JSON.stringify(snapshot(this.tabs, this.activeId))
      this.restored = true
    }
  }
}

function droppedText(d: DroppedTab): string {
  const name = d.title || basename(d.cwd)
  return `${name} (${t(`restore.reason.${d.reason === 'profile' || d.reason === 'session' ? d.reason : 'folder'}`, { profile: d.profile })})`
}
