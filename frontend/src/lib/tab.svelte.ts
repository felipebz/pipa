import { addJobChanges } from './fileChanges'
import { untrack } from 'svelte'
import { call, errorText, svc, type SavedTab } from './bridge'
import { t, tn } from './i18n.svelte'
import { addCommand, addMark, addNote, addShell, appendOutput, applyEvent, dropShell, entryMessage, entryShows, fromHistory, insertMarks, MARKER, moveOf, newTranscript, noteTan, settle, settleShell, isBtwInject, keepTail, lastSaid, lostCalls, prependEntries, takenOver, type FullEntry, type ToolRun, type Transcript, type Msg } from './transcript'
import { toolLabel, toolSummary } from './tools'
import type { Suggestion } from './suggestions'
import { scheduleOf } from './schedules.svelte'
import { contentText, truncate } from './format'
import { mentionText } from './promptMentions'
import { Subagents } from './subagents.svelte'
import { fromContent, promptParams, type Attachment, type ImageContent } from './images'
import { Draft } from './draft.svelte'
import { PATH_END, SessionTree, type Entry, type Pin } from './branches'
import { AttentionTracker, type AttentionEvent, type AttentionKind, type Told } from './attention'
import { folderError, folderErrorText, folderGone } from './folderError'
import { hostError, hostErrorText, unsure } from './hostError'
import { lentError, lentProfile } from './lent'
import { samePath } from './paths'
import { closed, phasesFrom, snapshot, todoFrame, type TodoPhase } from './todos'
import { headline } from './markdown'
import { ChangeTracker } from './changes.svelte'
import { ContextState } from './context.svelte'
import { CommandOutputs, NOT_MINE } from './commandOutput'
import { UsageState } from './usage.svelte'
import { JobsState } from './jobs.svelte'
import { ASYNC_RESULT, startsJob } from './jobs'
import { saysDispatched, saysFailed, TAN, tanOf, tanWork } from './tan'
import { within } from './within'
import { McpState } from './mcp.svelte'
import { PluginsState } from './plugins.svelte'
import { AdvisorState } from './advisor.svelte'
import { LocalFiles } from './localFiles.svelte'
import { Forge } from './forge.svelte'
import { PauseState } from './pause.svelte'
import { PLAN_REVIEW, PlanReview } from './planReview.svelte'
import { DirsState } from './dirs.svelte'
import { parseDirs } from './dirs'
import { goalFrom, goalChange, type GoalMark, type GoalState } from './goal'
import { GUIDED_GOAL, guidedGoalCommand } from './guidedGoal'
import { COMMIT, typedPrompt } from './typedPrompt'
import { loopCommand, loopFrom, type LoopForm, type LoopState } from './loop'
import { goalLine, modesOf } from './context'
import { btwFrame, runningTopic, topicsFrom, withTopic, type BtwTopic } from './btw'
import { ApprovalModeState } from './approvalMode.svelte'
import { approvalTarget, type ApprovalTarget } from './permission'
import type { SlashCommand } from './slash'

/** An extension's widget: lines it wrote for the terminal, over or under the composer. */
export interface Widget {
  key: string
  lines: string[]
  placement: 'aboveEditor' | 'belowEditor'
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
export type SidePanel = 'subagents' | 'changes' | 'btw' | 'pins' | 'usage'

/** A move in the session's tree that happened. */
type Move = {
  /** the text of the prompt it went back to before, and its images */
  editorText?: string
  images: Attachment[]
  /** the leaf before the move, and the conversation as it showed */
  back: string
  before: Transcript
}

/** What closing a tab would lose: a reply in progress, running subagents, the user's shell command, background jobs, a pending request, queued messages, an unsent draft. */
export type CloseRisk = 'reply' | 'subagents' | 'shell' | 'jobs' | 'request' | 'queue' | 'draft'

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
  btwTopic: string | null
  /** the pinned message open in its panel, and how far down each was read */
  pins: { id: string | null; read: Map<string, number> }
  composerFocused: boolean
}

/** A screen over omp's commands whose changes wait for omp to start again. */
type ScreenKind = 'mcp' | 'plugins'

/**
 * Why omp starts again on the tab's session once nothing runs: a login or
 * logout changed its profile's credentials, omp was updated to version, or
 * the user asked for it in a screen, whose changes omp reads when it starts.
 * endJobs: the user was told of the background jobs that end with it.
 */
export type ReloadReason = { kind: 'credentials' } | { kind: 'update'; version: string } | { kind: ScreenKind; endJobs?: true }

const endsJobs = (r: ReloadReason | null): boolean => !!r && 'endJobs' in r && !!r.endJobs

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
  /** why its last reply failed, when it did */
  error?: string
  /** the last reply of a /tan that ended well, as its transcript has it */
  report?: string
  progress?: any
  /** when pipa took in `progress`: a running one's duration counts on from there */
  progressAt?: number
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

/** How long omp may take to cancel the user's shell command before it is ended without its answer. */
const SHELL_WAIT_MS = 2000

/** The most entries omp gives in a page. */
const PAGE_ENTRIES = 256

/** How far up the session, in bytes, a message of before is loaded for the tree: past it, loading would keep the user waiting. */
export const OLDER_REACH = 8 << 20

/** How long a /tan may take to start: omp waits 30 s for a model to name its agent. */
const TAN_WAIT_MS = 45_000

/** How long extensions may take to show again what they do as omp starts. */
const SHOWN_WAIT_MS = 5000

/** What was going on when the connection to a host was lost: a turn, a command of its, or one apart from it (the user's, a background job); partial: some of the turn is on screen. */
type Dropped = { busy: boolean; command: boolean; alone: boolean; partial: boolean }

/**
 * Where a conversation stands: a request waits for you; omp stopped or the
 * turn failed; it is held by a pause, or what started before one has yet to
 * end; it runs; messages wait their turn; it finished and you have
 * not looked yet; or nothing goes on.
 */
export type TabPhase = 'needsYou' | 'failed' | 'paused' | 'pausing' | 'running' | 'queued' | 'done' | 'idle'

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

/** omp writes its configuration 100 ms after it says it changed: well over that. */
const CONFIG_SAVE_MS = 300

/** A copy of a conversation: its file, and why plan mode, on in the one copied, is off in it. */
export type SessionCopy = { file: string; planLost: string }

/** The tab went on in a copy, session, of the conversation asked for: another omp has open the one with the id of. cwd: the folder it was asked for in. */
export type SplitCopy = { of: string; session: string; asked: string; cwd: string }

export class TabState {
  id: string
  /** the folder omp works in: /wt and /move take the conversation to another (goTo) */
  cwd = $state('')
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
  /** bumped when the user sends what shows at the end of the conversation: its view goes there */
  followRequest = $state(0)
  /** What was done so far in each pending request, by its id: kept in memory while it waits
      (across tab switches), dropped once it is answered, cancelled or expires. Never saved. */
  requestDrafts = new Map<string, RequestDraft>()
  statuses = $state<Record<string, string>>({})
  /** extensions' widgets (setWidget), one per key, in the order they first came */
  widgets = $state<Widget[]>([])
  /** the title an extension set (setTitle): the tab's while it is open, never saved */
  extensionTitle = $state('')
  toasts = $state<Toast[]>([])
  /** the subagents this tab's agent started */
  subagents: Subagents
  /** omp's / commands (get_available_commands), kept current by available_commands_update */
  commands = $state<SlashCommand[]>([])
  /** counts the catalogs received, so a read that an update overtook is dropped */
  private commandsSeq = 0
  closed = $state<string | null>(null)
  /** what the agent of another tab suggested that this one was opened for */
  suggested = $state.raw<Suggestion | null>(null)
  /** omp is stopped because the tab's folder does not exist any more */
  folderGone = $state(false)
  /** omp stopped and a restart is under way; reason is empty for a manual one */
  restarting = $state<{ attempt: number; max: number; reason: string } | null>(null)
  /** a stopped tab on another machine is being connected again */
  reconnecting = $state(false)
  /** the omp before may go on there: only the user can say to open the conversation all the same */
  unsure = $state(false)
  /** omp ended because nothing went on here (lib/sleep), until another serves the tab */
  asleep = $state(false)
  /** the tab shows again and its omp is starting; from here on it is as a tab at rest, whose calls wait */
  waking = $state(false)
  /** called once omp serves the tab again, or will not */
  private readonly awaited: (() => void)[] = []
  /** the copy the tab was found to be on as it opened or woke, until dismissed */
  private split = $state.raw<SplitCopy | null>(null)
  /** its note was dismissed */
  private splitHidden = $state(false)
  /** what extensions put on screen since omp woke, by key */
  private readonly shown = new Set<string>()
  /** what was going on when the connection to the host was lost */
  private dropped: Dropped | null = null
  /** a reply was running when omp stopped: the restart note says it was lost */
  private lostReply = false
  /** a new conversation was asked for and has not taken this one's place yet */
  private startingOver = false
  /** the calls that were running when omp ended */
  private cutRuns: ToolRun[] = []
  /** the note of a reply cut short that omp can try again (retryTurn); null once the conversation went on */
  retryNote = $state<string | null>(null)
  /** the omp that just ended did so with too much of its output unread */
  private unread = false
  activity = $state<string>('')
  /** omp is waiting to try the request again: the attempt, when it does, and the error that made it wait */
  autoRetry = $state<{ attempt: number; max: number; until: number; error: string } | null>(null)
  /** set by the composer to receive set_editor_text; replaces the draft */
  editorText = $state<string | null>(null)
  /** what the next message holds before it is sent: its text, images and files */
  draft: Draft
  loading = $state(false)
  /** a search across conversations opened this one: Ctrl+F shows the query at that message */
  find = $state<FindRequest | null>(null)
  /** the session's entries (every branch) and its leaf, for edits, retries and branch switches */
  entries = $state.raw<Entry[]>([])
  leafId = $state('')
  /** why the entries could not be read, until they are */
  entriesError = $state('')
  tree = $derived(new SessionTree(this.entries, this.leafId))
  /** omp gives the entries in pages: what the conversation no longer has can be loaded above it */
  private paged = $state(false)
  /** the session is on another machine and its first entries are still to be read */
  entriesMore = $state(false)
  /** why the reading of those stopped, until it goes on */
  entriesMoreError = $state('')
  /** counts the readings of the first entries: only the last one goes on */
  private fillRun = 0
  private filling = false
  /** called once more of those entries are in, or will not be */
  private readonly fillWaits: (() => void)[] = []
  /** the conversation whose dividers wait for all the entries */
  private marksDue: Transcript | null = null
  /** the entry the conversation on show starts at; "" when it is not known */
  private readonly start = $derived(this.paged && !this.loading ? (this.transcript.top ?? this.tree.startOf(this.transcript.messages, this.entriesMore)) : '')
  /** the entries before it on the active path */
  private readonly older = $derived(this.start ? this.tree.before(this.start) : [])
  /** the session has messages from before the first one here */
  hasOlder = $derived(!!this.start && (this.entriesMore || this.older.some((id) => this.tree.shows(id))))
  /** those of them that loadOlder gets to soon enough to show in the conversation when the tree asks */
  nearOlder = $derived.by(() => {
    const near = new Set<string>()
    if (!this.older.length) return near
    const older = new Set(this.older)
    let bytes = 0
    // omp reads the entries of every branch on the way.
    const end = this.start === PATH_END ? this.entries.length : this.entries.findLastIndex((e) => e.id === this.start)
    for (let i = end - 1; i >= 0; i--) {
      const e = this.entries[i]
      bytes += e.size ?? 0
      if (bytes > OLDER_REACH) break
      if (older.has(e.id)) near.add(e.id)
    }
    return near
  })
  /** messages from before are on their way */
  loadingOlder = $state(false)
  private olderRun = 0
  /** bumped as something goes in above the end of the conversation: its view stays where it is */
  above = $state(0)
  /** the messages pinned: omp's labels, the ones its /tree makes too */
  pins = $derived<Pin[]>(this.tree.pins())
  /** /modelpreset runs, sent from the model picker */
  switchingPreset = $state(false)
  /** bumped once omp's configuration file has a change omp told of */
  configSeq = $state(0)
  /** a message is being pinned or unpinned */
  pinning = $state(false)
  /** the message the conversation's view has to go to, by its key; Chat takes it */
  jumpTo = $state<string | null>(null)
  /** the whole texts of the pinned messages read so far, by entry: an entry never changes */
  private readonly entryTexts = new Map<string, Promise<string[]>>()
  /** a move in the tree runs (navigate_tree, fork); summarizing: it summarizes the branch left */
  moving = $state<'' | 'moving' | 'summarizing'>('')
  private entryLoad: Promise<void> = Promise.resolve()
  /** commands sent for their output (/usage, /jobs), not for the chat */
  private readonly outputs: CommandOutputs
  /**
   * / commands sent whose answer has not come, oldest first: omp runs one
   * itself before it answers, so a command_output meanwhile is its output.
   * key: the note that shows it in the conversation, once there is one.
   */
  private readonly slashSent: { text: string; key: string | null }[] = []
  /** the /tan omp took and has yet to start, by what they ask: until it has named their agents, nothing else tells of them */
  private tansDue = $state.raw<string[]>([])
  /** the folder of a move whose command has yet to say where it went, which the divider says already */
  private moveUnsaid = ''
  /** toWorktree's command runs: called once omp moved the conversation */
  private worktreeMoved: (() => void) | null = null
  /** the conversation's entry for the shell command (a ! in the composer) running now */
  private shellKey = $state<string | null>(null)
  /** omp's answer to that command, to come when it ends */
  private shellAnswer: Promise<unknown> | null = null
  /** what the conversation list calls this session (its saved title, or its first message), and the file it was read for */
  private fileTitle = $state('')
  private fileTitleOf = ''
  private fileTitleLoading = false
  /** the context window: what fills it and the actions that shrink it */
  context: ContextState
  /** the account's usage: /usage, its saved resets and its limit */
  usage: UsageState
  /** omp's background jobs: whether the run waits for them, and /jobs */
  jobs: JobsState
  /** the MCP servers: /mcp list and the commands behind the screen that manages them */
  mcp: McpState
  /** omp's plugins: what is installed, and the marketplaces they come from */
  plugins: PluginsState
  /** omp's advisor, a second model that reviews each turn: on or off, and what it shows */
  advisor: AdvisorState
  /** omp's local:// files of the conversation */
  readonly locals: LocalFiles
  /** the pull requests and issues of its repository */
  readonly forge: Forge
  /** omp's pause of the agent and its subagents */
  readonly pause: PauseState
  /** the question about the newest plan, asked again */
  readonly planReview: PlanReview
  /** the folders the conversation works in beside its own: /dirs and the commands that change them */
  dirs: DirsState
  /** what this tab has for you that you have not looked at yet: the sidebar mark */
  attention = $state<AttentionKind | null>(null)
  /** what the agent told you, among that */
  told = $state.raw<Told | null>(null)
  /** called with each event that needs you; the app decides where it shows */
  onAttention: (e: AttentionEvent) => void = () => {}
  private readonly tracker = new AttentionTracker()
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
  /** omp's loop mode (/loop), null while it is off */
  loop = $state.raw<LoopState | null>(null)
  /** counts the loop_updated received, so a state read that one overtook leaves the loop as it is */
  private loopSeq = 0
  /** the session's side questions (/btw), newest topic first */
  btw = $state.raw<BtwTopic[]>([])
  /** the session btw was read for: another one has its own */
  private btwSession = ''
  /** a side panel the tab asks to show, as /btw and the context menu do; App takes it */
  sideRequest = $state<SidePanel | null>(null)
  /** the model picker is open (the chip's, or Alt+M's) */
  modelPickerOpen = $state(false)
  /** the tool approval mode: the tab's own, or its profile's */
  approval: ApprovalModeState
  /** omp has to start again once the tab is free, and why; null when it need not */
  reloadWanted = $state.raw<ReloadReason | null>(null)
  /** why omp is starting again at the tab's request: the restart note says so */
  private reloading = $state.raw<ReloadReason | null>(null)
  /** the moves to or from a worktree under way, which no frame tells of until they are done */
  held = $state(0)
  private cancelTodoHide = () => {}
  /** what changed in the tab's git repository, and what of it is the agent's */
  changes: ChangeTracker
  /** the omp profile the tab runs, "" for the default */
  profile: string
  /** the machine the tab's omp runs on, "" for this one: its folder, its session and the files it names are there */
  readonly host: string
  /** the accounts of a tab on another machine (lib/lent), '' for that machine's own */
  readonly accounts: string
  /** the side panel the tab shows, null for none */
  side = $state<SidePanel | null>(null)
  /** the file whose diff is open in the changes panel */
  changesFile = $state<string | null>(null)
  /** where the user was in this tab, kept while another one shows (memory only) */
  view: TabView = { top: null, following: true, search: null, findSeq: 0, btwTopic: null, pins: { id: null, read: new Map() }, composerFocused: true }
  /** a tab reopened at start whose omp has not started yet: it starts when the tab first shows */
  dormant = $state.raw<SavedTab | null>(null)

  constructor(id: string, cwd: string, state: any, profile = '', host = '', accounts = '') {
    this.id = id
    this.cwd = cwd
    this.state = state ?? {}
    this.profile = profile
    this.host = host
    this.accounts = accounts
    this.outputs = new CommandOutputs(id, call)
    this.context = new ContextState({
      id,
      call,
      toast: (level, text) => this.toast(level, text),
      transcript: () => this.transcript,
      session: () => this.state?.sessionId ?? '',
      tokens: () => this.contextTokens,
      closed: () => this.blocked,
      busy: () => this.working || this.loading || !!this.moving,
      working: () => this.working,
      refresh: () => this.refresh(),
    })
    const lent = lentProfile(accounts)
    this.usage = new UsageState({
      // The gateway tells a host nothing of the accounts: the omp here does.
      outputs:
        lent === null
          ? this.outputs
          : {
              text: (command) =>
                svc.UsageHere(lent, command).catch((e) => {
                  this.toast('error', errorText(e))
                  return null
                }),
            },
      closed: () => this.blocked,
      commands: () => this.commands,
      limit: () => this.state?.usageLimit,
    })
    this.jobs = new JobsState({
      outputs: this.outputs,
      closed: () => this.blocked || !!this.dormant || this.asleep,
      commands: () => this.commands,
      toast: (level, text) => this.toast(level, text),
      agents: () => this.subagents,
    })
    this.dirs = new DirsState({
      outputs: this.outputs,
      closed: () => this.blocked || !!this.dormant,
      busy: () => this.working || this.loading || !!this.moving,
      expecting: () => this.context.waiting || this.slashSent.length > 0 || !!this.worktreeMoved,
      commands: () => this.commands,
      toast: (level, text) => this.toast(level, text),
      changed: () => {
        if (!this.host) svc.IndexDirs(this.id, this.dirs.extra).catch(() => {})
        this.changes.refresh()
      },
    })
    const restartFrom = (kind: ScreenKind) => ({
      reload: (endJobs: boolean) => {
        this.reloadWanted = endJobs ? { kind, endJobs } : { kind }
      },
      // One that jobs hold back can be asked for again, to end them.
      reloading: () => this.reloadWanted?.kind === kind && (endsJobs(this.reloadWanted) || !this.jobs.running),
    })
    this.mcp = new McpState({
      outputs: this.outputs,
      closed: () => this.blocked || !!this.dormant || !!this.host,
      commands: () => this.commands,
      ...restartFrom('mcp'),
      pairs: {
        read: async (scope, name, field) => ((await svc.McpPairs(id, scope, name, field)) ?? []).map((p) => ({ key: p.key, value: p.value })),
        write: (scope, name, field, pairs, merge) => svc.SetMcpPairs(id, scope, name, field, pairs, merge),
      },
      oauth: {
        read: (scope, name) => svc.McpOAuth(id, scope, name),
        write: (scope, name, oauth) => svc.SetMcpOAuth(id, scope, name, oauth),
      },
    })
    this.plugins = new PluginsState({
      outputs: this.outputs,
      closed: () => this.blocked || !!this.dormant || !!this.host,
      commands: () => this.commands,
      ...restartFrom('plugins'),
      installed: () => svc.Plugins(id),
    })
    this.locals = new LocalFiles({ id, ready: async () => !this.asleep || (await this.ready()) })
    this.forge = new Forge({ id, host: this.host, cwd: () => this.cwd, away: () => this.asleep || this.blocked || !!this.dormant })
    this.pause = new PauseState({
      id,
      call,
      failed: (e) => this.toast('error', t('pause.failed', { error: errorText(e) })),
      refresh: () => this.refresh(),
      transcript: () => this.transcript,
      subagents: () => this.subagents,
      looping: () => this.looping && !this.autoRetry,
    })
    this.pause.stateRead(this.state)
    this.planReview = new PlanReview({
      outputs: this.outputs,
      ready: async () => !this.asleep || (await this.ready()),
      planMode: () => this.planMode,
      block: () => this.planBlock,
      setPlanMode: (on) => this.setPlanMode(on),
      busy: () => this.busy,
      toast: (level, text) => this.toast(level, text),
      markOn: () => addMark(this.transcript, { kind: 'plan', on: true }),
      leftPlanMode: (marked) => {
        if (marked && this.planMode) addMark(this.transcript, { kind: 'plan', on: false })
        this.state = { ...this.state, planModeEnabled: false }
      },
      refresh: () => this.refresh(),
      reach: () => this.reachRequest(),
    })
    this.advisor = new AdvisorState({
      outputs: this.outputs,
      closed: () => this.blocked || !!this.dormant,
      commands: () => this.commands,
      state: () => this.state,
      refresh: () => this.refresh(),
      toast: (level, text, url, action) => this.toast(level, text, url, action),
      openFile: (path) => svc.OpenInEditor(id, this.cwd, path, 0, 0),
      setRoleModel: (model) => svc.SetModelRoles(id, this.profile, { advisor: model }),
    })
    this.advisor.stateRead()
    this.subagents = new Subagents({
      id,
      call,
      toast: (level, text) => this.toast(level, text),
      looping: () => this.looping,
      sessionFile: () => this.state?.sessionFile ?? '',
      transcriptOf: (file, sub) => svc.SubagentTranscript(id, file, sub),
      saved: (file, ids, pools) => svc.SavedSubagents(id, file, ids, pools),
      remote: !!host,
    })
    this.changes = new ChangeTracker({
      id,
      cwd: () => this.cwd,
      working: () => this.working,
      dormant: () => !!this.dormant || !!this.host,
      transcripts: () => [this.transcript, ...Object.values(this.subagents.byId).map((s) => s.transcript)],
      dirs: () => this.dirs.extra,
    })
    this.draft = new Draft({
      toast: (level, text) => this.toast(level, text),
      modelInput: () => this.state?.model?.input,
      host,
    })
    this.approval = new ApprovalModeState({
      id,
      call,
      toast: (level, text) => this.toast(level, text),
      note: (text) => addNote(this.transcript, 'info', text),
      profile: () => this.profile,
      locked: () => this.working || this.shellRunning || this.blocked,
      endJobs: () => this.jobs.endAll(),
    })
    this.setTodos(phasesFrom(this.state.todoPhases), false)
    this.goal = goalFrom(this.state.goal)
    this.loop = loopFrom(this.state.loop)
  }

  /** The conversation's file on this machine; "" for one on another. */
  get localSession(): string {
    return this.host ? '' : (this.state?.sessionFile ?? this.dormant?.session ?? '')
  }

  /** The copy the tab is on in place of a conversation another omp has open; null for none, or once dismissed. */
  get splitCopy(): SplitCopy | null {
    return this.splitHidden ? null : this.copyOf
  }

  /** The same, whether or not its note was dismissed. */
  get copyOf(): SplitCopy | null {
    return this.split && this.split.session === this.state?.sessionId ? this.split : null
  }

  dismissSplit() {
    this.splitHidden = true
  }

  /** Looks at whether the conversation just opened is a copy of the file asked for, in use elsewhere. Nothing waits for it, and an omp that cannot say changes nothing. */
  async checkSplit(asked: string, cwd = this.cwd) {
    if (!asked || !this.localSession || samePath(asked, this.localSession)) return
    try {
      const found = await svc.SessionSplit(this.id, asked)
      if (found?.of) {
        this.split = { ...found, asked, cwd }
        this.splitHidden = false
      } else await svc.FollowSchedule(this.id, asked)
    } catch {
      /* not known: nothing to say */
    }
  }

  /** What the tab shows as its name: the title an extension set, else the conversation's. */
  get label(): string {
    return this.extensionTitle || this.title
  }

  /**
   * Puts an extension's widget in place, or takes it away when it has no
   * lines. One that changes keeps its place among the others.
   */
  private setWidget(key: unknown, lines: unknown, placement: unknown) {
    if (typeof key !== 'string') return
    const text = Array.isArray(lines) ? lines.map(String) : []
    const i = this.widgets.findIndex((w) => w.key === key)
    if (!text.length) {
      if (i >= 0) this.widgets.splice(i, 1)
      return
    }
    const w: Widget = { key, lines: text, placement: placement === 'belowEditor' ? 'belowEditor' : 'aboveEditor' }
    if (i >= 0) this.widgets[i] = w
    else this.widgets.push(w)
  }

  get title(): string {
    if (this.dormant) return this.dormant.title || t('tab.newConversation')
    if (this.state?.sessionName) return this.state.sessionName
    // The list's own name, as long as the session is the same: after a compaction the conversation here no longer starts at its first message.
    if (this.fileTitle && this.fileTitleOf === this.state?.sessionFile) return truncate(this.fileTitle, 48)
    // A /guided-goal without an idea says nothing of the conversation: the answer to its first question does.
    const text = (m: Msg) => mentionText(contentText(m.content), m.mentions)
    const messages = this.transcript.messages
    const first = messages.find((m) => (m.role === 'user' && text(m) !== GUIDED_GOAL) || isBtwInject(m))
    if (first) return truncate(text(first).split('\n')[0], 48)
    // A conversation that is all goal turns: its objective.
    const mark = messages.find((m) => m.mark?.kind === 'goal')?.mark
    const objective = this.goal?.goal.objective ?? (mark?.kind === 'goal' ? mark.objective : '')
    if (objective) return truncate(goalLine(objective).split('\n')[0], 48)
    return messages.some((m) => m.role === 'user') ? GUIDED_GOAL : t('tab.newConversation')
  }

  /** The call an approval request is about; null when it is not one or the call is unknown. */
  approvalTargetOf(req: UiRequest): ApprovalTarget | null {
    return approvalTarget(req, this.transcript, this.subagents.list)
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

  /** What closing this tab would lose, asked about before it closes. */
  get closeRisks(): CloseRisk[] {
    const risks: CloseRisk[] = []
    if (this.busy) risks.push('reply')
    if (this.subagents.running > 0 || this.tansDue.length) risks.push('subagents')
    if (this.shellRunning) risks.push('shell')
    if (this.jobs.beside) risks.push('jobs')
    if (this.ui.length) risks.push('request')
    if (this.queue.steering.length || this.queue.followUp.length) risks.push('queue')
    if (!this.draft.empty) risks.push('draft')
    return risks
  }

  /** Something still works for this tab: the agent, or subagents an abort left running. */
  get working(): boolean {
    return this.busy || this.subagents.running > 0
  }

  /**
   * Where the conversation stands, the one state the tab, its sidebar row,
   * the header and the composer show: a pending request first, as only you
   * can move it on; subagents still running then show apart, as a count.
   */
  get phase(): TabPhase {
    if (this.ui.length) return 'needsYou'
    if (this.closed || this.attention === 'error') return 'failed'
    if (this.pause.on) return this.pause.settling ? 'pausing' : 'paused'
    if (this.working || this.restarting) return 'running'
    if (this.queue.steering.length || this.queue.followUp.length) return 'queued'
    if (this.attention === 'done') return 'done'
    return 'idle'
  }

  /** Asks the pending request to take the focus: a call's card points to it this way. */
  reachRequest() {
    this.requestReach++
  }

  /** The composer is closed: omp stopped, or is restarting. */
  get blocked(): boolean {
    return !!this.closed || !!this.restarting
  }

  /**
   * omp takes an address such as `session://<id>` in a prompt as a mention.
   * None says so: its state has had these shortcuts since shortly after it does.
   */
  get takesAddresses(): boolean {
    return Array.isArray(this.state?.continueShortcuts)
  }

  /** omp's label for an address in the messages here, those an edit took off the screen too. */
  mentionLabel(url: string): string | undefined {
    for (const t of [this.transcript, this.draft.edit?.before]) {
      for (const m of t?.messages ?? []) {
        const found = m.mentions?.find((x) => x.url === url)
        if (found) return found.name
      }
    }
  }

  /** Nothing runs or waits for an answer, background jobs included: omp can start again without losing anything. */
  get free(): boolean {
    return this.idle && !this.jobs.running && !this.jobs.checking
  }

  /** Nothing runs, a shell command of the user's included, or waits for an answer but, maybe, background jobs. */
  get idle(): boolean {
    return !this.dormant && !this.asleep && !this.blocked && !this.working && !this.tansDue.length && !this.shellRunning && !this.loading && !this.moving && !this.context.running && !this.goalBusy && !this.btwRunning && !this.planReview.active && this.ui.length === 0
  }

  /**
   * omp can end until the tab shows again, as far as this side knows: nothing
   * runs or waits, and the conversation is in a file here to go on from.
   */
  get sleepy(): boolean {
    const goal = this.goal?.goal.status === 'active' || this.goal?.goal.status === 'budget-limited'
    const queued = this.queue.steering.length + this.queue.followUp.length > 0
    return !this.host && this.free && !this.jobs.waiting && !queued && !this.loop && !goal && !this.pause.on && !this.reloadWanted && !!this.state?.sessionFile && this.transcript.messages.length > 0
  }

  /** The tab sleeps, and what omp reads as it starts is read when it wakes. */
  get sleeping(): boolean {
    return this.asleep && !this.waking
  }

  /** omp ended, for nothing went on here: everything on screen stays as it is. */
  onSlept() {
    this.asleep = true
    this.waking = false
    this.jobs.stop()
    this.advisor.reset()
    this.reloadWanted = null
  }

  /** Starts the omp of a tab that sleeps, as it shows again. */
  async wake() {
    if (!this.asleep || this.waking) return
    this.waking = true
    try {
      await svc.WakeTab(this.id)
    } catch (e) {
      this.toast('error', errorText(e))
    }
  }

  /**
   * A new omp serves the tab after it slept. What shows stays, and nothing is
   * said of it. changed: the conversation went on somewhere else meanwhile, and
   * is read again; newSession: its file is gone.
   */
  async onWoke(state: unknown, changed: boolean, newSession: boolean, planLost = '') {
    takenOver(this.transcript)
    this.restarting = null
    const asked = this.localSession
    this.state = state ?? {}
    this.pause.stateRead(this.state)
    this.advisor.stateRead()
    void this.checkSplit(asked)
    await this.keepEdit(newSession)
    this.loop = loopFrom(this.state.loop)
    this.mcp.started()
    this.plugins.started()
    this.locals.started()
    this.forge.started()
    void this.approval.load()
    void this.loadCommands()
    this.keepShown()
    if (changed || newSession) {
      this.subagents.clear()
      await this.loadHistory()
      if (newSession) addNote(this.transcript, 'error', t('tab.restartedNewSession'))
      this.noteReopened()
    } else {
      this.subagents.past()
      void this.loadEntries()
      void this.refresh(true)
    }
    const change = this.approval.takeChange()
    if (change !== null) addNote(this.transcript, 'info', change ? t('approval.changedTab', { mode: t(`approval.mode.${change}`) }) : t('approval.backToProfile'))
    this.notePlanLost(planLost)
    this.awake()
  }

  private awake() {
    this.asleep = this.waking = false
    for (const go of this.awaited.splice(0)) go()
  }

  /** Waits for a tab that sleeps to have its omp, and what it reads of the conversation; false when it has none. */
  async ready(): Promise<boolean> {
    void this.wake()
    await new Promise<void>((go) => this.awaited.push(go))
    return !this.closed
  }

  /** Extensions show again what they do as omp starts; what one of before no longer does goes. */
  private keepShown() {
    this.shown.clear()
    setTimeout(() => {
      this.widgets = this.widgets.filter((w) => this.shown.has('widget ' + w.key))
      for (const key of Object.keys(this.statuses)) if (!this.shown.has('status ' + key)) delete this.statuses[key]
      if (!this.shown.has('title')) this.extensionTitle = ''
    }, SHOWN_WAIT_MS)
  }

  /** omp has to start again and can now, which would end a pause: with jobs running, only when the user was told that they end. */
  get reloadDue(): boolean {
    const r = this.reloadWanted
    return !!r && !this.pause.on && (endsJobs(r) ? this.idle : this.free)
  }

  /** Starts omp again on the session, for what reloadWanted says. */
  async reloadNow() {
    const reason = this.reloadWanted
    this.reloadWanted = null
    this.reloading = reason
    if (endsJobs(reason)) await this.jobs.endAll()
    try {
      await svc.ReloadTab(this.id)
    } catch (e) {
      this.reloading = null
      const said = { credentials: 'accounts.reloadFailed', update: 'update.reloadFailed', mcp: 'mcp.reloadFailed', plugins: 'plugins.reloadFailed' } as const
      this.toast('error', t(said[reason?.kind ?? 'credentials'], { error: errorText(e) }))
    }
  }

  async loadHistory() {
    this.cancelOlder()
    this.loading = true
    this.retryNote = null
    const entries = this.loadEntries(true)
    try {
      const msgs = (await svc.Messages(this.id)) as any[]
      this.transcript = fromHistory(msgs ?? [])
      await this.subagents.load(msgs ?? [])
    } catch (e) {
      this.toast('error', t('tab.historyFailed', { error: errorText(e) }))
    } finally {
      this.loading = false
    }
    // Shakes and goal changes are in the entries only: their dividers go after
    // the messages they followed.
    await entries
    // And so is what a command changed that ended in the background.
    this.addJobs(this.entries)
    this.marksDue = null
    if (this.entriesMore) void this.placeMarksLater(this.transcript, this.leafId)
    else this.placeMarks(this.transcript, this.tree)
    void this.refresh(true)
  }

  private placeMarks(t: Transcript, tree: SessionTree) {
    const marks = tree.marksAfter()
    if (!marks.size) return
    insertMarks(
      t,
      (m) => {
        const id = tree.entryOf(m)
        return id ? marks.get(id) : undefined
      },
      // Those before every message wait for the first one.
      this.hasOlder ? [] : marks.get(''),
    )
  }

  /** The dividers up to leaf, once the entries that tell of them are all read: those made since are here already. */
  private async placeMarksLater(t: Transcript, leaf: string) {
    this.marksDue = t
    while (this.marksDue === t && this.entriesMore) await this.filled()
    if (this.marksDue !== t || this.transcript !== t) return
    this.marksDue = null
    this.above++
    this.placeMarks(t, new SessionTree(this.entries, leaf))
    this.addJobs(this.entries)
  }

  /** Waits for more of the first entries of a session on another machine; or for their reading to stop. */
  private filled(): Promise<void> {
    return new Promise((go) => this.fillWaits.push(go))
  }

  /** There are no first entries to read, or they are not of this conversation any more. */
  private stopFilling() {
    this.fillRun++
    this.filling = this.entriesMore = false
    for (const go of this.fillWaits.splice(0)) go()
  }

  /** Reads the first entries of a session on another machine, from the last ones up. */
  private async fillEntries() {
    const run = ++this.fillRun
    this.filling = true
    this.entriesMoreError = ''
    const publish = (chunks: Entry[][]) => {
      this.entries = [...chunks.toReversed().flat(), ...this.entries]
      for (const go of this.fillWaits.splice(0)) go()
    }
    let chunks: Entry[][] = []
    let count = 0
    let first = this.entries[0]?.id
    try {
      for (let more = !!first; more; ) {
        const r = await svc.OlderEntries(this.id, first)
        if (run !== this.fillRun) return
        const got = (r?.entries ?? []) as Entry[]
        more = !!r?.more && got.length > 0
        chunks.push(got)
        count += got.length
        first = got[0]?.id ?? first
        // The tree is made anew each time: as much as it has, unless someone waits for them.
        if (more && count < this.entries.length && !this.loadingOlder) continue
        this.entriesMore = more
        publish(chunks)
        chunks = []
        count = 0
      }
    } catch (e) {
      if (run !== this.fillRun) return
      this.entriesMoreError = errorText(e)
      publish(chunks)
    }
    this.filling = false
  }

  /**
   * Loads messages of before the first one here, above it: a page of the
   * session, and others while they have none of this branch; or as many as it
   * takes to have the entry to. They are to be read: omp's context does not
   * change. False when they did not come, or the conversation is another by then.
   */
  async loadOlder(to = ''): Promise<boolean> {
    if (this.loadingOlder || this.loading || this.moving || !this.hasOlder) return false
    const run = ++this.olderRun
    const shown = this.transcript
    const gone = () => run !== this.olderRun || this.transcript !== shown
    this.loadingOlder = true
    try {
      if (this.asleep && !(await this.ready())) return false
      const pages: FullEntry[][] = []
      const cut = new Set<string>()
      let top = this.start
      for (let done = false; !done && !gone(); ) {
        const ids = this.tree.before(top)
        // On another machine, which those are may be still to be read.
        if (!ids.some((id) => this.tree.shows(id)) && this.entriesMore) {
          if (!this.filling) void this.fillEntries()
          await this.filled()
          if (this.entriesMoreError) throw new Error(this.entriesMoreError)
          continue
        }
        if (!ids.length) break
        const page = await this.pageUpTo(ids, gone)
        if (!page) break
        // omp has none of them any more.
        if (!page.entries.length) {
          top = this.tree.before(top)[0]
          break
        }
        if (page.cut) cut.add(page.entries[0].id)
        pages.unshift(page.entries)
        top = page.entries[0].id
        done = to ? this.tree.place(top) <= this.tree.place(to) : page.entries.some((e) => entryShows(e))
      }
      if (gone()) return false
      this.addOlder(pages.flat(), top, cut)
      return true
    } catch (e) {
      if (!gone()) this.toast('error', t('older.failed', { error: errorText(e) }))
      return false
    } finally {
      if (run === this.olderRun) this.loadingOlder = false
    }
  }

  /** The page of the session with the last of ids, entries of this branch: the branches are mixed in it. */
  private async pageUpTo(ids: string[], gone: () => boolean): Promise<{ entries: FullEntry[]; cut: boolean } | null> {
    let before = this.entries[this.entries.findLastIndex((e) => e.id === ids.at(-1)) + 1]?.id ?? ''
    for (;;) {
      const page = await svc.EntryPage(this.id, before, ids.slice(-PAGE_ENTRIES))
      if (gone()) return null
      const entries = (page?.entries ?? []) as FullEntry[]
      if (entries.length || !page?.more || !page.first) return { entries, cut: !!page?.cut }
      before = page.first
    }
  }

  private addOlder(entries: FullEntry[], top: string, cut: Set<string>) {
    const t = this.transcript
    this.above++
    prependEntries(t, entries, cut)
    t.top = top
    if (this.marksDue !== t) {
      const marks = this.tree.marksAfter()
      const ids = new Set(entries.map((e) => e.id))
      insertMarks(t, (m) => (m.entry && ids.has(m.entry) ? marks.get(m.entry) : undefined), this.hasOlder ? [] : marks.get(''))
    }
    this.subagents.older(entries.map((e) => entryMessage(e, cut.has(e.id))))
    this.addJobs(this.entries)
  }

  /** What is on its way of before is of a conversation that is changing: it does not go in. */
  cancelOlder() {
    this.olderRun++
    this.loadingOlder = false
  }

  /**
   * Reads omp's / commands. An update that arrives meanwhile is newer and
   * stays; a failed read leaves the list as it was, for the next update.
   */
  async loadCommands() {
    const seq = this.commandsSeq
    try {
      const r = (await call(this.id, 'get_available_commands')) as { commands?: SlashCommand[] } | null
      if (seq === this.commandsSeq && r?.commands) {
        this.commands = r.commands
        this.dirs.open(this.state?.sessionId ?? '')
      }
    } catch {
      // The catalog also comes as available_commands_update.
    }
  }

  private addJobs(entries: Entry[]) {
    addJobChanges(this.transcript.tools, entries.flatMap((e) => e.changes ?? []))
  }

  /** Reads the session's entries: the new ones since the last read, or all of them. */
  loadEntries(all = false): Promise<void> {
    this.entryLoad = this.entryLoad.then(async () => {
      let since = all ? '' : (this.entries.at(-1)?.id ?? '')
      for (;;) {
        try {
          const r = await svc.Entries(this.id, since)
          // A whole reading has what the one of the first entries got so far.
          if (!since) this.fillRun++
          this.entries = since ? [...this.entries, ...(r?.entries ?? [])] : (r?.entries ?? [])
          this.leafId = r?.leafId ?? ''
          this.entriesError = ''
          this.paged = !!r?.paged
          if (!since) this.entriesMore = !!r?.more
          if (this.entriesMore && (!since || !this.filling)) void this.fillEntries()
          else if (!this.entriesMore) this.stopFilling()
          // On another machine, only they say what a command changed that ended in the background.
          this.addJobs(r?.entries ?? [])
          return
        } catch (e) {
          if (!since || failureCode(e) !== 'unknown_since') {
            this.entriesError = errorText(e)
            return
          }
          // Another session took the tab's place (new or switched session): read it whole.
          since = ''
        }
      }
    })
    return this.entryLoad
  }

  /** Pins a message, under its first heading or line. */
  pin(entryId: string, text: string): Promise<void> {
    return this.setLabel(entryId, headline(text))
  }

  /** Unpins a message; with the last one, their panel goes. */
  async unpin(entryId: string) {
    await this.setLabel(entryId)
    if (this.side === 'pins' && !this.pins.length) this.side = null
  }

  /** Has omp record a label, none to clear it. omp sends no event of it: what shows is what the entries then say. */
  private async setLabel(entryId: string, label?: string) {
    if (this.pinning) return
    this.pinning = true
    try {
      if (this.asleep && !(await this.ready())) return
      await call(this.id, 'set_label', label ? { entryId, label } : { entryId })
      await this.loadEntries()
      if (this.entriesError) this.toast('error', t('tree.failed', { error: this.entriesError }))
    } catch (e) {
      this.toast('error', t(label ? 'pins.pinFailed' : 'pins.unpinFailed', { error: errorText(e) }))
    } finally {
      this.pinning = false
    }
  }

  /** The whole text of an entry, in the blocks it was written in: the entries only have its start. */
  entryText(entryId: string): Promise<string[]> {
    let text = this.entryTexts.get(entryId)
    if (!text) {
      const at = this.entries.findIndex((e) => e.id === entryId)
      text = svc.EntryText(this.id, entryId, this.entries[at - 1]?.id ?? '').then((r) => r ?? [])
      text.catch(() => this.entryTexts.delete(entryId))
      this.entryTexts.set(entryId, text)
    }
    return text
  }

  /** The message of an entry in the conversation as it shows; none for one compacted or on another branch. */
  messageOf(entryId: string): Msg | undefined {
    return this.transcript.messages.find((m) => m.role !== 'toolResult' && this.tree.entryOf(m) === entryId)
  }

  /** The key of each entry's message in the conversation as it shows; a compaction's is its divider. */
  messageKeys(): Map<string, string> {
    const keys = new Map<string, string>()
    for (const m of this.transcript.messages) {
      if (m.role === 'toolResult') continue
      if (m.entry) {
        keys.set(m.entry, m.key)
        continue
      }
      const recorded = m.role === 'compactionSummary'
      const live = m.role === 'contextMark' && (m.mark?.kind === 'compact' || m.mark?.kind === 'handoff')
      const id = recorded || live ? this.tree.compactionAt(m.timestamp ?? 0, recorded) : this.tree.entryOf(m)
      if (id && !keys.has(id)) keys.set(id, m.key)
    }
    return keys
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
   * conversation reloads as on reopen. Gives where the session was too, and the
   * images of the prompt. Null when the move did not happen.
   */
  async navigate(entryId: string, summarize = false): Promise<Move | null> {
    if (this.asleep && !(await this.ready())) return null
    const block = this.branchBlock
    if (block) {
      this.toast('warning', block)
      return null
    }
    this.cancelOlder()
    this.moving = summarize ? 'summarizing' : 'moving'
    try {
      await this.loadEntries()
      const back = this.leafId
      const before = this.transcript
      const msg = before.messages.find((m) => this.tree.entryOf(m) === entryId)
      // Where it is already, the leaf may be a label: to omp, the point above it is another one.
      const at = this.tree.get(entryId)
      const here = entryId === this.tree.leafId && at?.role !== 'user' && at?.type !== 'custom_message'
      const r = (await call(this.id, 'navigate_tree', { entryId: here ? back : entryId, summarize })) as any
      if (r?.cancelled) return null
      if (r?.editorText != null && !msg && this.tree.get(entryId)?.images) this.toast('warning', t('branch.imagesLeft'))
      await this.reload()
      return { editorText: r?.editorText && typedPrompt(r.editorText), images: msg ? this.imagesOf(msg) : [], back, before }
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
    this.subagents.clear()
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
    const r = id && (await this.navigate(id))
    if (r) this.startEdit(id, r, r.editorText ?? contentText(msg.content))
  }

  /** The composer takes a message the conversation went back to before; the draft is kept until the edit ends. */
  private startEdit(target: string, { images, back, before }: Move, text: string) {
    this.draft.startEdit({ target, back, before, at: this.tree.tip, session: this.state?.sessionId ?? '' }, text, images)
  }

  /** Goes to a point of the tree: a prompt there is edited. False when the move did not happen. */
  async moveTo(entryId: string, summarize = false): Promise<boolean> {
    const r = await this.navigate(entryId, summarize)
    if (!r) return false
    if (r.editorText != null) this.startEdit(entryId, r, r.editorText)
    else this.draft.endEdit()
    return true
  }

  /** Gives the edit up: the conversation is again where it was before it, and the draft is back. */
  async cancelEdit() {
    const edit = this.draft.edit
    if (!edit || !(await this.navigate(edit.back))) return
    keepTail(this.transcript, edit.before)
    this.draft.endEdit()
  }

  /**
   * An omp that opens the conversation may be at another point of it than the
   * edit under way: it goes back there before the conversation is read. The
   * edit ends when it cannot.
   */
  async keepEdit(newSession = false) {
    if (!this.draft.edit) return
    await this.loadEntries(true)
    const edit = this.draft.edit
    if (!edit) return
    if (!newSession && !this.entriesError && this.tree.get(edit.target) && this.tree.get(edit.back)) {
      if (this.tree.tip === edit.at) return
      this.moving = 'moving'
      try {
        const r = (await call(this.id, 'navigate_tree', { entryId: edit.target, summarize: false })) as { cancelled?: boolean } | null
        if (!r?.cancelled) return
      } catch {
        // The conversation is read where it is.
      } finally {
        this.moving = ''
      }
    }
    this.draft.endEdit()
  }

  /** Sends a prompt again: back to before it, as a new branch. */
  async retry(msg: Msg) {
    const id = this.tree.entryOf(msg)
    if (!id) return
    const r = await this.navigate(id)
    if (!r) return
    this.draft.endEdit()
    await this.send(r.editorText ?? contentText(msg.content), 'prompt', this.imagesOf(msg))
  }

  /**
   * Has omp try again the turn its end cut short (/retry), where it is: the
   * tools left without an answer may run again.
   */
  async retryTurn() {
    const note = this.retryNote
    if (!note || this.busy || this.branchBlock) return
    if (this.pausedAtRest && !(await this.pause.set(false))) return
    this.busy = true
    this.tracker.sent()
    this.followEnd()
    void this.approval.load()
    try {
      const refused = await this.outputs.refusal({ message: '/retry' })
      if (refused === null) return
      const nothing = refused.trim() === 'Nothing to retry.'
      if (nothing) this.retryNote = null
      addNote(this.transcript, 'info', nothing ? t('cut.nothing') : refused)
    } catch (e) {
      addNote(this.transcript, 'error', errorText(e))
    }
    void this.refresh()
  }

  /** Shows another branch at a prompt: its newest point becomes the leaf. */
  async switchBranch(promptId: string) {
    // A branch whose prompt was never answered ends at the prompt, which comes back to the composer.
    await this.moveTo(this.tree.branchLeaf(promptId))
  }

  /**
   * Copies the conversation up to entryId into a new session file and returns
   * it, for a new tab, with why plan mode, on here, is off there ('' when it is
   * not). This tab stays where it is, in the mode it is in.
   */
  async forkAt(entryId: string): Promise<SessionCopy | null> {
    const block = this.branchBlock
    if (block) {
      this.toast('warning', block)
      return null
    }
    try {
      return await this.copyTo(entryId)
    } catch (e) {
      this.toast('error', errorText(e))
      return null
    }
  }

  /** Copies the conversation as it stands, as forkAt does; why it did not, for the one who asked to say. */
  async forkHere(): Promise<SessionCopy | string> {
    if (this.branchBlock) return this.branchBlock
    await this.loadEntries()
    if (this.branchBlock || this.entriesError) return this.branchBlock ?? this.entriesError
    try {
      return (await this.copyTo(this.tree.tip)) ?? t('branch.cancelled')
    } catch (e) {
      return errorText(e)
    }
  }

  /** The copy, null when an extension cancelled it; throws in the user's words. */
  private async copyTo(entryId: string): Promise<SessionCopy | null> {
    // Here the Go side mends omp's copy; it cannot reach a file on another machine.
    if (this.host && this.tree.labelled(entryId)) throw new Error(t('branch.copyPinned'))
    this.moving = 'moving'
    try {
      const r = await svc.ForkTab(this.id, entryId, this.leafId ?? '')
      if (!r.file) return null
      if (r.problem) this.toast('error', t('branch.failed', { error: r.problem }))
      if (!this.blocked) await this.reload()
      this.notePlanLost(r.planLost)
      return { file: r.file, planLost: r.copyPlanLost }
    } catch (e) {
      void this.reload()
      throw new Error(branchError(e))
    } finally {
      this.moving = ''
    }
  }

  /** Reads omp's state; load: after opening, a branch move or a restart, not a change seen live. */
  async refresh(load = false) {
    const loopSeq = this.loopSeq
    const reviews = this.advisor.heard
    const pauses = this.pause.heard
    const asked = this.transcript
    try {
      const next = await call(this.id, 'get_state')
      // Of a conversation being left, or left since: the one that took its place is read after it shows.
      if (this.startingOver || this.transcript !== asked) return
      // omp sends no event for plan mode: a change seen live leaves its divider where the conversation is.
      const planned = this.state?.planModeEnabled
      const planning = next?.planModeEnabled
      if (!load && !this.planReview.lent && planned != null && planning != null && planned !== planning) addMark(this.transcript, { kind: 'plan', on: !!planning })
      this.state = next
      this.advisor.stateRead(reviews)
      this.pause.stateRead(next, pauses)
      this.queue = {
        steering: this.state?.queuedMessages?.steering ?? [],
        followUp: this.state?.queuedMessages?.followUp ?? [],
      }
      this.busy = !!this.state?.isStreaming || this.state?.isSettled === false
      // Seen live, the frames say it: a state read before the agent woke can come after its start.
      if (load) this.jobs.waiting = !!this.state?.hasPendingAsyncWork && !this.state?.isStreaming
      this.setTodos(phasesFrom(this.state?.todoPhases), !load)
      this.setGoal(goalFrom(this.state?.goal), false)
      if (loopSeq === this.loopSeq) this.loop = loopFrom(this.state?.loop)
      // A new session (opened, reopened, started anew) has its own side questions.
      const session = this.state?.sessionId ?? ''
      if (session !== this.btwSession) {
        this.btwSession = session
        void this.loadBtw()
      }
      // Another session took the tab's place: the message edited is not in it.
      if (this.draft.edit?.session && this.draft.edit.session !== session) this.draft.endEdit()
      this.dirs.open(session)
      void this.loadFileTitle(this.state?.sessionFile)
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
   * Reads what the conversation list calls the session, once per file and again
   * while it has no name (a new session's file appears with its first message).
   */
  private async loadFileTitle(file?: string) {
    if (!file || this.host) return
    if (file !== this.fileTitleOf) {
      this.fileTitleOf = file
      this.fileTitle = ''
    } else if (this.fileTitle || this.fileTitleLoading) return
    this.fileTitleLoading = true
    try {
      const title = await svc.SessionTitle(this.id, file)
      if (this.fileTitleOf === file) this.fileTitle = (title ?? '').split('\n')[0].trim()
    } catch {
      /* the list's name is only a better one than the first message here */
    } finally {
      this.fileTitleLoading = false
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
    if (this.planMode) return t('goal.plan')
    return null
  }

  /** Whether omp is in plan mode: the agent only reads and writes its plan. */
  get planMode(): boolean {
    return !!this.state?.planModeEnabled
  }

  /** Why plan mode cannot be turned on or off now, or null: omp refuses it under a goal, and it waits for the reply. */
  get planBlock(): string | null {
    if (this.blocked) return t('goal.closed')
    if (this.goal) return t('plan.goal')
    if (this.working || this.loading || this.moving) return t('plan.busy')
    return null
  }

  /** Turns plan mode on or off with /plan; omp's answer goes to a toast only when it refused. */
  async setPlanMode(on: boolean): Promise<boolean> {
    if (this.planBlock || this.planMode === on) return this.planMode === on
    return this.switchMode(on ? '/plan on' : '/plan off', () => this.planMode === on, t('plan.failed'))
  }

  /** omp can ask about the newest plan again, and has not already. */
  get planReviewOffered(): boolean {
    return !this.planReview.active && this.commands.some((c) => c.name === PLAN_REVIEW && c.source === 'builtin')
  }

  /** The call that proposed the conversation's last plan, when the user did not approve it since and can review it; '' for none. */
  get refusedPlan(): string {
    const plan = this.transcript.plan
    return plan?.refused && this.planReviewOffered ? plan.call : ''
  }

  /** /plan-review as typed: no line of it while its question is open; what omp says in place of it shows under the command. */
  private async typedReview() {
    if (this.planReview.active) return this.reachRequest()
    const transcript = this.transcript
    const said = await this.planReview.typed()
    if (said === null || this.transcript !== transcript) return
    addCommand(transcript, `/${PLAN_REVIEW}`, said || t('plan.reviewFailed'))
    this.followEnd()
  }

  /** omp has the command that asks the agent to commit its own changes, and there are some in the repository it works on. */
  get commitOffered(): boolean {
    return this.changes.agentChanged && !!modesOf(this.commands, 'commit')
  }

  /** A commit can be asked for now: not during a reply, nor while a message is edited, which has the conversation at an earlier point. */
  get canCommit(): boolean {
    return !this.branchBlock && !this.draft.edit
  }

  /** Asks the agent to commit what it changed, as /commit typed: what omp refuses shows under the command. */
  async commit() {
    if (this.commitOffered && this.canCommit) await this.send(COMMIT)
  }

  /** omp has loop mode: one without it would take /loop as a prompt. */
  get loopOffered(): boolean {
    return !!this.loop || !!modesOf(this.commands, 'loop')
  }

  /** Turns the loop on, waiting for the next message; false when omp refused, which a toast says. */
  async startLoop(form: LoopForm): Promise<boolean> {
    if (this.blocked || this.loop || !this.loopOffered) return false
    return this.runLoop(loopCommand(form), true)
  }

  /** Ends the loop; a turn of it under way goes on to its end. */
  async stopLoop() {
    if (this.blocked || !this.loop) return
    await this.runLoop('/loop off', false)
  }

  /** Runs a /loop command; false when the loop is not as asked after it. */
  private runLoop(line: string, on: boolean): Promise<boolean> {
    return this.switchMode(line, () => !!this.loop === on, t('loop.failed'))
  }

  /**
   * Runs a command that turns a mode on or off, its output out of the
   * conversation. When the mode is not as asked after it, a toast has what omp
   * said, or failed when it said nothing.
   */
  private async switchMode(line: string, asked: () => boolean, failed: string): Promise<boolean> {
    // The output is waited for: frames come in batches, so it can be behind the answer to the command and the state after it.
    const said = await this.outputs.text(line)
    await this.refresh()
    const done = asked()
    if (!done) this.toast(said ? 'warning' : 'error', said || failed)
    return done
  }

  /** omp's model presets, from get_state: their names and the one the conversation is on; none on an omp before 19.9.0. */
  get presets(): { names: string[]; active: string | null } {
    const p = this.state?.modelPresets
    return { names: p?.names ?? [], active: p?.active ?? null }
  }

  /**
   * Puts the conversation on a model preset, or on none with null. What omp says
   * is a toast; whether it was done is the preset omp has active after it.
   */
  async switchPreset(name: string | null): Promise<boolean> {
    if (this.switchingPreset || this.blocked) return false
    this.switchingPreset = true
    try {
      const said = await this.outputs.text(name === null ? '/modelpreset clear' : `/modelpreset switch ${name}`)
      await this.refresh()
      const done = said !== null && this.presets.active === name
      this.toast(done ? 'info' : 'error', said || t('presets.failed'))
      return done
    } finally {
      this.switchingPreset = false
    }
  }

  /** Sets a goal: the agent starts on it at once, or after the reply in progress. */
  async createGoal(objective: string, tokenBudget?: number): Promise<boolean> {
    if (this.goalBlock || !objective.trim()) return false
    if (this.pausedAtRest && !(await this.pause.set(false))) return false
    return this.goalCommand({ op: 'create', objective: objective.trim(), ...(tokenBudget ? { token_budget: tokenBudget } : {}) })
  }

  /** omp has the interview that sets a goal: one without it would take /guided-goal as a prompt. */
  get guidedGoalOffered(): boolean {
    return !!modesOf(this.commands, 'guided-goal')
  }

  /**
   * Has the agent ask what the goal needs, one question per reply, and set it
   * at the end: from there on it is a conversation like any other. It starts
   * at once, or after the reply in progress. False when omp refused, which a
   * toast says.
   */
  async guideGoal(idea: string): Promise<boolean> {
    if (this.goalBlock || this.goalBusy || !this.guidedGoalOffered) return false
    if (this.pausedAtRest && !(await this.pause.set(false))) return false
    const queued = this.busy
    this.goalBusy = true
    if (!queued) {
      this.busy = true
      this.tracker.sent()
    }
    try {
      const refused = await this.outputs.refusal(promptParams(guidedGoalCommand(idea), [], queued ? 'followUp' : 'prompt'))
      if (refused === null) return true
      this.toast('error', t('goal.failed', { error: refused }))
    } catch (e) {
      this.toast('error', t('goal.failed', { error: errorText(e) }))
    } finally {
      this.goalBusy = false
    }
    void this.refresh()
    return false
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
   * beside a reply in progress and never enters the conversation. Whether the
   * model may draft an instruction for the conversation is omp's btw.inject
   * setting. Returns the topic it runs in.
   */
  async askBtw(question: string, topic?: string): Promise<string | null> {
    if (this.blocked || !question.trim()) return null
    if (this.btwRunning) {
      this.toast('warning', t('btw.busy'))
      return null
    }
    try {
      const r = (await call(this.id, 'btw', { question: question.trim(), ...(topic ? { recordId: topic } : {}) })) as { record?: unknown } | null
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

  /** Stops omp from trying the request again; the turn itself goes on as it was. */
  async stopRetry() {
    try {
      await call(this.id, 'abort_retry')
    } catch (e) {
      this.toast('error', errorText(e))
    }
  }

  dismiss(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id)
  }

  /** Nothing goes on here that a message pipa sends by itself would cut into, or be taken for a part of. */
  get takesScheduled(): boolean {
    const queued = this.queue.steering.length + this.queue.followUp.length > 0
    return !this.host && this.idle && !queued && !this.loop && !this.pause.on && this.goal?.goal.status !== 'active' && !this.jobs.waiting && !this.draft.edit && !this.reloadWanted && !this.reloading && !this.held && !this.startingOver
  }

  /** what hears how the scheduled message under way ends */
  private scheduledEnd: ((how: 'done' | 'failed') => void) | null = null

  /**
   * Has the Go side send a scheduled message here; ended hears how its turn
   * went. The composer, and where the conversation is scrolled to, stay as they
   * are. error: why it was refused.
   */
  async runScheduled(id: string, ended: (how: 'done' | 'failed') => void): Promise<{ sent: boolean; error: string }> {
    this.busy = true
    this.tracker.sentScheduled()
    this.scheduledEnd = ended
    void this.approval.load()
    let error = ''
    try {
      if (await svc.RunSchedule(this.id, id)) return { sent: true, error }
    } catch (e) {
      error = errorText(e)
      addNote(this.transcript, 'error', error)
    }
    this.scheduledEnd = null
    this.busy = false
    void this.refresh()
    return { sent: false, error }
  }

  private hearScheduled() {
    const how = this.tracker.takeScheduledEnd()
    if (!how) return
    const ended = this.scheduledEnd
    this.scheduledEnd = null
    if (how !== 'stopped') ended?.(how)
  }

  handle(frame: any) {
    const ev = this.tracker.frame(frame)
    this.hearScheduled()
    // Side questions never touch the conversation.
    const btw = btwFrame(this.btw, frame)
    if (btw) {
      this.btw = btw
      if (ev) this.onAttention(ev)
      return
    }
    if (ev) this.onAttention(ev)
    if (this.pause.frame(frame)) return
    if (startsJob(frame)) this.jobs.started()
    if (frame.type === 'agent_start') void this.changes.read()
    else if (frame.type === 'agent_end') this.changes.refresh(300, true)
    this.changes.toolFrame(frame, '')
    const todos = todoFrame(frame)
    if (todos === 'reload') void this.refresh()
    else if (todos === 'clear') void this.refresh().then(() => this.hideClosedTodos())
    else if (todos) this.setTodos(todos, true)
    // A shake's marker message only tells the shake worked; the context state
    // takes it (ContextState.shaken).
    if (frame.type?.startsWith('message_') && frame.message?.role === 'custom' && frame.message.customType === MARKER && frame.message.details?.trigger === 'shake') {
      this.context.shaken(frame.message.details.tokensBefore)
      return
    }
    const move = frame.type === 'message_start' && moveOf(frame.message)
    if (move) this.goTo(move.to)
    if (applyEvent(this.transcript, frame)) {
      if (frame.type === 'message_end' && frame.message?.role === 'assistant' && frame.message.stopReason === 'error') {
        const error = frame.message.errorMessage || t('tab.modelError')
        addNote(this.transcript, 'error', this.accounts ? lentError(error, this.host) : error)
      }
      const tan = frame.type === 'message_end' ? tanOf(frame.message) : null
      if (tan) this.subagents.tan(tan)
      if (tan) this.tanStarted(tan.work)
      if ((tan?.end || (frame.type === 'message_end' && frame.message?.customType === ASYNC_RESULT)) && (this.jobs.open || this.jobs.running)) void this.jobs.load()
      return
    }
    switch (frame.type) {
      case 'agent_start':
        this.planReview.agentStarted()
        this.busy = true
        this.retryNote = null
        this.looping = true
        this.activity = ''
        this.autoRetry = null
        this.jobs.resumed()
        break
      case 'turn_end':
        // omp has no event for a usage limit reached: get_state says it, read each turn.
        void this.refresh()
        break
      case 'agent_end':
        this.looping = false
        this.jobs.waiting = frame.awaitingAsyncWork === true
        if (frame.isTerminal !== false || frame.yielded) settle(this.transcript, this.jobs.waiting)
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
        this.jobs.sessionSettled()
        this.activity = ''
        this.autoRetry = null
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
      case 'config_update':
        setTimeout(() => this.configSeq++, CONFIG_SAVE_MS)
        break
      case 'goal_updated': {
        const g = frame.goal
        this.setGoal(goalFrom(frame.state ?? (g ? { enabled: g.status === 'active' || g.status === 'budget-limited', mode: 'active', goal: g } : null)), true)
        break
      }
      case 'loop_updated':
        this.loopSeq++
        this.loop = loopFrom(frame.loop)
        break
      case 'available_commands_update':
        this.commandsSeq++
        this.commands = frame.commands ?? []
        this.dirs.open(this.state?.sessionId ?? '')
        break
      case 'command_output':
        // Commands like /usage run at once, even during a reply, so their
        // output comes before that of an action sent after them.
        if (this.saidMove(frame.text ?? '') || saysDispatched(frame.text ?? '')) break
        if (saysFailed(frame.text ?? '')) {
          this.tanStarted()
          this.commandOutput(frame.text)
          break
        }
        if (!this.outputs.take(frame) && !this.context.finish(frame.text ?? '')) {
          this.dirs.seen(frame.text ?? '')
          this.commandOutput(frame.text ?? '')
        }
        break
      case 'notice':
        if (frame.source === TAN) this.tanStarted()
        // One that fails may go on reviewing what came since.
        if (frame.source === 'advisor') this.advisor.changed()
        this.toast(frame.level ?? 'info', frame.message ?? '')
        break
      case 'extension_error':
        this.toast('error', t('tab.extensionError', { path: frame.extensionPath, error: frame.error }))
        break
      case 'rpc_frame_error':
        this.toast('warning', t('tab.eventDropped'))
        break
      case 'auto_compaction_start':
        this.cancelOlder()
        this.activity = t('tab.compacting')
        break
      case 'manual_compaction_start':
        this.cancelOlder()
        this.activity = t('tab.compacting')
        this.context.compactionStart(frame.mode)
        break
      case 'auto_compaction_end':
        this.cancelOlder()
        this.activity = ''
        void this.refresh()
        break
      case 'manual_compaction_end':
        this.cancelOlder()
        this.activity = ''
        this.context.compactionEnd(!!frame.result, !!frame.aborted)
        void this.refresh()
        break
      case 'auto_retry_start':
        this.activity = t('tab.retrying', { attempt: frame.attempt ?? '', max: frame.maxAttempts ?? '' })
        this.autoRetry = { attempt: Number(frame.attempt) || 0, max: Number(frame.maxAttempts) || 0, until: Date.now() + (Number(frame.delayMs) || 0), error: String(frame.errorMessage ?? '') }
        break
      case 'auto_retry_end':
        this.activity = ''
        this.autoRetry = null
        if (frame.success === false && frame.finalError) this.toast('error', String(frame.finalError))
        break
      case 'retry_fallback_applied':
        this.toast('info', frame.reason ? t('tab.fallbackReason', { from: frame.from ?? '', to: frame.to ?? '', reason: frame.reason }) : t('tab.fallback', { from: frame.from ?? '', to: frame.to ?? '' }))
        break
      case 'retry_fallback_succeeded':
        // The model that answered is the fallback: the chip reads it from the state.
        void this.refresh()
        break
      case 'advisor_catchup_start':
        this.activity = this.advisor.catchupStart(frame.advisors)
        break
      case 'advisor_catchup_end':
        if (this.advisor.catchupEnd(this.activity)) this.activity = ''
        break
      case 'advisor_reviewing_changed':
      case 'advisor_yielded':
      case 'advisor_cost_changed':
        this.advisor.event(frame)
        break
      case 'extension_ui_request':
        this.handleUi(frame)
        break
      case 'subagent_lifecycle':
        if (this.subagents.isOfLeft(frame)) break
        this.subagents.lifecycle(frame.payload)
        break
      case 'subagent_progress': {
        if (this.subagents.isOfLeft(frame)) break
        const { agent, assignment, progress } = frame.payload ?? {}
        this.subagents.progress(frame.payload)
        // During a reply omp keeps its message of a /tan until the end: the card is made of what the
        // agent says. One a message woke once it ended has no assignment.
        if (agent === TAN && assignment && progress?.id) {
          noteTan(this.transcript, { id: progress.id, work: assignment })
          this.tanStarted(assignment)
        }
        break
      }
      case 'subagent_event':
        if (this.subagents.isOfLeft(frame)) break
        this.subagents.event(frame.payload)
        if (startsJob(frame.payload?.event)) this.jobs.started()
        this.changes.toolFrame(frame.payload.event, `${frame.payload.id}/`)
        break
    }
  }

  /** omp took the conversation to another folder; its message, a divider, comes next. */
  private goTo(cwd: string) {
    // The command that did it stands over the divider.
    const slash = this.slashSent[0]
    if (slash && !slash.key) slash.key = addCommand(this.transcript, slash.text)
    if (!slash) this.worktreeMoved?.()
    this.moveUnsaid = cwd
    if (cwd === this.cwd) return
    this.inFolder(cwd)
    // The folder's own config counts from now on.
    void this.approval.load()
  }

  /** The tab's folder is another one: what was read of the one before goes. */
  private inFolder(cwd: string) {
    this.cwd = cwd
    this.changes.moved()
    this.dirs.moved()
  }

  /** Whether an output is only the command's word for the move the divider shows. Its warnings and errors come apart. */
  private saidMove(text: string): boolean {
    if (!this.moveUnsaid || !text.startsWith('Moved to ') || !text.includes(this.moveUnsaid) || text.trim().includes('\n')) return false
    this.moveUnsaid = ''
    return true
  }

  /** The tab was opened for a suggestion: its prompt waits in the composer. */
  takeSuggestion(s: Suggestion) {
    this.suggested = s
    this.draft.write(s.prompt)
  }

  /** omp can take the conversation to a worktree: it has /wt, and the tab's own folder is in a git repository. */
  get worktreeOffered(): boolean {
    return !this.host && !this.dormant && !this.blocked && this.changes.inRepo && this.commands.some((c) => c.name === 'wt' && c.source === 'builtin')
  }

  /** The tab's folder is in a linked git worktree, as git says, and omp can take the conversation back to the main folder. */
  get worktreeRemovable(): boolean {
    return !this.host && !this.dormant && !this.blocked && !!this.changes.status?.main && this.commands.some((c) => c.name === 'move' && c.source === 'builtin')
  }

  /**
   * The Go side had omp take the conversation to a folder. omp's message, the
   * divider, comes in a batch a moment after that answer, and is waited for so
   * that what is said next goes under it; one without messages gets none.
   */
  async broughtTo(cwd: string) {
    for (let i = 0; i < 10 && cwd !== this.cwd && this.transcript.messages.length; i++) await new Promise((r) => setTimeout(r, 50))
    if (cwd === this.cwd) return
    this.inFolder(cwd)
    void this.approval.load()
    void this.refresh()
  }

  /**
   * Has omp take the conversation to a new worktree (/wt), on a branch of this
   * name or of one omp picks for "". Null as soon as it moved, or why it did
   * not. What omp warns of goes to the conversation, after the divider.
   */
  toWorktree(branch: string): Promise<string | null> {
    if (this.moving) return Promise.resolve(t('branch.moving'))
    // One line: what is typed stays the command's argument.
    const { sessionId, sessionFile } = this.state ?? {}
    const line = `/wt ${branch.replace(/[\r\n]+/g, ' ').trim()}`.trim()
    return new Promise((resolve) => {
      let moved = false
      const said: string[] = []
      const warn = (text: string) => addNote(this.transcript, 'command', text)
      const take = (text: string) => {
        if (parseDirs(text)) return NOT_MINE
        if (!moved) said.push(text)
        // Others' may come from here on, while the repository's hook runs and after it.
        else if (text.startsWith('Warning:')) warn(text)
        else return NOT_MINE
        return false
      }
      const onMoved = () => {
        moved = true
        this.worktreeMoved = null
        // The divider goes in first: the frame that says it is still being handled.
        queueMicrotask(() => said.forEach(warn))
        resolve(null)
      }
      this.worktreeMoved = onMoved
      const over = (error: string) => {
        if (this.worktreeMoved === onMoved) this.worktreeMoved = null
        resolve(error)
      }
      const run = this.outputs.during(line, take, () => moved || said.length > 0)
      this.held++
      const free = () => {
        this.held--
      }
      run.then(free, free)
      run.then(
        async () => {
          // With messages queued omp goes on with them first, and says that it moved only after that reply:
          // the session is in another file by then. What it said of the move shows until the divider comes.
          const now = moved || !sessionFile ? null : await call(this.id, 'get_state').catch(() => null)
          if (!moved && now?.sessionId === sessionId && now?.sessionFile && now.sessionFile !== sessionFile) onMoved()
          over(said.join('\n') || t('worktree.failed'))
        },
        (e) => over(errorText(e)),
      )
    })
  }

  private handleUi(req: any) {
    switch (req.method) {
      case 'notify':
        this.toast(req.notifyType ?? 'info', req.message ?? '')
        return
      case 'setStatus':
        this.shown.add('status ' + req.statusKey)
        if (req.statusText) this.statuses[req.statusKey] = req.statusText
        else delete this.statuses[req.statusKey]
        return
      case 'setWidget':
        this.shown.add('widget ' + req.widgetKey)
        this.setWidget(req.widgetKey, req.widgetLines, req.widgetPlacement)
        return
      case 'setTitle':
        // A blank title gives the conversation's back.
        this.shown.add('title')
        this.extensionTitle = String(req.title ?? '').trim()
        return
      case 'set_editor_text':
        this.editorText = req.text ?? ''
        return
      case 'open_url':
        this.toast('info', req.instructions || t('tab.loginLink'), req.url)
        return
      case 'cancel':
        this.setUi(this.ui.filter((u) => u.id !== req.targetId))
        this.planReview.closed(req.targetId)
        return
    }
    this.planReview.requested(req)
    this.ui.push(req)
  }

  /** The pending requests now; what was done in the ones that left goes with them. */
  private setUi(next: UiRequest[]) {
    this.ui = next
    for (const id of this.requestDrafts.keys()) if (!next.some((u) => u.id === id)) this.requestDrafts.delete(id)
  }

  async answer(id: string, response: Record<string, any>) {
    this.planReview.answering(id, response)
    try {
      await svc.Respond(this.id, { id, ...response })
      this.setUi(this.ui.filter((u) => u.id !== id))
      this.planReview.answered(id, response)
    } catch (e) {
      this.planReview.unanswered(id)
      this.toast('error', errorText(e))
    }
  }

  /** Sends a message; false when omp refused it (the error is noted in the conversation). */
  async send(text: string, mode: 'prompt' | 'steer' | 'followUp' = 'prompt', images: Attachment[] = []): Promise<boolean> {
    if (this.asleep && !(await this.ready())) return false
    if (this.moving) {
      this.toast('warning', t('branch.moving'))
      return false
    }
    if (text.trim() === `/${PLAN_REVIEW}` && !images.length && (this.planReviewOffered || this.planReview.active)) {
      await this.typedReview()
      return true
    }
    if (this.pausedAtRest && !(await this.pause.set(false))) return false
    const slash = text.trimStart().startsWith('/') ? { text: text.trim(), key: null as string | null } : null
    if (slash) this.slashSent.push(slash)
    // The mode the agent's tools are approved in may have changed outside pipa: read beside the send, never ahead of it.
    void this.approval.load()
    const tans = new Set(Object.keys(this.transcript.tans))
    try {
      if (mode === 'prompt' && this.busy) mode = 'steer'
      if (mode === 'prompt') {
        this.busy = true
        this.tracker.sent()
        this.followEnd()
      }
      const r = (await call(this.id, 'prompt', promptParams(text, images, mode))) as { agentInvoked?: boolean } | null
      // A slash command omp ran itself (/shake, /compact) starts no turn, so no
      // frame says it is over. omp records no message for it: the command shows
      // here, over its output if it gave one. One it made a prompt of (a skill,
      // a custom command) shows as the message omp records.
      if (r?.agentInvoked === false) {
        // A /tan may have its card already, in place of the command.
        const work = slash && tanWork(slash.text)
        const shown = !!work && Object.entries(this.transcript.tans).some(([id, key]) => !tans.has(id) && this.transcript.messages[this.transcript.index[key]]?.tan?.work === work)
        if (slash && !slash.key && !shown) slash.key = addCommand(this.transcript, slash.text)
        if (work && !shown && this.commands.some((c) => c.name === TAN && c.source === 'builtin')) this.awaitTan(work)
        void this.refresh()
      }
      return true
    } catch (e) {
      addNote(this.transcript, 'error', errorText(e))
      void this.refresh()
      return false
    } finally {
      if (slash) this.slashSent.splice(this.slashSent.indexOf(slash), 1)
    }
  }

  /**
   * The reply ended in a pause, which ends before something that starts
   * another: omp would hold that one, a message of the user's unseen. During a
   * reply it stays, and what is sent waits in the queue.
   */
  private get pausedAtRest(): boolean {
    return this.pause.on && (!this.busy || this.jobs.waiting)
  }

  private awaitTan(work: string) {
    this.tansDue = [...this.tansDue, work]
    // omp gives up on a name well before.
    setTimeout(() => this.tanStarted(work), TAN_WAIT_MS)
  }

  /** A /tan that was due started, or omp refused one and did not say which: the first. */
  private tanStarted(work = this.tansDue[0]) {
    const i = this.tansDue.indexOf(work)
    if (i >= 0) this.tansDue = this.tansDue.toSpliced(i, 1)
  }

  /** The conversation's view goes to its end and follows it, now or when the tab shows again. */
  private followEnd() {
    this.view.following = true
    this.followRequest++
  }

  /** A shell command of the user's is running: what it printed is lost if its omp ends. */
  get shellRunning(): boolean {
    return this.shellKey != null
  }

  /**
   * Runs a shell command for the user (a ! in the composer; !! keeps its output
   * from the model). It shows at once, running, and is swapped for omp's answer
   * when the command ends. omp takes it while the agent answers and records it
   * ahead of the next message. False when it did not run: the text says why,
   * and the draft goes back.
   */
  async runShell(command: string, excluded: boolean): Promise<boolean> {
    if (this.asleep && !(await this.ready())) return false
    if (this.shellKey) {
      this.toast('warning', t('shell.running'))
      return false
    }
    if (this.moving) {
      this.toast('warning', t('branch.moving'))
      return false
    }
    const key = addShell(this.transcript, command, excluded)
    this.shellKey = key
    this.followEnd()
    try {
      this.shellAnswer = call(this.id, 'bash', { command, ...(excluded ? { excludeFromContext: true } : {}) })
      settleShell(this.transcript, key, await this.shellAnswer)
      return true
    } catch (e) {
      dropShell(this.transcript, key)
      this.toast('error', errorText(e))
      return false
    } finally {
      this.shellKey = null
      this.shellAnswer = null
    }
  }

  /** Cancels the shell command running; its answer says it was cancelled. */
  async abortShell() {
    try {
      await call(this.id, 'abort_bash')
    } catch (e) {
      this.toast('error', errorText(e))
    }
  }

  /**
   * Ends the commands that would outlive the tab's omp, before it ends: the
   * user's shell command and the background jobs. An omp that does not answer
   * is not waited for.
   */
  async endCommands() {
    const shell = this.shellAnswer
    await Promise.all([shell && within(Promise.allSettled([call(this.id, 'abort_bash'), shell]), SHELL_WAIT_MS), this.jobs.endAll()])
  }

  /**
   * A command's output in the conversation: under the / command it answers,
   * when one waits. The answer and the output travel apart and may arrive in
   * either order: one right after a command already shown is its own too.
   */
  private commandOutput(text: string) {
    const slash = this.slashSent[0]
    const prev = this.transcript.messages.findLast((m) => m.mark?.kind !== 'move')
    if (slash?.key) appendOutput(this.transcript, slash.key, text)
    else if (slash) slash.key = addCommand(this.transcript, slash.text, text)
    else if (prev?.role === 'command' && prev.command) appendOutput(this.transcript, prev.key, text)
    else addNote(this.transcript, 'command', text)
  }

  /** The context tokens get_state last gave. */
  get contextTokens(): number | undefined {
    return this.state?.contextUsage?.tokens
  }

  async abort() {
    try {
      const r = (await call(this.id, 'abort_and_restore_queue')) as RestoredQueue | null
      const back = [...(r?.steering ?? []), ...(r?.followUp ?? [])]
      this.draft.restore(
        back.map((m) => typedPrompt(m.text ?? '')).filter(Boolean),
        back.flatMap((m) => fromContent(m.images)),
        !!r?.imagesDropped,
      )
      // Stopped, nothing is left to hold, and the next message would be.
      if (this.pause.on) await this.pause.set(false)
    } catch (e) {
      this.toast('error', errorText(e))
    }
    settle(this.transcript, this.jobs.waiting)
    void this.refresh()
  }

  /**
   * Moves a follow-up message to the steering queue, so the agent reads it at
   * the next pause between tools. omp answers promoted: false when the message
   * was already delivered or is gone: nothing to report, the queue_update that
   * follows says where it stands.
   */
  async promoteQueued(message: string) {
    await this.command('promote_queued_message', { message })
  }

  /** Takes a message back from the queue into the draft, with its images. */
  async removeQueued(message: string, queue: 'steering' | 'followUp') {
    const r = (await this.command('remove_queued_message', { message, queue })) as RemovedQueued | undefined
    if (r?.removed) this.draft.restore([message], fromContent(r.images), !!r.imagesDropped)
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
   * omp's Fast mode, from get_state: on for the model family (enabled), in
   * effect for the requests (active), and whether the model takes it
   * (supported; an omp without the field says nothing, taken as no). None with
   * the accounts lent to another machine: the gateway drops it, and Slow too.
   */
  get fast(): { enabled: boolean; active: boolean; supported: boolean } {
    const s = this.accounts ? {} : (this.state ?? {})
    return { enabled: s.fastModeEnabled === true, active: s.fastModeActive === true, supported: s.fastModeSupported === true }
  }

  /** Turns Fast on or off; a refusal shows omp's error. */
  async setFastMode(enabled: boolean) {
    await this.command('set_fast_mode', { enabled })
  }

  /**
   * omp's Slow mode (/slow), from get_state: on for the active model, whether
   * the model takes it, and where it lives: "global" (a setting every session
   * shares) or "session"; "" when omp does not say.
   */
  get slow(): { enabled: boolean; supported: boolean; scope: 'session' | 'global' | '' } {
    const s = this.accounts ? {} : (this.state ?? {})
    return { enabled: s.slowModeEnabled === true, supported: s.slowModeSupported === true, scope: s.slowModeScope === 'global' || s.slowModeScope === 'session' ? s.slowModeScope : '' }
  }

  /** Turns Slow on or off; a refusal shows omp's error. The state is read again, which is how both switches show what omp did. */
  async setSlowMode(enabled: boolean) {
    await this.command('set_slow_mode', { enabled })
  }

  /**
   * omp stopped and attempt n of a restart is coming. Its dialogs and the
   * reply in progress die with it; so do the extensions' widgets and title,
   * which they set again in the new one.
   */
  onRestarting(attempt: number, max: number, reason: string) {
    if (!this.restarting) {
      this.lostReply = this.busy
      this.cutRuns = this.unanswered()
      // omp's own words (RpcOutputWriter), which the Go side reads in its log.
      this.unread = reason.includes('RPC output spool limit')
    }
    this.restarting = { attempt, max, reason: folderErrorText(reason, this.cwd) }
    this.closed = null
    this.folderGone = false
    this.widgets = []
    this.extensionTitle = ''
    this.stopped()
  }

  /**
   * A new omp serves the tab: reload what it knows, as when reopening a
   * conversation. planLost: why plan mode, on in the one before, is now off.
   * moveLost: why the file stayed where it was as the tab went on in another folder.
   */
  async onRestarted(state: unknown, newSession: boolean, planLost = '', moveLost = '') {
    // It is read again below, but stays when that fails.
    takenOver(this.transcript)
    const dropped = this.dropped
    this.dropped = null
    this.closed = null
    this.unsure = false
    const queue = this.queue
    const lost = this.lostReply
    const unread = this.unread
    const change = this.approval.takeChange()
    const reload = this.reloading
    this.reloading = null
    // It is read below: nothing goes out before.
    this.loading = true
    this.restarting = null
    this.mcp.started()
    this.plugins.started()
    this.locals.started()
    this.forge.started()
    const hadMessages = this.transcript.messages.some((m) => m.role === 'user' || isBtwInject(m))
    this.tracker.reopened()
    this.hearScheduled()
    this.lostReply = this.unread = false
    const file = this.localSession
    this.state = state ?? {}
    this.pause.stateRead(this.state)
    this.advisor.stateRead()
    void this.checkSplit(file)
    this.loop = loopFrom(this.state.loop)
    this.subagents.clear()
    void this.approval.load()
    void this.loadCommands()
    const before = this.transcript
    await this.keepEdit(newSession)
    await this.loadHistory()
    const calls = this.cutCalls()
    if (dropped) {
      this.reconnected(dropped, before, queue, newSession && hadMessages, calls)
      this.notePlanLost(planLost)
      return void this.planReview.restarted()
    }
    if (lost && this.transcript !== before) {
      keepTail(this.transcript, before)
      for (const m of this.transcript.messages) if (m.tan && !this.subagents.has(m.tan.id)) this.subagents.lostTan(m.tan, m.timestamp ?? 0)
    }
    // Asked for (an approval mode, new credentials, a new omp): its note says why.
    const asked = change !== null || reload !== null
    if (unread) this.noteLost(t('tab.restartedUnread'), calls, lost)
    else if (lost) this.noteLost(t('tab.restartedLost'), calls, true)
    else if (!asked) addNote(this.transcript, 'info', t('tab.restarted'))
    else if (change !== null) addNote(this.transcript, 'info', change ? t('approval.changedTab', { mode: t(`approval.mode.${change}`) }) : t('approval.backToProfile'))
    else if (reload?.kind === 'update') addNote(this.transcript, 'info', t('update.tabReloaded', { version: reload.version }))
    else if (reload?.kind === 'mcp') addNote(this.transcript, 'info', t('mcp.tabReloaded'))
    else if (reload?.kind === 'plugins') addNote(this.transcript, 'info', t('plugins.tabReloaded'))
    else addNote(this.transcript, 'info', t('accounts.tabReloaded'))
    // A tab started over before its first message loses nothing: no need to say so.
    if (newSession && (!asked || hadMessages)) addNote(this.transcript, 'error', t('tab.restartedNewSession'))
    if (!lost && !unread) this.noteReopened()
    this.noteMoveLost(moveLost)
    this.notePlanLost(planLost)
    void this.planReview.restarted()
  }

  /** Says that the agent may now edit files: the last word on a restart, a reopen or a fork, before the user sends anything. */
  notePlanLost(why: string) {
    if (why) addNote(this.transcript, 'error', `${t('plan.lost')}\n\n${why}`)
  }

  /** Says that omp left the conversation's file among those of the folder that is gone. */
  noteMoveLost(why: string) {
    if (why) addNote(this.transcript, 'error', `${t('gone.fileStayed')}\n\n${why}`)
  }

  /** Connected again to the host: what became of what was going on, once the conversation is read from there. */
  private reconnected(dropped: Dropped, before: Transcript, queue: TabState['queue'], fresh: boolean, calls: ToolRun[]) {
    const cut = this.tree.cut(dropped.busy)
    const seen = new Set(before.messages.map((m) => `${m.role} ${m.timestamp}`))
    const news = this.transcript.messages.filter((m) => !seen.has(`${m.role} ${m.timestamp}`))
    // The queue went with omp: what it had not given the agent is the user's to send again.
    const given = news.filter((m) => m.role === 'user').map((m) => contentText(m.content))
    const waiting = [...queue.steering, ...queue.followUp].filter((text) => !given.includes(text))
    if (waiting.length) this.draft.restore(waiting, [], false)
    if (this.transcript !== before && (cut || !news.length)) keepTail(this.transcript, before)
    addNote(this.transcript, 'info', t(dropped.busy && !cut && (news.length || dropped.partial) ? 'host.reconnectedEnded' : 'host.reconnected', { host: this.host }))
    this.noteCut(dropped, calls)
    if (waiting.length) addNote(this.transcript, 'info', t('host.queueBack'))
    if (fresh) addNote(this.transcript, 'error', t('tab.restartedNewSession'))
  }

  /** Says what the end of the omp before cut short on the host, if anything. */
  private noteCut(dropped?: Dropped, calls = lostCalls(this.transcript)) {
    const cut = this.tree.cut(dropped?.busy)
    const command = cut === 'command' || dropped?.alone || (cut && dropped?.command)
    if (cut || command) this.noteLost(t(command ? 'host.cutCommand' : 'host.cutReply', { host: this.host }), calls, dropped?.busy)
  }

  /**
   * Says that the conversation just read ends in a reply cut short. On this
   * machine only when omp has closed it as such: before, it may be a reply
   * that another omp is giving right now.
   */
  noteReopened() {
    if (this.host) this.noteCut()
    else if (this.tree.closedCut()) this.noteLost(t('cut.reopened'), lostCalls(this.transcript))
  }

  /** The calls under way: they have no answer yet. */
  private unanswered(): ToolRun[] {
    return Object.values(this.transcript.tools).filter((r) => !r.result && (r.status === 'pending' || r.status === 'running'))
  }

  /** The calls the end of omp left without an answer, as the conversation read since has them: one may have ended before omp did. */
  private cutCalls(): ToolRun[] {
    const lost = lostCalls(this.transcript)
    const ran = this.cutRuns.filter((r) => this.transcript.tools[r.id]?.status !== 'done' && !lost.some((l) => l.id === r.id))
    this.cutRuns = []
    return [...lost, ...ran]
  }

  /**
   * Notes a reply cut short, with the calls it left without an answer; omp may
   * be able to try it again. during: it was running when omp ended.
   */
  private noteLost(text: string, calls: ToolRun[], during = false) {
    const again = this.tree.retryable(during)
    if (calls.length) {
      const list = calls.map((c) => `${toolLabel(c.name)}: ${truncate(toolSummary(c.name, c.args, { status: 'pending' }).replace(/\s+/g, ' '), 160)}`)
      text += `\n\n${tn('cut.tools', calls.length)}\n${list.join('\n')}`
      if (again) text += `\n${tn('cut.again', calls.length)}`
    }
    addNote(this.transcript, 'error', text)
    if (again) this.retryNote = this.transcript.messages.at(-1)!.key
  }

  /** Why connecting again failed: the tab stays stopped, with what is on screen. */
  onReconnectFailed(error: string) {
    if (hostError(error)?.reason === 'cancelled') return
    this.unsure = unsure(error)
    const text = hostErrorText(error, this.host, this.cwd)
    this.closed = text
    const last = this.transcript.messages.at(-1)
    if (last?.role !== 'error' || last.content !== text) addNote(this.transcript, 'error', text)
  }

  /** omp stopped and could not be restarted. */
  onClosed(reason: string) {
    if (this.host) {
      const calls = Object.values(this.transcript.tools).some((r) => r.status === 'pending' || r.status === 'running')
      this.cutRuns = this.unanswered()
      this.dropped = { busy: this.busy, command: calls, alone: this.shellRunning || !!this.jobs.running, partial: calls || this.transcript.messages.some((m) => m.streaming) }
    }
    this.restarting = null
    this.lostReply = false
    if (this.host) reason = hostErrorText(reason, this.host, this.cwd)
    const folder = !this.host && folderError(reason) !== null
    this.folderGone = folder && folderGone(reason)
    if (folder) reason = folderErrorText(reason, this.cwd)
    this.closed = reason || t('app.exited')
    this.stopped()
    const ev = this.tracker.stopped(reason)
    if (ev) this.onAttention(ev)
    this.hearScheduled()
    let note = reason
    if (!this.host && !folder) note = reason ? t('app.processExitedReason', { reason }) : t('app.processExited')
    addNote(this.transcript, 'error', note)
    this.awake()
  }

  /** The gateway of this machine, which the tab's models come through, ended by itself: it is back, or will not be. */
  onGateway(up: boolean, detail: string) {
    addNote(this.transcript, up ? 'info' : 'error', up ? t('lent.gatewayBack') : `${t('lent.gatewayDown', { host: this.host })}\n\n${detail}`)
  }

  /** Starts omp again in this tab after it stopped for good. */
  async reopen() {
    try {
      await svc.RestartTab(this.id)
    } catch (e) {
      this.toast('error', folderErrorText(errorText(e), this.cwd))
    }
  }

  /** Starts omp again in another folder, as the tab's own is gone: the tab keeps all it has. */
  async continueIn(dir: string) {
    try {
      await svc.ContinueTab(this.id, dir)
      this.inFolder(dir)
    } catch (e) {
      this.toast('error', folderErrorText(errorText(e), dir))
    }
  }

  /** Has each /tan that ended during the reply, of which omp recorded nothing yet, tell so in its card. */
  private keepTans() {
    for (const { tan } of this.transcript.messages) {
      const s = tan && !tan.end ? this.subagents.byId[tan.id] : undefined
      if (tan && s && (s.status === 'completed' || s.status === 'failed')) tan.end = { failed: s.status === 'failed', report: s.report || lastSaid(s.transcript), durationMs: s.progress?.durationMs }
    }
  }

  /** What a dead omp leaves behind: nothing runs and nothing waits for an answer. */
  private stopped() {
    this.keepTans()
    this.cancelOlder()
    this.tansDue = []
    this.setUi([])
    this.planReview.stopped()
    this.pause.stopped()
    this.busy = false
    this.looping = false
    this.activity = ''
    this.loopSeq++
    this.loop = null
    this.jobs.stop()
    this.advisor.reset()
    this.switchingPreset = false
    this.dirs.reset()
    settle(this.transcript)
    this.subagents.abortRunning()
  }

  /** Starts a new conversation in the tab, unless an extension of omp cancels it. */
  async newSession() {
    if (this.asleep && !(await this.ready())) return
    if (this.startingOver) return
    this.startingOver = true
    const left = scheduleOf(this)
    try {
      const r = (await call(this.id, 'new_session')) as { cancelled?: boolean } | null
      if (r && !r.cancelled) {
        this.retryNote = null
        if (left && !left.paused) this.toast('info', t('schedule.left'))
        this.cancelOlder()
        this.transcript = newTranscript()
        // Those of the conversation left say nothing of this one.
        this.entries = []
        this.leafId = ''
        this.stopFilling()
        this.advisor.forgetReviews()
        this.subagents.leave()
        this.tracker.left()
        this.tansDue = []
        this.draft.endEdit()
        void this.loadEntries(true)
      }
    } catch (e) {
      this.toast('error', errorText(e))
    } finally {
      this.startingOver = false
    }
    // Only now: what changed with the conversation, plan mode off, is told in the new one.
    void this.refresh()
  }
}

/**
 * Starts omp again in each tab that wants it (new credentials, a new omp)
 * and is free; a tab at work, or with background jobs running, waits until
 * they are done. Run in an effect, it
 * runs again as they change.
 */
export function reloadFreeTabs(tabs: TabState[]) {
  for (const t of tabs) if (t.reloadDue) untrack(() => void t.reloadNow())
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
