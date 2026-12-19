import { untrack } from 'svelte'
import { call, errorText, svc, type DroppedFile, type SavedTab } from './bridge'
import { t } from './i18n.svelte'
import { addMark, addNote, applyEvent, fromHistory, insertMarks, markKind, MARKER, newTranscript, settle, isBtwInject, type ContextMark, type Transcript } from './transcript'
import { bytes, contentText, truncate } from './format'
import { mentionText, type ModelChip } from './modelMentions'
import { subagentsFromHistory } from './subagents'
import { dataUrl, fromContent, prepareImage, promptParams, type Attachment, type ImageContent } from './images'
import { MAX_INLINE_BYTES, MAX_MENTION_BYTES, readTextFile, type FileAttachment } from './files'
import { SessionTree, type Entry } from './branches'
import { AttentionTracker, type AttentionEvent, type AttentionKind } from './attention'
import { closed, phasesFrom, snapshot, todoFrame, type TodoPhase } from './todos'
import { READ_ONLY_TOOLS, changedSince, repoPaths, touchedPaths, writtenBetween, type ChangeList, type ChangedFile } from './changes'
import { toolSummary } from './tools'
import { modesOf, parseContextReport, type ContextReport } from './context'
import { parseResetList, parseUsageReport, usageLimitOf, type ResetAccount, type UsageLimitState, type UsageReport } from './usage'
import { goalFrom, goalChange, type GoalMark, type GoalState } from './goal'
import { btwFrame, runningTopic, topicsFrom, withTopic, type BtwTopic } from './btw'
import { approvalFrom, effectiveMode, type Approval, type ApprovalMode } from './approval'
import { approvalTarget, type ApprovalTarget } from './permission'
import type { Msg } from './transcript'

/** What a refused file's reason says. */
const REFUSALS: Record<string, 'composer.file.binary' | 'composer.file.network' | 'composer.file.tooLarge'> = {
  binary: 'composer.file.binary',
  network: 'composer.file.network',
  tooLarge: 'composer.file.tooLarge',
}

/** abort_and_restore_queue's result: the queued input taken back. */
interface RestoredQueue {
  steering?: { text?: string; images?: ImageContent[] }[]
  followUp?: { text?: string; images?: ImageContent[] }[]
  imagesDropped?: boolean
}

/** remove_queued_message's result. */
interface RemovedQueued {
  removed?: boolean
  images?: ImageContent[]
  imagesDropped?: boolean
}

/** The panels beside a tab's conversation. */
export type SidePanel = 'subagents' | 'changes' | 'btw' | 'usage'

/** What closing a tab would lose: a reply in progress, running subagents, a pending request, queued messages, an unsent draft. */
export type CloseRisk = 'reply' | 'subagents' | 'request' | 'queue' | 'draft'

/** Where the user was in a tab: restored when it shows again. */
export interface TabView {
  /** the message at the top of the conversation's view, and how far its top sits above the view's */
  top: { key: string; offset: number } | null
  /** the view followed the end of the conversation */
  following: boolean
  /** the open Ctrl+F bar: its query, the match on show, and whether its field had the focus */
  search: { query: string; key?: string; index?: number; focused?: boolean } | null
  /** the last search request (tab.find) the bar opened for */
  findSeq: number
  changesFile: string | null
  btwTopic: string | null
  composerFocused: boolean
}

/**
 * Why omp starts again on the tab's session once nothing runs: a login or
 * logout changed its profile's credentials, or omp was updated to version.
 */
export type ReloadReason = { kind: 'credentials' } | { kind: 'update'; version: string }

/** /usage as the usage panel shows it: the report, the resets it can spend, and when it came. */
export interface UsageView {
  report: UsageReport
  /** the accounts /usage reset lists, when the report mentions saved resets */
  resets: ResetAccount[] | null
  /** when the text came: omp's "resets in 2h" counts from here */
  at: number
}

export interface UiRequest {
  id: string
  method: string
  [k: string]: any
}

export interface Subagent {
  id: string
  agent: string
  index: number
  status: string
  description?: string
  task?: string
  assignment?: string
  parentToolCallId?: string
  sessionFile?: string
  progress?: any
  detached?: boolean
  /** rebuilt from a saved conversation; omp in this tab never ran it */
  fromHistory?: boolean
  transcript: Transcript
  startedAt: number
  endedAt?: number
}

export interface Toast {
  id: number
  level: string
  text: string
  url?: string
  /** a button that recovers what the toast is about */
  action?: { label: string; run: () => void }
}

let toastSeq = 0

/** A query to show in a conversation, at the message with that role and timestamp. */
export interface FindRequest {
  query: string
  role: string
  timestamp: number
  /** tells one request from the next, for the same query too */
  seq: number
}

/** How long a todo list stays after its last task closed (the TUI's tasks.todoClearDelay). */
export const TODO_HIDE_MS = 60_000

/**
 * Where a conversation stands: a request waits for you; omp stopped or the
 * turn failed; it runs; messages wait their turn; it finished and you have
 * not looked yet; or nothing goes on.
 */
export type TabPhase = 'needsYou' | 'failed' | 'running' | 'queued' | 'done' | 'idle'

/** A pending request as the user left it: what to put back when it shows again. */
export interface RequestDraft {
  /** the text of an input or editor */
  value?: string
  /** the choices and "Other" text of each ask question, by question id */
  answers?: Record<string, { selected: string[]; custom: string }>
  /** a form's fields in document order: value, and checked for radios and checkboxes */
  fields?: { value: string; checked: boolean; selected?: boolean[] }[]
  /** scroll offsets inside the request, by element path (see Dialogs) */
  scroll: Record<string, number>
  /** the focused element by path ('' is the request itself), and the caret in a text field */
  focus?: { at: string; start: number | null; end: number | null }
  /** whether the focus was in the request when it was last left */
  focused: boolean
  /** it showed already: its defaults were applied, it comes back as left */
  shown: boolean
}

export class TabState {
  id: string
  cwd: string
  state = $state<any>({})
  stats = $state<any>(null)
  transcript = $state<Transcript>(newTranscript())
  busy = $state(false)
  /** the main agent loop runs: between agent_start and agent_end */
  looping = $state(false)
  queue = $state<{ steering: string[]; followUp: string[] }>({ steering: [], followUp: [] })
  ui = $state<UiRequest[]>([])
  /** bumped to have the pending request take the focus */
  requestReach = $state(0)
  /** What was done so far in each pending request, by its id: kept in memory while it waits
      (across tab switches), dropped once it is answered, cancelled or expires. Never saved. */
  requestDrafts = new Map<string, RequestDraft>()
  statuses = $state<Record<string, string>>({})
  toasts = $state<Toast[]>([])
  subagents = $state<Record<string, Subagent>>({})
  commands = $state<any[]>([])
  closed = $state<string | null>(null)
  /** omp stopped and a restart is under way; reason is empty for a manual one */
  restarting = $state<{ attempt: number; max: number; reason: string } | null>(null)
  /** a reply was running when omp stopped: the restart note says it was lost */
  private lostReply = false
  activity = $state<string>('')
  /** set by the composer to receive set_editor_text; replaces the draft */
  editorText = $state<string | null>(null)
  /** queued input taken back (abort, removed chip); the composer appends it to the draft */
  restoredText = $state<string | null>(null)
  /** images attached to the next message */
  attachments = $state<Attachment[]>([])
  /** text files attached to the next message */
  files = $state<FileAttachment[]>([])
  /** the composer's unsent text and its ^ model chips, kept while another tab shows */
  draft: { text: string; chips: ModelChip[] } = { text: '', chips: [] }
  /** messages sent from this tab's composer, newest first, for ↑ to bring back */
  sent: { text: string; chips: ModelChip[] }[] = []
  loading = $state(false)
  /** a search across conversations opened this one: Ctrl+F shows the query at that message */
  find = $state<FindRequest | null>(null)
  /** the session's entries (every branch) and its leaf, for edits, retries and branch switches */
  entries = $state.raw<Entry[]>([])
  leafId = $state('')
  tree = $derived(new SessionTree(this.entries, this.leafId))
  /** a move in the tree runs (navigate_tree, fork); summarizing: it summarizes the branch left */
  moving = $state<'' | 'moving' | 'summarizing'>('')
  private entryLoad: Promise<void> = Promise.resolve()
  /** a context action (compact, shake, handoff, clear) runs: the context menu waits for it */
  contextRunning = $state(false)
  /** /context's breakdown of the window, last read; the context menu shows it */
  contextReport = $state.raw<ContextReport | null>(null)
  /**
   * Commands sent for their output (/context, /usage), oldest first: omp
   * runs typed input in order, so each command_output goes to the oldest,
   * not to the chat.
   */
  private outputs: ((text: string) => void)[] = []
  /** /usage, last read; the usage panel shows it */
  usage = $state.raw<UsageView | null>(null)
  /** /usage is being read */
  usageLoading = $state(false)
  /** what the last /usage reset said */
  usageNotice = $state('')
  /** the login provider the usage panel scrolls to, from Settings > Accounts */
  usageFocus = $state<{ id: string; name: string } | null>(null)
  /**
   * The context action in progress, from the menu or a typed command, until
   * its command_output: its kind, mode and context tokens before, and whether
   * it changed the context (a compaction result or a shake's marker came).
   */
  private ctxOp: { kind: ContextMark['kind']; mode?: string; before?: number; ok: boolean } | null = null
  /** what this tab has for you that you have not looked at yet: the sidebar mark */
  attention = $state<AttentionKind | null>(null)
  /** called with each event that needs you; the app decides where it shows */
  onAttention: (e: AttentionEvent) => void = () => {}
  private tracker = new AttentionTracker()
  /** the agent's todo list, as omp keeps it on the session branch */
  todos = $state.raw<TodoPhase[]>([])
  /** the list is done with: every task closed when the tab loaded, or for a while since */
  todoHidden = $state(false)
  /** the todo panel shows one line */
  todoCollapsed = $state(false)
  /** omp's goal for the session, null without one */
  goal = $state.raw<GoalState | null>(null)
  /** a goal command (create, pause, resume, drop) is on its way */
  goalBusy = $state(false)
  /** a completed goal's divider: it goes in when the goal's last turn ends, where omp records it */
  private goalDone: GoalMark | null = null
  /** the session's side questions (/btw), newest topic first */
  btw = $state.raw<BtwTopic[]>([])
  /** the session btw was read for: another one has its own */
  private btwSession = ''
  /** a side panel the tab asks to show, as /btw and the context menu do; App takes it */
  sideRequest = $state<SidePanel | null>(null)
  /** the tool approval mode */
  approval = $state.raw<Approval>({ profile: null, own: null })
  /** omp has to start again once the tab is free, and why; null when it need not */
  reloadWanted = $state.raw<ReloadReason | null>(null)
  /** why omp is starting again at the tab's request: the restart note says so */
  private reloading: ReloadReason | null = null
  /** the tab's own mode a restart is bringing in, '' going back to the profile's; null for no change */
  private approvalChange: ApprovalMode | '' | null = null
  private cancelTodoHide = () => {}
  /** what changed in the tab's git repository; null until first read */
  changes = $state.raw<ChangeList | null>(null)
  /** the changes panel lists only files the agent's tools name or changed while they ran */
  changesTouchedOnly = $state(false)
  /** with the filter on, the files changed during a reply outside any tool show apart */
  changesShowDuring = $state(false)
  /** and the list's patch copies them too: the user chose it */
  changesCopyDuring = $state(false)
  private changesTimer: ReturnType<typeof setTimeout> | undefined
  /** the pending read follows the agent's work: what changed since the last read is its */
  private changesByAgent = false
  /** numbers the reads, so an older one finishing late is dropped */
  private changesSeq = 0
  /**
   * The windows in which a file that changes is put down to a tool: each run
   * of a tool that may write, the main agent's or a subagent's, by call id.
   * from: the read started just before it began; to: the last read started
   * before it ended, null while it runs; at: when it began. A window goes
   * once a read started after its end is applied.
   */
  private toolWindows = new Map<string, { label: string; from: number; to: number | null; at: number }>()
  /**
   * Repository paths that changed while one of the agent's tools ran, found by
   * comparing reads: what its shell commands and scripts wrote, which no tool
   * call names. Each with what ran. The author is still a guess: a file the
   * user saved meanwhile lands here too. Kept for the tab's life only.
   */
  toolWritten = $state.raw<ReadonlyMap<string, string>>(new Map())
  /** Repository paths that changed during a reply while none of the agent's tools ran: likely not its. */
  replyWritten = $state.raw<ReadonlySet<string>>(new Set())

  /** Repository paths of the files this conversation's edits and writes changed, subagents' included. */
  touched = $derived.by(() => {
    const abs = touchedPaths([this.transcript, ...Object.values(this.subagents).map((s) => s.transcript)], this.cwd)
    return this.changes?.repo ? repoPaths(abs, this.changes, this.cwd) : abs
  })

  /** The changed files the panel lists: with the filter on, those a tool call names or that changed while a tool ran. */
  get shownChanges(): ChangedFile[] {
    const files = this.changes?.files ?? []
    return this.changesTouchedOnly ? files.filter((f) => this.touched.has(f.path) || this.toolWritten.has(f.path)) : files
  }

  /** With the filter on, the files it leaves out that changed during a reply, outside any tool. */
  get duringChanges(): ChangedFile[] {
    if (!this.changesTouchedOnly) return []
    return (this.changes?.files ?? []).filter((f) => this.replyWritten.has(f.path) && !this.touched.has(f.path) && !this.toolWritten.has(f.path))
  }

  /** the omp profile the tab runs, "" for the default */
  profile: string
  /** the side panel the tab shows, null for none */
  side = $state<SidePanel | null>(null)
  /** the subagent the Subagents panel shows */
  selectedSub = $state<string | null>(null)
  /** where the user was in this tab, kept while another one shows (memory only) */
  view: TabView = { top: null, following: true, search: null, findSeq: 0, changesFile: null, btwTopic: null, composerFocused: true }
  /** a tab reopened at start whose omp has not started yet: it starts when the tab first shows */
  dormant = $state.raw<SavedTab | null>(null)

  constructor(id: string, cwd: string, state: any, profile = '') {
    this.id = id
    this.cwd = cwd
    this.state = state ?? {}
    this.profile = profile
    this.setTodos(phasesFrom(this.state.todoPhases), false)
    this.goal = goalFrom(this.state.goal)
  }

  get title(): string {
    if (this.dormant) return this.dormant.title || t('tab.newConversation')
    if (this.state?.sessionName) return this.state.sessionName
    const first = this.transcript.messages.find((m) => m.role === 'user' || isBtwInject(m))
    if (first) return truncate(mentionText(contentText(first.content), first.mentions).split('\n')[0], 48)
    // A conversation that is all goal turns: its objective.
    const mark = this.transcript.messages.find((m) => m.mark?.kind === 'goal')?.mark
    const objective = this.goal?.goal.objective ?? (mark?.kind === 'goal' ? mark.objective : '')
    if (objective) return truncate(objective.split('\n')[0], 48)
    return t('tab.newConversation')
  }

  /** Whether the model takes images. Without the model's input list, omp decides. */
  get imagesAllowed(): boolean {
    const input = this.state?.model?.input
    return !Array.isArray(input) || input.includes('image')
  }

  /**
   * Adds files the page holds (pasted, or dropped where the webview hands
   * the files over): images shrunk, other files read as text, inside the
   * message, as their paths are unknown.
   */
  async attach(files: Blob[]) {
    const images = files.filter((f) => f.type.startsWith('image/'))
    const others = files.filter((f) => !f.type.startsWith('image/'))
    await this.attachImages(images)
    for (const r of await Promise.all(others.map((f) => readTextFile(f as File)))) {
      if (r.ok) this.files.push(r.file)
      else this.refuse(r.name, r.reason, r.size, true)
    }
  }

  /** Adds files the Go side read (dropped, picked, pasted from a file manager): images, and text files by path. */
  async attachDropped(files: DroppedFile[]) {
    const images: File[] = []
    for (const f of files) {
      if (f.error && f.kind === 'image') this.toast('error', t(f.error === 'tooLarge' ? 'composer.imageTooLarge' : 'composer.imageUnreadable', { name: f.name }))
      else if (f.error) this.refuse(f.name, f.error, f.size, false)
      else if (f.kind === 'image') images.push(new File([await (await fetch(dataUrl(f))).blob()], f.name, { type: f.mimeType }))
      else this.files.push({ name: f.name, size: f.size, path: f.path })
    }
    await this.attachImages(images)
  }

  /** Shrinks images and adds them to the draft. */
  private async attachImages(files: Blob[]) {
    if (!files.length) return
    if (!this.imagesAllowed) {
      this.toast('error', t('composer.imagesUnsupported'))
      return
    }
    for (const r of await Promise.all(files.map((f) => prepareImage(f)))) {
      if (r.ok) this.attachments.push(r.attachment)
      else this.toast('error', t(r.reason === 'tooLarge' ? 'composer.imageTooLarge' : 'composer.imageUnreadable', { name: r.name || '—' }))
    }
  }

  /** Says why a file was not attached; inline: it was to go inside the message, which takes less. */
  private refuse(name: string, reason: string, size: number, inline: boolean) {
    const key = inline && reason === 'tooLarge' ? 'composer.file.tooLargeInline' : (REFUSALS[reason] ?? 'composer.file.unreadable')
    this.toast('error', t(key, { name, size: bytes(size), limit: bytes(inline ? MAX_INLINE_BYTES : MAX_MENTION_BYTES) }))
  }

  get subagentList(): Subagent[] {
    return Object.values(this.subagents).sort((a, b) => b.startedAt - a.startedAt || a.index - b.index)
  }

  /** The call an approval request is about; null when it is not one or the call is unknown. */
  approvalTargetOf(req: UiRequest): ApprovalTarget | null {
    return approvalTarget(req, this.transcript, this.subagentList)
  }

  /** The ids of the calls the approval requests in the queue wait on. */
  get awaitingApproval(): Set<string> {
    const ids = new Set<string>()
    for (const req of this.ui) {
      const target = this.approvalTargetOf(req)
      if (target) ids.add(target.run.id)
    }
    return ids
  }

  get runningSubagents(): number {
    return Object.values(this.subagents).filter((s) => s.status === 'started' || s.status === 'running').length
  }

  /** What closing this tab would lose, asked about before it closes. */
  get closeRisks(): CloseRisk[] {
    const risks: CloseRisk[] = []
    if (this.busy) risks.push('reply')
    if (this.runningSubagents > 0) risks.push('subagents')
    if (this.ui.length) risks.push('request')
    if (this.queue.steering.length || this.queue.followUp.length) risks.push('queue')
    if (this.draft.text.trim() || this.draft.chips.length || this.attachments.length || this.files.length) risks.push('draft')
    return risks
  }

  /** Something still works for this tab: the agent, or subagents an abort left running. */
  get working(): boolean {
    return this.busy || this.runningSubagents > 0
  }

  /**
   * Where the conversation stands, the one state the tab, its sidebar row,
   * the header and the composer show: a pending request first, as only you
   * can move it on; subagents still running then show apart, as a count.
   */
  get phase(): TabPhase {
    if (this.ui.length) return 'needsYou'
    if (this.closed || this.attention === 'error') return 'failed'
    if (this.working || this.restarting) return 'running'
    if (this.queue.steering.length || this.queue.followUp.length) return 'queued'
    if (this.attention === 'done') return 'done'
    return 'idle'
  }

  /** Asks the pending request to take the focus: a call's card points to it this way. */
  reachRequest() {
    this.requestReach++
  }

  /** Subagents run with nobody to stop them: after an abort, or while the agent waits for them. */
  get canCancelSubagents(): boolean {
    return this.runningSubagents > 0 && !this.looping
  }

  /** The composer is closed: omp stopped, or is restarting. */
  get blocked(): boolean {
    return !!this.closed || !!this.restarting
  }

  /** Nothing runs or waits for an answer: omp can start again without losing anything. */
  get free(): boolean {
    return !this.dormant && !this.blocked && !this.working && !this.loading && !this.moving && !this.contextRunning && !this.goalBusy && !this.btwRunning && this.ui.length === 0
  }

  /** Starts omp again on the session, for what reloadWanted says. */
  async reloadNow() {
    const reason = this.reloadWanted
    this.reloadWanted = null
    this.reloading = reason
    try {
      await svc.ReloadTab(this.id)
    } catch (e) {
      this.reloading = null
      this.toast('error', t(reason?.kind === 'update' ? 'update.reloadFailed' : 'accounts.reloadFailed', { error: errorText(e) }))
    }
  }

  async loadHistory() {
    this.loading = true
    const entries = this.loadEntries(true)
    try {
      const msgs = (await svc.Messages(this.id)) as any[]
      this.transcript = fromHistory(msgs ?? [])
      const list = (await call(this.id, 'get_subagents')) as any
      for (const s of list?.subagents ?? list ?? []) this.upsertSubagent(s)
      for (const h of subagentsFromHistory(msgs ?? [])) {
        if (this.subagents[h.id]) continue
        const { durationMs, cost, model, thinking, startedAt, ...rest } = h
        this.subagents[h.id] = {
          ...rest,
          fromHistory: true,
          transcript: newTranscript(),
          startedAt,
          endedAt: durationMs != null ? startedAt + durationMs : undefined,
          // The fields the live progress has for them.
          progress: { durationMs, cost, resolvedModel: model, resolvedThinkingLevel: thinking },
        }
      }
    } catch (e) {
      this.toast('error', t('tab.historyFailed', { error: errorText(e) }))
    } finally {
      this.loading = false
    }
    // Shakes and goal changes are in the entries only: their dividers go after
    // the messages they followed.
    await entries
    const marks = this.tree.marksAfter()
    if (marks.size) {
      insertMarks(
        this.transcript,
        (m) => {
          const id = this.tree.entryOf(m)
          return id ? marks.get(id) : undefined
        },
        marks.get(''),
      )
    }
    void this.refresh(true)
  }

  /** Reads the session's entries: the new ones since the last read, or all of them. */
  loadEntries(all = false): Promise<void> {
    this.entryLoad = this.entryLoad.then(async () => {
      let since = all ? '' : (this.entries.at(-1)?.id ?? '')
      for (;;) {
        try {
          const r = await svc.Entries(this.id, since)
          this.entries = since ? [...this.entries, ...(r?.entries ?? [])] : (r?.entries ?? [])
          this.leafId = r?.leafId ?? ''
          return
        } catch (e) {
          // Another session took the tab's place (new or switched session): read it whole.
          if (!since || failureCode(e) !== 'unknown_since') return
          since = ''
        }
      }
    })
    return this.entryLoad
  }

  /** Why the conversation's branches cannot be moved now, or null. */
  get branchBlock(): string | null {
    if (this.blocked) return t('branch.closed')
    if (this.moving) return t('branch.moving')
    if (this.working || this.loading) return t('branch.busy')
    if (this.ui.length) return t('branch.waiting')
    return null
  }

  /**
   * Moves the session's leaf to entryId, as omp's /tree does: a prompt rewinds past
   * itself and comes back as editorText; the path left stays as a branch. Then the
   * conversation reloads as on reopen. Null when the move did not happen.
   */
  async navigate(entryId: string, summarize = false): Promise<{ editorText?: string } | null> {
    const block = this.branchBlock
    if (block) {
      this.toast('warning', block)
      return null
    }
    this.moving = summarize ? 'summarizing' : 'moving'
    try {
      const r = (await call(this.id, 'navigate_tree', { entryId, summarize })) as any
      if (r?.cancelled) return null
      await this.reload()
      return { editorText: r?.editorText }
    } catch (e) {
      this.toast('error', branchError(e))
      return null
    } finally {
      this.moving = ''
    }
  }

  /** Stops the summary of a navigation with summarize; nothing moves. */
  async abortSummary() {
    await this.command('abort_branch_summary')
  }

  private async reload() {
    this.subagents = {}
    await this.loadHistory()
    await this.entryLoad
  }

  /** The images a message was sent with, to send or edit it again. */
  private imagesOf(msg: Msg): Attachment[] {
    return Array.isArray(msg.content) ? fromContent(msg.content.filter((b: any) => b?.type === 'image')) : []
  }

  /** Edit: back to before a prompt, with its text and images in the composer. */
  async edit(msg: Msg) {
    const id = this.tree.entryOf(msg)
    if (!id) return
    const images = this.imagesOf(msg)
    const r = await this.navigate(id)
    if (!r) return
    this.editorText = r.editorText ?? contentText(msg.content)
    this.attachments = images
  }

  /** Retry: back to before a prompt and send it again, as a new branch. */
  async retry(msg: Msg) {
    const id = this.tree.entryOf(msg)
    if (!id) return
    const images = this.imagesOf(msg)
    const r = await this.navigate(id)
    if (r) await this.send(r.editorText ?? contentText(msg.content), 'prompt', images)
  }

  /** Shows another branch at a prompt: its newest point becomes the leaf. */
  async switchBranch(promptId: string) {
    const r = await this.navigate(this.tree.branchLeaf(promptId))
    // A branch whose prompt was never answered ends at the prompt, which comes back to the composer.
    if (r?.editorText != null) this.editorText = r.editorText
  }

  /**
   * Copies the conversation up to entryId into a new session file and returns
   * it, for a new tab. omp moves the process onto the copy; the tab goes back
   * to its own session, on the branch it was on.
   */
  async forkAt(entryId: string): Promise<string | null> {
    const block = this.branchBlock
    if (block) {
      this.toast('warning', block)
      return null
    }
    const own = this.state?.sessionFile
    const leaf = this.leafId
    this.moving = 'moving'
    try {
      const r = (await call(this.id, 'fork', { entryId })) as any
      if (r?.cancelled) return null
      const copy = ((await call(this.id, 'get_state')) as any)?.sessionFile ?? null
      if (own && copy !== own) {
        await call(this.id, 'switch_session', { sessionPath: own })
        // Reloaded, the session sits on its newest entry: back to the branch the tab was on.
        const now = ((await call(this.id, 'get_tree')) as any)?.leafId
        if (leaf && now !== leaf) await call(this.id, 'navigate_tree', { entryId: leaf })
      }
      await this.reload()
      return copy
    } catch (e) {
      this.toast('error', branchError(e))
      void this.reload()
      return null
    } finally {
      this.moving = ''
    }
  }

  /** Reads omp's state; load: after opening, a branch move or a restart, not a change seen live. */
  async refresh(load = false) {
    try {
      this.state = await call(this.id, 'get_state')
      this.queue = {
        steering: this.state?.queuedMessages?.steering ?? [],
        followUp: this.state?.queuedMessages?.followUp ?? [],
      }
      this.busy = !!this.state?.isStreaming || this.state?.isSettled === false
      this.setTodos(phasesFrom(this.state?.todoPhases), !load)
      this.setGoal(goalFrom(this.state?.goal), false)
      // A new session (opened, reopened, started anew) has its own side questions.
      const session = this.state?.sessionId ?? ''
      if (session !== this.btwSession) {
        this.btwSession = session
        void this.loadBtw()
      }
    } catch {
      /* tab may be closing */
    }
    try {
      this.stats = await call(this.id, 'get_session_stats')
    } catch {
      /* optional */
    }
  }

  /**
   * Shows a todo list. A list with every task closed hides at once when it
   * comes with a load, and a minute after it closed when seen live, as the
   * TUI does; a list with work left always shows.
   */
  private setTodos(phases: TodoPhase[], live: boolean) {
    const changed = snapshot(phases) !== snapshot(this.todos)
    if (!changed && (live || !closed(phases))) return
    this.todos = phases
    this.cancelTodoHide()
    if (!phases.length || !closed(phases)) this.todoHidden = false
    else if (!live) this.todoHidden = true
    else {
      this.todoHidden = false
      const timer = setTimeout(() => (this.todoHidden = true), TODO_HIDE_MS)
      this.cancelTodoHide = () => clearTimeout(timer)
    }
  }

  /** omp cleared a finished list: hide it now. */
  private hideClosedTodos() {
    if (!this.todos.length || !closed(this.todos)) return
    this.cancelTodoHide()
    this.todoHidden = true
  }

  /**
   * Takes omp's goal state. Seen live, a change leaves its divider (a
   * completion's waits for the turn to end); a dropped goal is gone.
   */
  private setGoal(next: GoalState | null, live: boolean) {
    const mark = live ? goalChange(this.goal, next) : null
    if (mark?.status === 'complete') this.goalDone = mark
    else if (mark) addMark(this.transcript, mark)
    this.goal = next?.goal.status === 'dropped' ? null : next
  }

  /** Why a goal cannot be set now, or null. */
  get goalBlock(): string | null {
    if (this.blocked) return t('goal.closed')
    if (this.goal) return t('goal.exists')
    if (this.tree.mode === 'plan') return t('goal.plan')
    return null
  }

  /** Sets a goal: the agent starts on it at once, or after the reply in progress. */
  async createGoal(objective: string, tokenBudget?: number): Promise<boolean> {
    if (this.goalBlock || !objective.trim()) return false
    return this.goalCommand({ op: 'create', objective: objective.trim(), ...(tokenBudget ? { token_budget: tokenBudget } : {}) })
  }

  /**
   * Runs omp's goal command. Its answer may come before or after the
   * goal_updated it caused; a drop's (no goal) is left to that frame, which
   * carries the dropped goal for the divider.
   */
  async goalCommand(params: { op: 'create' | 'pause' | 'resume' | 'drop'; objective?: string; token_budget?: number }): Promise<boolean> {
    if (this.blocked) return false
    this.goalBusy = true
    try {
      const r = (await call(this.id, 'goal', params)) as { state?: unknown } | null
      const next = goalFrom(r?.state)
      if (next) this.setGoal(next, true)
      return true
    } catch (e) {
      this.toast('error', t('goal.failed', { error: errorText(e) }))
      return false
    } finally {
      this.goalBusy = false
    }
  }

  /** The side question running, if any: omp runs one at a time. */
  get btwRunning(): BtwTopic | undefined {
    return runningTopic(this.btw)
  }

  /** Reads the session's side questions, the TUI's included. */
  async loadBtw() {
    try {
      const r = (await call(this.id, 'get_btw_history')) as { records?: unknown } | null
      this.btw = topicsFrom(r?.records)
    } catch {
      /* an older omp, or the tab is closing */
    }
  }

  /**
   * Asks a side question: in a new topic, or a follow-up in topic. It runs
   * beside a reply in progress and never enters the conversation. inject
   * asks the model for a prompt for the main conversation too. Returns the
   * topic it runs in.
   */
  async askBtw(question: string, topic?: string, inject = false): Promise<string | null> {
    if (this.blocked || !question.trim()) return null
    if (this.btwRunning) {
      this.toast('warning', t('btw.busy'))
      return null
    }
    try {
      const r = (await call(this.id, 'btw', { question: question.trim(), ...(topic ? { recordId: topic } : {}), ...(inject ? { inject: true } : {}) })) as { record?: unknown } | null
      const rec = topicsFrom([r?.record])[0]
      if (!rec) return null
      // Its frames may have come first and brought the answer further: keep that copy.
      const have = this.btw.find((x) => x.id === rec.id)
      const ahead = have && (have.followUps?.length ?? 0) >= (rec.followUps?.length ?? 0) && have.updatedAt >= rec.updatedAt
      if (!ahead) this.btw = withTopic(this.btw, rec)
      return rec.id
    } catch (e) {
      this.toast('error', t('btw.failed', { error: errorText(e) }))
      return null
    }
  }

  /** Stops the side question running. */
  async cancelBtw() {
    const r = this.btwRunning
    if (!r) return
    try {
      await call(this.id, 'btw_cancel', { recordId: r.id })
    } catch (e) {
      this.toast('error', t('btw.failed', { error: errorText(e) }))
    }
  }

  /** The mode the tab runs with; null when omp could not say. */
  get approvalMode(): ApprovalMode | null {
    return effectiveMode(this.approval)
  }

  /** Reads the approval mode from omp's config, the project's included. */
  async loadApproval() {
    try {
      this.approval = approvalFrom(await svc.ApprovalMode(this.id))
    } catch {
      /* the tab is closing */
    }
  }

  /**
   * Starts omp again on the session with mode as the tab's own, or with the
   * profile's for ''. Not while the agent works: the reply would be lost.
   */
  async setTabApproval(mode: ApprovalMode | '') {
    if (this.working || this.blocked) return
    this.approvalChange = mode
    try {
      await svc.SetTabApprovalMode(this.id, mode)
      this.approval = { ...this.approval, own: mode || null }
    } catch (e) {
      this.approvalChange = null
      this.toast('error', t('approval.failed', { error: errorText(e) }))
    }
  }

  /**
   * Saves mode as the default of the tab's profile and reads it back. A
   * project config with its own mode keeps it: that is said.
   */
  async setProfileApproval(mode: ApprovalMode): Promise<boolean> {
    try {
      this.approval = approvalFrom(await svc.SetProfileApprovalMode(this.id, mode))
    } catch (e) {
      this.toast('error', t('approval.failed', { error: errorText(e) }))
      return false
    }
    const read = this.approval.profile
    if (read && read !== mode) this.toast('warning', t('approval.projectOverrides', { mode: t(`approval.mode.${read}`) }))
    else if (this.profile) this.toast('info', t('approval.profileSaved', { mode: t(`approval.mode.${mode}`), profile: this.profile }))
    else this.toast('info', t('approval.profileSavedNone', { mode: t(`approval.mode.${mode}`) }))
    return true
  }

  /** Forgets the files and folders "Ask and remember" remembered. */
  async forgetApprovals() {
    try {
      await call(this.id, 'prompt', { message: '/forget-approvals' })
    } catch (e) {
      this.toast('error', errorText(e))
    }
  }

  /** Replaces the todo list with the user's edit; not while the agent works, which would race it. */
  async editTodos(phases: TodoPhase[]) {
    if (this.working) {
      this.toast('warning', t('todo.busy'))
      return
    }
    try {
      const r = (await call(this.id, 'set_todos', { phases })) as { todoPhases?: unknown } | null
      this.setTodos(phasesFrom(r?.todoPhases ?? phases), true)
    } catch (e) {
      this.toast('error', t('todo.editFailed', { error: errorText(e) }))
    }
  }

  toast(level: string, text: string, url?: string, action?: Toast['action']) {
    const t = { id: ++toastSeq, level, text, url, action }
    this.toasts.push(t)
    setTimeout(() => this.dismiss(t.id), level === 'error' ? 9000 : 5000)
  }

  /**
   * Reads the repository's changes again, a moment after the last call, so a
   * burst of edits or a focus change costs one git run.
   */
  refreshChanges(delay = 300, byAgent = false) {
    if (this.dormant) return
    this.changesByAgent ||= byAgent
    clearTimeout(this.changesTimer)
    this.changesTimer = setTimeout(() => void this.readChanges(), delay)
  }

  /**
   * Reads the changes now: the state the agent starts from, so that what
   * changes during its work is told apart from what was there before.
   */
  async readChanges() {
    clearTimeout(this.changesTimer)
    // A read while the agent works, for a focus change too, counts as its work.
    const byAgent = this.changesByAgent || this.working
    this.changesByAgent = false
    const seq = ++this.changesSeq
    let next: ChangeList
    try {
      next = (await svc.Changes(this.id)) as ChangeList
    } catch (e) {
      // git missing or failing: the panel says so and works from the agent's edits.
      next = { repo: false, root: '', prefix: '', files: [], gitError: errorText(e) }
    }
    if (seq !== this.changesSeq) return
    const before = this.changes
    if (before?.repo && next.repo) {
      const written = writtenBetween(before.files, next.files)
      const windows = [...this.toolWindows.values()]
      const stamps = new Map(next.files.map((f) => [f.path, f.stamp]))
      const tools = new Map(this.toolWritten)
      const reply: string[] = []
      for (const p of written) {
        // A read that a tool's start asked for can come back after the tool
        // already wrote: a fast edit does. Then the file's time tells.
        const ran = [...new Set(windows.filter((w) => w.from < seq || (w.from === seq && changedSince(stamps.get(p), w.at))).map((w) => w.label))]
        if (ran.length) {
          if (!tools.has(p)) tools.set(p, ran.join(', '))
        } else if (byAgent && !tools.has(p) && !this.replyWritten.has(p)) reply.push(p)
      }
      if (tools.size !== this.toolWritten.size) {
        this.toolWritten = tools
        if (written.some((p) => this.replyWritten.has(p))) this.replyWritten = new Set([...this.replyWritten].filter((p) => !tools.has(p)))
      }
      if (reply.length) this.replyWritten = new Set([...this.replyWritten, ...reply])
    }
    for (const [id, w] of this.toolWindows) if (w.to !== null && w.to < seq) this.toolWindows.delete(id)
    this.changes = next
  }

  /**
   * A tool that may write starts or ends, in the main agent or a subagent
   * (scope tells them apart): its start reads first, so what changed before
   * is not put down to it; its end reads again.
   */
  private toolRun(ev: { type?: string; toolCallId?: string; toolName?: string; args?: unknown } | undefined, scope: string) {
    if (!ev?.toolName || (ev.type !== 'tool_execution_start' && ev.type !== 'tool_execution_end') || READ_ONLY_TOOLS[ev.toolName]) return
    const id = scope + ev.toolCallId
    if (ev.type === 'tool_execution_start') {
      if (this.dormant) return
      void this.readChanges()
      const label = truncate((toolSummary(ev.toolName, ev.args) || ev.toolName).replace(/\s+/g, ' '), 60)
      this.toolWindows.set(id, { label, from: this.changesSeq, to: null, at: Date.now() })
    } else {
      const w = this.toolWindows.get(id)
      if (w) w.to = this.changesSeq
      this.refreshChanges(300, true)
    }
  }

  /**
   * Undoes one file the agent changed; not while it works, which could undo
   * its next edit. Says why it did not, for the panel to show by the file;
   * null when it did.
   */
  async revertChange(path: string): Promise<string | null> {
    if (this.working) return t('changes.busy')
    try {
      await svc.RevertFile(this.id, path)
      return null
    } catch (e) {
      return t('changes.revertFailed', { path, error: errorText(e) })
    } finally {
      this.refreshChanges(0)
    }
  }

  dismiss(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id)
  }

  private upsertSubagent(p: any) {
    const prev = this.subagents[p.id]
    const s: Subagent = prev ?? {
      id: p.id,
      agent: p.agent,
      index: p.index ?? 0,
      status: p.status ?? 'started',
      transcript: newTranscript(),
      startedAt: Date.now(),
    }
    s.agent = p.agent ?? s.agent
    s.index = p.index ?? s.index
    if (p.status) s.status = p.status
    s.description = p.description ?? s.description
    s.task = p.task ?? s.task
    s.assignment = p.assignment ?? s.assignment
    s.parentToolCallId = p.parentToolCallId ?? s.parentToolCallId
    s.sessionFile = p.sessionFile ?? s.sessionFile
    s.detached = p.detached ?? s.detached
    if (p.progress) s.progress = p.progress
    if (s.status !== 'started' && s.status !== 'running' && !s.endedAt) s.endedAt = Date.now()
    this.subagents[p.id] = s
  }

  /**
   * Loads a subagent's transcript from disk when no live events were seen:
   * through omp for the subagents it ran, from the session folder for the
   * ones of a reopened conversation.
   */
  async loadSubagentTranscript(id: string) {
    const s = this.subagents[id]
    if (!s || s.transcript.messages.length > 0) return
    try {
      const messages = s.fromHistory
        ? ((await svc.SubagentTranscript(this.state?.sessionFile ?? '', id)) as any[])
        : ((await call(this.id, 'get_subagent_messages', { subagentId: id })) as any)?.messages
      if (messages?.length) s.transcript = fromHistory(messages)
    } catch {
      /* not available */
    }
  }

  /** Cancels every running subagent; reports the ones that could not be cancelled. */
  async cancelSubagents() {
    const ids = Object.values(this.subagents)
      .filter((s) => s.status === 'started' || s.status === 'running')
      .map((s) => s.id)
    const results = await Promise.allSettled(ids.map((id) => call(this.id, 'cancel_subagent', { subagentId: id })))
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${ids[i]}: ${errorText(r.reason)}`] : []))
    if (failed.length) this.toast('error', t('tab.cancelSubagentsFailed', { errors: failed.join('; ') }))
  }

  handle(frame: any) {
    const ev = this.tracker.frame(frame)
    // Side questions never touch the conversation.
    const btw = btwFrame(this.btw, frame)
    if (btw) {
      this.btw = btw
      if (ev) this.onAttention(ev)
      return
    }
    if (ev) this.onAttention(ev)
    if (frame.type === 'agent_start') void this.readChanges()
    else if (frame.type === 'agent_end') this.refreshChanges(300, true)
    this.toolRun(frame, '')
    const todos = todoFrame(frame)
    if (todos === 'reload') void this.refresh()
    else if (todos === 'clear') void this.refresh().then(() => this.hideClosedTodos())
    else if (todos) this.setTodos(todos, true)
    // A shake's marker message only tells the shake worked: its divider comes
    // with the command's output, with the context tokens after. A shake typed
    // in the composer takes its before from the marker: by now get_state may
    // already count the context shaken.
    if (frame.type?.startsWith('message_') && frame.message?.role === 'custom' && frame.message.customType === MARKER && frame.message.details?.trigger === 'shake') {
      this.ctxOp ??= { kind: 'shake', before: frame.message.details.tokensBefore ?? this.contextTokens, ok: false }
      this.ctxOp.ok = true
      return
    }
    if (applyEvent(this.transcript, frame)) {
      if (frame.type === 'message_end' && frame.message?.role === 'assistant' && frame.message.stopReason === 'error') {
        addNote(this.transcript, 'error', frame.message.errorMessage || t('tab.modelError'))
      }
      return
    }
    switch (frame.type) {
      case 'agent_start':
        this.busy = true
        this.looping = true
        this.activity = ''
        break
      case 'turn_end':
        // omp has no event for a usage limit reached: get_state says it, read each turn.
        void this.refresh()
        break
      case 'agent_end':
        this.looping = false
        if (frame.isTerminal !== false || frame.yielded) settle(this.transcript)
        if (this.goalDone) {
          addMark(this.transcript, this.goalDone)
          this.goalDone = null
        }
        void this.refresh()
        break
      case 'prompt_result':
        if (frame.status === 'error' && frame.error?.message) {
          addNote(this.transcript, 'error', frame.error.message)
        }
        if (frame.sessionSettled) this.busy = false
        void this.refresh()
        break
      case 'session_settled':
        this.busy = false
        this.looping = false
        this.activity = ''
        void this.refresh()
        void this.loadEntries()
        break
      case 'queue_update':
        this.queue = { steering: frame.steering ?? [], followUp: frame.followUp ?? [] }
        break
      case 'model_changed':
      case 'thinking_level_changed':
      case 'session_info_update':
        void this.refresh()
        break
      case 'goal_updated': {
        const g = frame.goal
        this.setGoal(goalFrom(frame.state ?? (g ? { enabled: g.status === 'active' || g.status === 'budget-limited', mode: 'active', goal: g } : null)), true)
        break
      }
      case 'available_commands_update':
        this.commands = frame.commands ?? []
        break
      case 'command_output':
        // /context and /usage run at once, even during a reply, so their
        // output comes before that of an action sent after them.
        if (this.outputs.length) this.outputs.shift()!(frame.text ?? '')
        else if (this.ctxOp) void this.finishContextOp(frame.text ?? '')
        else addNote(this.transcript, 'command', frame.text ?? '')
        break
      case 'notice':
        this.toast(frame.level ?? 'info', frame.message ?? '')
        break
      case 'extension_error':
        this.toast('error', t('tab.extensionError', { path: frame.extensionPath, error: frame.error }))
        break
      case 'rpc_frame_error':
        this.toast('warning', t('tab.eventDropped'))
        break
      case 'auto_compaction_start':
        this.activity = t('tab.compacting')
        break
      case 'manual_compaction_start':
        this.activity = t('tab.compacting')
        this.ctxOp ??= { kind: markKind(frame.mode), mode: frame.mode, before: this.contextTokens, ok: false }
        break
      case 'auto_compaction_end':
        this.activity = ''
        void this.refresh()
        break
      case 'manual_compaction_end':
        this.activity = ''
        if (this.ctxOp && frame.result) this.ctxOp.ok = true
        // An abort may come without output: the action is over all the same.
        if (frame.aborted) {
          this.ctxOp = null
          this.contextRunning = false
        }
        void this.refresh()
        break
      case 'auto_retry_start':
        this.activity = t('tab.retrying', { attempt: frame.attempt ?? '', max: frame.maxAttempts ?? '' })
        break
      case 'auto_retry_end':
        this.activity = ''
        break
      case 'extension_ui_request':
        this.handleUi(frame)
        break
      case 'subagent_lifecycle':
        this.upsertSubagent(frame.payload)
        break
      case 'subagent_progress': {
        const p = frame.payload
        const id = p?.progress?.id
        if (id) this.upsertSubagent({ ...p, id, status: this.subagents[id]?.status ?? 'running' })
        break
      }
      case 'subagent_event': {
        const p = frame.payload
        let s = this.subagents[p.id]
        if (!s) {
          this.upsertSubagent({ id: p.id, agent: '', status: 'running' })
          s = this.subagents[p.id]
        }
        applyEvent(s.transcript, p.event, true)
        this.toolRun(p.event, `${p.id}/`)
        break
      }
    }
  }

  private handleUi(req: any) {
    switch (req.method) {
      case 'notify':
        this.toast(req.notifyType ?? 'info', req.message ?? '')
        return
      case 'setStatus':
        if (req.statusText) this.statuses[req.statusKey] = req.statusText
        else delete this.statuses[req.statusKey]
        return
      case 'setWidget':
      case 'setTitle':
        return
      case 'set_editor_text':
        this.editorText = req.text ?? ''
        return
      case 'open_url':
        this.toast('info', req.instructions || t('tab.loginLink'), req.url)
        return
      case 'cancel':
        this.setUi(this.ui.filter((u) => u.id !== req.targetId))
        return
    }
    this.ui.push(req)
  }

  /** The pending requests now; what was done in the ones that left goes with them. */
  private setUi(next: UiRequest[]) {
    this.ui = next
    for (const id of this.requestDrafts.keys()) if (!next.some((u) => u.id === id)) this.requestDrafts.delete(id)
  }

  async answer(id: string, response: Record<string, any>) {
    try {
      await svc.Respond(this.id, { id, ...response })
      this.setUi(this.ui.filter((u) => u.id !== id))
    } catch (e) {
      this.toast('error', errorText(e))
    }
  }

  /** Sends a message; false when omp refused it (the error is noted in the conversation). */
  async send(text: string, mode: 'prompt' | 'steer' | 'followUp' = 'prompt', images: Attachment[] = []): Promise<boolean> {
    try {
      if (mode === 'prompt' && this.busy) mode = 'steer'
      if (mode === 'prompt') {
        this.busy = true
        this.tracker.sent()
      }
      const r = (await call(this.id, 'prompt', promptParams(text, images, mode))) as { agentInvoked?: boolean } | null
      // A slash command omp ran itself (/shake, /compact) starts no turn, so no
      // frame says it is over.
      if (r?.agentInvoked === false) void this.refresh()
      return true
    } catch (e) {
      addNote(this.transcript, 'error', errorText(e))
      void this.refresh()
      return false
    }
  }

  /** The context tokens get_state last gave. */
  get contextTokens(): number | undefined {
    return this.state?.contextUsage?.tokens
  }

  /** Why the context actions cannot run now, or null. */
  get contextBlock(): string | null {
    if (this.blocked) return t('context.closed')
    if (this.contextRunning) return t('context.running')
    if (this.working || this.loading || this.moving) return t('context.busy')
    return null
  }

  /**
   * Runs a context command omp runs itself (/compact, /shake, /handoff). Its
   * divider comes with its output (finishContextOp), the tokens before read now.
   */
  async contextCommand(kind: ContextMark['kind'], command: string, mode?: string) {
    if (this.contextBlock) return
    this.contextRunning = true
    await this.refresh()
    if (this.working) {
      this.contextRunning = false
      this.toast('warning', t('context.busy'))
      return
    }
    this.ctxOp = { kind, mode, before: this.contextTokens, ok: false }
    try {
      await call(this.id, 'prompt', promptParams(command, [], 'prompt'))
    } catch (e) {
      this.ctxOp = null
      this.contextRunning = false
      this.toast('error', errorText(e))
    }
  }

  /** Clears the model's context; the session and its transcript stay. */
  async clearContext() {
    if (this.contextBlock) return
    this.contextRunning = true
    try {
      await this.refresh()
      const before = this.contextTokens
      await call(this.id, 'clear_context')
      await this.refresh()
      addMark(this.transcript, { kind: 'clear', before, after: this.contextTokens })
    } catch (e) {
      this.toast('error', errorText(e))
    } finally {
      this.contextRunning = false
    }
    void this.loadContextReport()
  }

  /**
   * Ends the context action in progress at its command_output: a divider when
   * it changed the context, with the tokens after; else its output, which
   * says why (nothing to compact, no thinking blocks, an error).
   */
  private async finishContextOp(text: string) {
    const op = this.ctxOp!
    this.ctxOp = null
    if (op.ok) {
      await this.refresh()
      addMark(this.transcript, { kind: op.kind, mode: op.mode, before: op.before, after: this.contextTokens })
    } else {
      addNote(this.transcript, 'command', text)
    }
    this.contextRunning = false
    void this.loadContextReport()
  }

  /**
   * Reads /context's breakdown again. omp gives it only as the command's
   * text; it runs during a reply too. Not while an action runs: the action
   * reads it when it ends.
   */
  async loadContextReport() {
    if (this.blocked || this.contextRunning) return
    await this.promptFor('/context', (text) => (this.contextReport = parseContextReport(text)))
  }

  /**
   * Sends a command whose output goes to `take`, not to the chat. A command
   * that failed to send, or that omp handed to the model, gives none.
   */
  private async promptFor(message: string, take: (text: string) => void): Promise<boolean> {
    this.outputs.push(take)
    const drop = () => {
      const i = this.outputs.indexOf(take)
      if (i >= 0) this.outputs.splice(i, 1)
    }
    try {
      const r = (await call(this.id, 'prompt', { message })) as { agentInvoked?: boolean } | null
      if (r?.agentInvoked) drop()
      return !r?.agentInvoked
    } catch {
      drop()
      return false
    }
  }

  /** A command's output, once it comes; null when it gives none. */
  private commandText(message: string): Promise<string | null> {
    return new Promise((resolve) => {
      void this.promptFor(message, resolve).then((sent) => sent || resolve(null))
    })
  }

  /** omp offers /usage, and /usage reset when `reset`. */
  hasUsage(reset = false): boolean {
    const modes = modesOf(this.commands, 'usage')
    return !!modes && (!reset || modes.some((m) => m.name === 'reset'))
  }

  /**
   * Reads /usage again, and the accounts /usage reset lists when the report
   * mentions saved resets: only that listing names the credential a reset
   * spends. Runs during a reply too.
   */
  async loadUsage() {
    if (this.blocked || this.usageLoading || !this.hasUsage()) return
    this.usageLoading = true
    try {
      const text = await this.commandText('/usage')
      if (text == null) return
      const at = Date.now()
      const report = parseUsageReport(text)
      const banked = report.kind === 'providers' && report.providers.some((p) => p.resets.length)
      const list = banked && this.hasUsage(true) ? await this.commandText('/usage reset') : null
      this.usage = { report, resets: list == null ? null : parseResetList(list), at }
    } finally {
      this.usageLoading = false
    }
  }

  /** Spends a saved reset of the account `target` names (`<provider>/<credential id>`), then reads /usage again. */
  async spendReset(target: string) {
    if (this.blocked || !this.hasUsage(true)) return
    const text = await this.commandText(`/usage reset ${target}`)
    this.usageNotice = text ?? ''
    await this.loadUsage()
  }

  /** The account in use past its limit, as get_state last gave it. */
  get usageLimit(): UsageLimitState | null {
    return usageLimitOf(this.state?.usageLimit)
  }

  async abort() {
    try {
      const r = (await call(this.id, 'abort_and_restore_queue')) as RestoredQueue | null
      const back = [...(r?.steering ?? []), ...(r?.followUp ?? [])]
      this.restore(
        back.map((m) => m.text).filter((s): s is string => !!s),
        back.flatMap((m) => fromContent(m.images)),
        !!r?.imagesDropped,
      )
    } catch (e) {
      this.toast('error', errorText(e))
    }
    settle(this.transcript)
    void this.refresh()
  }

  /** Takes a message back from the queue into the draft, with its images. */
  async removeQueued(message: string, queue: 'steering' | 'followUp') {
    const r = (await this.command('remove_queued_message', { message, queue })) as RemovedQueued | undefined
    if (r?.removed) this.restore([message], fromContent(r.images), !!r.imagesDropped)
  }

  private restore(texts: string[], images: Attachment[], imagesDropped: boolean) {
    if (texts.length) this.restoredText = texts.join('\n\n')
    this.attachments.push(...images)
    if (imagesDropped) this.toast('warning', t('composer.imagesDropped'))
  }

  async command(command: string, params: Record<string, any> = {}) {
    try {
      const r = await call(this.id, command, params)
      void this.refresh()
      return r
    } catch (e) {
      this.toast('error', errorText(e))
      return undefined
    }
  }

  /**
   * omp stopped and attempt n of a restart is coming. Its dialogs and the
   * reply in progress die with it.
   */
  onRestarting(attempt: number, max: number, reason: string) {
    if (!this.restarting) this.lostReply = this.busy
    this.restarting = { attempt, max, reason }
    this.closed = null
    this.stopped()
  }

  /** A new omp serves the tab: reload what it knows, as when reopening a conversation. */
  async onRestarted(state: unknown, newSession: boolean) {
    const lost = this.lostReply
    const change = this.approvalChange
    const reload = this.reloading
    this.approvalChange = null
    this.reloading = null
    this.restarting = null
    const hadMessages = this.transcript.messages.some((m) => m.role === 'user' || isBtwInject(m))
    this.tracker.reopened()
    this.lostReply = false
    this.state = state ?? {}
    this.subagents = {}
    void this.loadApproval()
    await this.loadHistory()
    // Asked for (an approval mode, new credentials, a new omp): its note says why.
    const asked = change !== null || reload !== null
    if (!asked || lost) addNote(this.transcript, lost ? 'error' : 'info', t(lost ? 'tab.restartedLost' : 'tab.restarted'))
    else if (change !== null) addNote(this.transcript, 'info', change ? t('approval.changedTab', { mode: t(`approval.mode.${change}`) }) : t('approval.backToProfile'))
    else if (reload?.kind === 'update') addNote(this.transcript, 'info', t('update.tabReloaded', { version: reload.version }))
    else addNote(this.transcript, 'info', t('accounts.tabReloaded'))
    // A tab started over before its first message loses nothing: no need to say so.
    if (newSession && (!asked || hadMessages)) addNote(this.transcript, 'error', t('tab.restartedNewSession'))
  }

  /** omp stopped and could not be restarted. */
  onClosed(reason: string) {
    this.restarting = null
    this.lostReply = false
    this.closed = reason || t('app.exited')
    this.stopped()
    const ev = this.tracker.stopped(reason)
    if (ev) this.onAttention(ev)
    addNote(this.transcript, 'error', reason ? t('app.processExitedReason', { reason }) : t('app.processExited'))
  }

  /** Starts omp again in this tab after it stopped for good. */
  async reopen() {
    try {
      await svc.RestartTab(this.id)
    } catch (e) {
      this.toast('error', errorText(e))
    }
  }

  /** What a dead omp leaves behind: nothing runs and nothing waits for an answer. */
  private stopped() {
    this.setUi([])
    this.busy = false
    this.looping = false
    this.activity = ''
    settle(this.transcript)
    for (const s of Object.values(this.subagents)) {
      if (s.status === 'started' || s.status === 'running') {
        s.status = 'aborted'
        s.endedAt = Date.now()
      }
    }
  }

  async newSession() {
    const r = (await this.command('new_session')) as any
    if (r && !r.cancelled) {
      this.transcript = newTranscript()
      this.subagents = {}
      void this.loadEntries(true)
    }
  }
}

/**
 * Starts omp again in each tab that wants it (new credentials, a new omp)
 * and is free; a tab at work waits until it is done. Run in an effect, it
 * runs again as they change.
 */
export function reloadFreeTabs(tabs: TabState[]) {
  for (const t of tabs) if (t.reloadWanted && t.free) untrack(() => void t.reloadNow())
}

/** The machine-readable reason of a failed omp command ("session_busy"…), or "". */
export function failureCode(e: unknown): string {
  return /\((session_busy|ask_reanswer_unsupported|entry_not_found|unknown_since)\)/.exec(errorText(e))?.[1] ?? ''
}

function branchError(e: unknown): string {
  switch (failureCode(e)) {
    case 'session_busy':
      return t('branch.busy')
    case 'ask_reanswer_unsupported':
      return t('branch.askReanswer')
    case 'entry_not_found':
      return t('branch.notFound')
  }
  return t('branch.failed', { error: errorText(e) })
}
