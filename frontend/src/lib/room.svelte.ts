import { untrack } from 'svelte'
import type { SidePanel } from './tab.svelte'

/** What the room reads from the app. */
export type RoomDeps = {
  /** the side panel the visible tab shows; null for none */
  side: () => SidePanel | null
  /** the active tab, whose panel opens and closes */
  active: () => { side: SidePanel | null } | undefined
  /** what is on screen: when it changes, the sidebar shown over the conversation closes */
  screen: () => unknown
}

/**
 * Room: the conversation keeps MIN_CENTER px. Short of it, the side panel
 * gives way first, then the sidebar; each comes back when the window grows,
 * and its button shows it meanwhile over the conversation. Made while a
 * component starts: its effects live as long as it does.
 */
export class Room {
  static readonly MIN_CENTER = 520
  static readonly SIDEBAR = 256
  /** the window's width; 0 until measured, when everything fits */
  width = $state(0)
  /** the panel on show's width, and each panel's last one */
  panelW = $state(0)
  panelWidths = $state<Partial<Record<SidePanel, number>>>({})
  sidebarOpen = $state(true)
  /** the sidebar stepped aside for a panel the user opened */
  sidebarYield = $state(false)
  /** a panel, or the sidebar, shown over the conversation: asked for with no room */
  panelOverlay = $state(false)
  sidebarOverlay = $state(false)

  readonly wantW = $derived.by(() => {
    const side = this.d.side()
    return side ? this.panelWidth(side) : 0
  })
  readonly sidebarWanted = $derived.by(() => this.sidebarOpen && (!this.sidebarYield || this.fits(Room.SIDEBAR + this.wantW)))
  readonly panelInline = $derived.by(() => !!this.d.side() && this.fits((this.sidebarWanted ? Room.SIDEBAR : 0) + this.wantW))
  readonly panelShown = $derived.by(() => this.panelInline || (!!this.d.side() && this.panelOverlay))
  readonly sidebarInline = $derived.by(() => this.sidebarWanted && this.fits(Room.SIDEBAR + (this.panelInline ? this.wantW : 0)))
  readonly sidebarShown = $derived.by(() => this.sidebarInline || this.sidebarOverlay)

  constructor(private d: RoomDeps) {
    // A tab or a conversation picked from the sidebar over the conversation closes it.
    $effect(() => {
      void this.d.screen()
      untrack(() => (this.sidebarOverlay = false))
    })
    // A closed panel gives the room back.
    $effect(() => {
      if (this.d.side()) return
      this.sidebarYield = false
      this.panelOverlay = false
    })
    // Shown where it fits, a panel or the sidebar is no longer over the conversation.
    $effect(() => {
      if (this.panelInline) this.panelOverlay = false
    })
    $effect(() => {
      if (this.sidebarInline) this.sidebarOverlay = false
    })
    // A panel that widens (a diff opens) makes room as one just opened.
    $effect(() => {
      const w = this.panelW
      untrack(() => {
        const side = this.d.side()
        if (!side || !w) return
        const before = this.panelWidths[side]
        const wasInline = this.panelInline
        const withSidebar = this.sidebarInline
        this.panelWidths[side] = w
        if (before && w > before && wasInline && !this.fits((withSidebar ? Room.SIDEBAR : 0) + w)) this.makeRoom(w)
      })
    })
  }

  /** A panel's width before it shows: its CSS clamp() at this window width. */
  panelWidth(p: SidePanel): number {
    const known = this.panelWidths[p]
    if (known) return known
    const vw = this.width / 100
    if (p === 'subagents') return Math.min(340, Math.max(280, 23 * vw))
    if (p === 'changes') return Math.min(300, Math.max(220, 18 * vw))
    return Math.min(420, Math.max(300, 27 * vw))
  }

  fits(used: number): boolean {
    return !this.width || this.width - used >= Room.MIN_CENTER
  }

  /** Shows a panel the user asked for: the sidebar steps aside if that makes room, else it shows over the conversation. */
  openPanel(p: SidePanel) {
    const active = this.d.active()
    if (!active) return
    active.side = p
    this.makeRoom(this.panelWidth(p))
  }

  makeRoom(w: number) {
    this.panelOverlay = false
    if (this.fits((this.sidebarOpen ? Room.SIDEBAR : 0) + w)) return
    if (this.sidebarOpen && this.fits(w)) this.sidebarYield = true
    else this.panelOverlay = true
  }

  togglePanel(p: SidePanel) {
    const active = this.d.active()
    if (!active) return
    if (active.side === p && this.panelShown) active.side = null
    else this.openPanel(p)
  }

  /** The sidebar's button: back where it fits, else over the conversation. */
  showSidebar() {
    this.sidebarOpen = true
    this.sidebarYield = false
    if (!this.fits(Room.SIDEBAR)) this.sidebarOverlay = true
  }

  toggleSidebar() {
    if (this.sidebarShown) {
      this.sidebarOpen = false
      this.sidebarOverlay = false
    } else this.showSidebar()
  }
}
