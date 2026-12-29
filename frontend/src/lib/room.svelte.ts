import { untrack } from 'svelte'
import type { SidePanel } from './tab.svelte'
import { SIZES, clamp, savedWidths, saveWidth, within, type Part, type Widths } from './widths'

/** What the room reads from the app. */
export type RoomDeps = {
  /** the side panel the visible tab shows; null for none */
  side: () => SidePanel | null
  /** the changes panel of the visible tab has a file open beside its list */
  diff: () => boolean
  /** the active tab, whose panel opens and closes */
  active: () => { side: SidePanel | null } | undefined
  /** what is on screen: when it changes, the sidebar shown over the conversation closes */
  screen: () => unknown
}

/** The borders that can be dragged: the sidebar's, the side panel's outer one, and the one between the changes panel's list and its diff. */
export type Border = 'sidebar' | 'panel' | 'list'

/** What shows beside the conversation. */
type Beside = { sidebar: boolean; panel: boolean }

/** A border being dragged. */
interface Drag {
  border: Border
  /** the part whose width it sets */
  part: Part
  /** the part's width when it was grabbed, and how far it can go */
  from: number
  min: number
  max: number
  /** the widths chosen before it, back if it is cancelled */
  before: Widths
  /** the list and the diff together, which the border between them keeps */
  both: number
  /** what showed beside the conversation: nothing comes or goes under the pointer */
  beside: Beside
}

/** The changes panel's own border, outside its two parts. */
const EDGE = 1

/**
 * Room: the conversation keeps MIN_CENTER px. The sidebar and each panel have
 * the width the user dragged them to, else their usual one (lib/widths). Short
 * of room the side panel gives way first, then the sidebar: each shrinks to
 * its least width, then hides, and comes back when the window grows; its
 * button shows it meanwhile over the conversation. What was never dragged
 * does not shrink: its usual width is its least. Made while a component
 * starts: its effects live as long as it does.
 */
export class Room {
  static readonly MIN_CENTER = 520
  /** the window's width; 0 until measured, when everything fits */
  width = $state(0)
  sidebarOpen = $state(true)
  /** the sidebar stepped aside for a panel the user opened */
  sidebarYield = $state(false)
  /** a panel, or the sidebar, shown over the conversation: asked for with no room */
  panelOverlay = $state(false)
  sidebarOverlay = $state(false)
  /** the widths the user chose; lack of room never changes them */
  private chosen = $state.raw<Widths>(savedWidths())
  /** parts put back to their usual width with no room for it: they shrink, as if chosen, so that nothing hides */
  private eased = $state.raw<Partial<Record<Part, true>>>({})
  /** the changes panel has room made for its diff; follows d.diff() */
  private diff = $state(false)
  private held = $state.raw<Drag | null>(null)

  /** the panel's width as chosen or usual, and the least it can shrink to; 0 with none */
  private readonly panelWant = $derived.by(() => this.ofPanel((p) => this.want(p)))
  private readonly panelLeast = $derived.by(() => this.ofPanel((p) => this.least(p)))
  private readonly beside = $derived.by<Beside>(() => this.held?.beside ?? this.arrange())
  readonly panelInline = $derived.by(() => !!this.d.side() && this.beside.panel)
  readonly panelShown = $derived.by(() => this.panelInline || (!!this.d.side() && this.panelOverlay))
  readonly sidebarInline = $derived.by(() => this.beside.sidebar)
  readonly sidebarShown = $derived.by(() => this.sidebarInline || this.sidebarOverlay)

  /** The widths on screen. */
  readonly sidebarW = $derived.by(() => {
    if (!this.sidebarInline) return Math.min(this.want('sidebar'), this.across)
    const panel = this.panelInline ? this.panelLeast : 0
    return Math.min(this.want('sidebar'), this.across - Room.MIN_CENTER - panel)
  })
  readonly panelW = $derived.by(() => Math.min(this.panelWant, this.across - (this.panelInline ? Room.MIN_CENTER : 0) - (this.sidebarInline ? this.sidebarW : 0)))
  /** the changes panel's list; its diff shrinks first */
  readonly listW = $derived.by(() => {
    const both = this.panelW - EDGE
    if (!this.diff) return both
    const list = both - Math.max(this.least('diff'), both - this.want('changes'))
    // Over the conversation in a window too narrow for the two, the list keeps its least.
    return Math.max(list, Math.min(this.least('changes'), both))
  })
  readonly diffW = $derived.by(() => (this.diff ? this.panelW - EDGE - this.listW : this.want('diff')))

  constructor(private readonly d: RoomDeps) {
    // A tab or a conversation picked from the sidebar over the conversation closes it.
    $effect(() => {
      void this.d.screen()
      untrack(() => this.closeSidebar())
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
    // Another panel, or a diff that opens or closes, ends a drag: its border is no longer the same.
    // A diff that opens makes room as a panel just opened, in one go: the panel never leaves the page.
    $effect(() => {
      const side = this.d.side()
      const diff = this.d.diff()
      untrack(() => {
        this.cancel()
        if (diff === this.diff) return
        const inline = side === 'changes' && this.panelInline
        this.diff = diff
        if (diff && inline && !this.panelInline) this.makeRoom()
      })
    })
  }

  /** the window, without limit until measured */
  private get across() {
    return this.width || Infinity
  }

  private fits(used: number): boolean {
    return this.across - used >= Room.MIN_CENTER
  }

  /** The parts of the panel on show, summed by `of`. */
  private ofPanel(of: (p: Part) => number): number {
    const side = this.d.side()
    if (!side) return 0
    if (side !== 'changes') return of(side)
    return EDGE + of('changes') + (this.diff ? of('diff') : 0)
  }

  private want(p: Part): number {
    return this.chosen[p] ?? SIZES[p].usual(this.width)
  }

  /** How far a part may shrink: to its minimum once the user dragged it, or the other part of its panel. */
  private least(p: Part): number {
    const set = (q: Part) => q in this.chosen || q in this.eased
    const dragged = p === 'changes' || p === 'diff' ? set('changes') || (this.diff && set('diff')) : set(p)
    return dragged ? SIZES[p].min : SIZES[p].usual(this.width)
  }

  /**
   * What fits beside the conversation: a panel shrunk if need be, the sidebar
   * only with no panel. What stepped aside, or shows over the conversation,
   * comes back beside it at its whole width.
   */
  private arrange(): Beside {
    const { panelWant, panelLeast } = this
    const whole = this.want('sidebar')
    const wanted = this.sidebarOpen && (!this.sidebarYield || this.fits(whole + panelWant))
    const left = wanted ? whole : 0
    const panel = !!this.d.side() && this.fits(left + (this.panelOverlay ? panelWant : panelLeast))
    return { panel, sidebar: wanted && (panel || this.fits(this.sidebarOverlay ? whole : this.least('sidebar'))) }
  }

  /** Shows a panel the user asked for: the sidebar steps aside if that makes room, else it shows over the conversation. */
  openPanel(p: SidePanel) {
    const active = this.d.active()
    if (!active) return
    this.cancel()
    active.side = p
    this.diff = this.d.diff()
    this.makeRoom()
  }

  private makeRoom() {
    const w = this.panelLeast
    this.panelOverlay = false
    if (this.fits((this.sidebarOpen ? this.want('sidebar') : 0) + w)) return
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
    this.cancel()
    this.sidebarOpen = true
    this.sidebarYield = false
    if (!this.fits(this.least('sidebar'))) this.sidebarOverlay = true
  }

  /** The sidebar over the conversation goes away. Where it could squeeze in beside it, it waits for its whole width instead. */
  closeSidebar() {
    if (!this.sidebarOverlay) return
    this.cancel()
    this.sidebarOverlay = false
    if (this.sidebarInline) this.sidebarYield = true
  }

  toggleSidebar() {
    this.cancel()
    if (this.sidebarShown) {
      this.sidebarOpen = false
      this.sidebarOverlay = false
    } else this.showSidebar()
  }

  /** The part whose width a border sets: the outer one of the changes panel, its diff's while one is open. */
  private partOf(b: Border): Part {
    if (b === 'sidebar') return 'sidebar'
    if (b === 'list') return 'changes'
    const side = this.d.side() ?? 'subagents'
    return side === 'changes' && this.diff ? 'diff' : side
  }

  private widthOf(b: Border): number {
    if (b === 'sidebar') return this.sidebarW
    if (b === 'list') return this.listW
    if (this.d.side() !== 'changes') return this.panelW
    return this.diff ? this.diffW : this.listW
  }

  /** A border's width now and the limits it can be moved within: beside the conversation, up to what leaves it MIN_CENTER. */
  limits(b: Border): { now: number; min: number; max: number } {
    const now = this.widthOf(b)
    const drag = this.held
    if (drag?.border === b) return { now, min: drag.min, max: drag.max }
    let { min, max } = SIZES[this.partOf(b)]
    if (b === 'list') {
      const both = this.listW + this.diffW
      min = Math.max(min, both - SIZES.diff.max)
      max = Math.min(max, both - SIZES.diff.min)
    } else if (b === 'sidebar') {
      const panel = this.panelInline ? this.panelW : 0
      max = Math.min(max, this.across - (this.sidebarInline ? Room.MIN_CENTER + panel : 0))
    } else {
      const rest = this.panelW - now
      max = Math.min(max, this.across - rest - (this.panelInline ? Room.MIN_CENTER : 0) - (this.sidebarInline ? this.sidebarW : 0))
    }
    // A width the window cut shorter than its minimum is its own limit.
    return { now, min: Math.min(min, now), max: Math.max(max, now) }
  }

  /** The border being dragged, if any. */
  get dragging(): Border | null {
    return this.held?.border ?? null
  }

  /** A border is grabbed: drag() moves it, then drop() keeps the width or cancel() takes it back. */
  grab(border: Border) {
    this.cancel()
    const { now, min, max } = this.limits(border)
    this.held = { border, part: this.partOf(border), from: now, min, max, before: this.chosen, both: this.want('changes') + this.want('diff'), beside: this.beside }
  }

  /** The width under the pointer: the border stops at its limits. */
  drag(width: number) {
    const d = this.held
    if (!d) return
    const to = clamp(Math.round(width), Math.ceil(d.min), Math.floor(d.max))
    // Where it was: a width the window cut short stays as chosen.
    if (Math.abs(to - d.from) < 1) this.chosen = d.before
    else if (d.border === 'list') this.chosen = { ...d.before, changes: to, diff: within('diff', d.both - to) }
    else this.chosen = { ...d.before, [d.part]: to }
  }

  drop() {
    const d = this.held
    if (!d) return
    this.held = null
    this.save(d.before)
  }

  cancel() {
    if (!this.held) return
    this.chosen = this.held.before
    this.held = null
  }

  /** Moves a border at once, as the keyboard does. */
  move(border: Border, width: number) {
    this.grab(border)
    this.drag(width)
    this.drop()
  }

  /**
   * Puts a border back to its usual width, as far as there is room: nothing
   * hides for it. The one of the list keeps the two together as wide.
   */
  reset(border: Border) {
    this.cancel()
    const before = this.chosen
    const part = this.partOf(border)
    if (!(part in before)) return
    const { sidebar, panel } = this.beside
    const both = this.want('changes') + this.want('diff')
    const usual = SIZES[part].usual(this.width)
    const { [part]: _, ...rest } = before
    if (border === 'list') this.chosen = { ...rest, diff: within('diff', both - usual) }
    else if (border === 'sidebar' && sidebar && panel && !this.fits(usual + this.panelLeast)) {
      this.chosen = { ...rest, sidebar: Math.floor(this.across - Room.MIN_CENTER - this.panelLeast) }
    } else this.chosen = rest
    const now = this.arrange()
    if ((sidebar && !now.sidebar) || (panel && !now.panel)) this.eased = { ...this.eased, [part]: true }
    this.save(before)
  }

  private save(before: Widths) {
    for (const p of Object.keys(SIZES) as Part[]) if (this.chosen[p] !== before[p]) saveWidth(p, this.chosen[p])
  }
}
