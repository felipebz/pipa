<script lang="ts">
  import { mod } from '../lib/mac'
  import type { TabState } from '../lib/tab.svelte'
  import { REFUSED } from '../lib/lent'
  import { t, tn } from '../lib/i18n.svelte'
  import { call, errorText, svc, type GitRefs, type SessionSummary } from '../lib/bridge'
  import { draftFrom, insertChip, leads, rebase, serialize, snapSelection, type Chip, type ChipOption } from '../lib/chips'
  import { isAddress } from '../lib/addresses'
  import { chipTitle, conversationAddress, fullTitle } from '../lib/conversations.svelte'
  import { gitHits, rememberCommits, type GitHit } from '../lib/gitRefs.svelte'
  import { forgeAddress, type ForgeItem } from '../lib/forge.svelte'
  import { addressName, withNames } from '../lib/promptMentions'
  import { chatsFor, insertMention, mentionAt, spaced, withoutPrefix, type TitledKind } from '../lib/mentions'
  import { typedPrompt } from '../lib/typedPrompt'
  import { TAN } from '../lib/tan'
  import { argumentHint, codeParts, completion, findCommand, slashList, type SlashCommand, type SlashSubcommand } from '../lib/slash'
  import { keywordRanges, type MagicKeyword } from '../lib/magicKeywords'
  import { keywordsOn } from '../lib/magicSettings.svelte'
  import { modelOptions, modelTokenAt, resolveSelector, type ModelOption, type PickerRow } from '../lib/modelMentions'
  import { caretOffset } from '../lib/caret'
  import { bytes, relTime } from '../lib/format'
  import type { ComposerState } from '../lib/draft.svelte'
  import { FRAME_LIMIT, commandBytes, promptParams, type Attachment } from '../lib/images'
  import { copiedFileUris, transferFiles, withFiles, type FileAttachment } from '../lib/files'
  import { shellInput, shellMode, withExcluded } from '../lib/shellInput'
  import { dirname, shortPath } from '../lib/paths'
  import Icon from './Icon.svelte'
  import PauseButton from './PauseButton.svelte'
  import AttachmentStrip from './AttachmentStrip.svelte'
  import Suggestions from './Suggestions.svelte'
  import TodoPanel from './TodoPanel.svelte'
  import RunningSubagents from './RunningSubagents.svelte'
  import JobsPanel from './JobsPanel.svelte'
  import GoalBar from './GoalBar.svelte'
  import ExtensionWidgets from './ExtensionWidgets.svelte'
  import ComposerBar from './ComposerBar.svelte'
  import ShellBar from './ShellBar.svelte'

  import { tick, untrack } from 'svelte'
  import { prefs } from '../lib/prefs.svelte'

  let { tab, home = '', onOpenSubagent = () => {} }: { tab: TabState; home?: string; onOpenSubagent?: (id: string) => void } = $props()

  // Each tab gets its own composer (keyed in App), which starts from the tab's
  // draft and its sent messages.
  const { saved, sent: history } = untrack(() => tab.draft)
  let text = $state(saved.text)
  let ta: HTMLTextAreaElement
  let sel = $state(0)
  /** Moves the command chosen with the arrows; the list keeps it in view. */
  function moveSel(by: number) {
    sel = (sel + by + slash.length) % slash.length
  }
  let histPos = -1
  /** the draft ↑ left for the history, back when ↓ returns past the newest message */
  let parked: ComposerState | null = null
  let mirror = $state<HTMLDivElement>()
  /** the text starts with something pasted: a ! there is not a shell command, as in omp */
  let leadPasted = $state(saved.pasted ?? false)
  // Chips over the names of models (^) and conversations (@) in the text, sent as their tokens.
  let chips = $state<Chip[]>(saved.chips)
  /** the text the chips were placed in: they are drawn, and count, only while it is the text */
  let chipsText = $state(saved.text)
  const placed = $derived(chipsText === text ? chips : [])
  /** the text starts with a chip: whatever its name starts with, it is a message */
  const chipFirst = $derived(leads(placed))

  /** the text is a shell command: the box becomes a shell's. With an attachment it is a message, whatever it starts with. */
  const shell = $derived(tab.draft.images.length || tab.draft.files.length || chipFirst ? null : shellMode(text, leadPasted))

  /** Shows the command's output to the model, or keeps it from it: one sigil more or less, the caret where it was. */
  function setExcluded(excluded: boolean) {
    const next = withExcluded(text, excluded)
    const by = next.length - text.length
    const at = Math.max(0, ta.selectionStart + by)
    if (by) setDraft(next, rebase(chips, text, next, at))
    placeCaret(at)
  }

  $effect(() => {
    tab.draft.saved = { text, chips, pasted: leadPasted || undefined }
  })
  /** the chips of recent texts, for undo and redo to bring them back */
  const chipMemo = new Map<string, Chip[]>()

  function remember(t: string, c: Chip[]) {
    chipMemo.delete(t)
    chipMemo.set(t, c)
    if (chipMemo.size > 200) chipMemo.delete(chipMemo.keys().next().value!)
  }
  // The draft the composer starts from is one of them: undo brings it back whole after an Esc.
  remember(saved.text, saved.chips)

  /** Replaces the draft, and the chips in it. */
  function setDraft(t: string, c: Chip[] = []) {
    text = t
    chips = c
    chipsText = t
    remember(t, c)
    if (!t.trim()) leadPasted = false
  }

  async function pickerRows(query: string): Promise<PickerRow[]> {
    const r = (await call(tab.id, 'get_model_picker', { query, limit: 40 })) as { rows?: PickerRow[] } | null
    return r?.rows ?? []
  }

  async function lookupModel(selector: string): Promise<ModelOption | null> {
    const slash = selector.indexOf('/')
    if (slash <= 0) return null
    const colon = selector.lastIndexOf(':')
    try {
      return resolveSelector(selector, await pickerRows(colon > slash ? selector.slice(0, colon) : selector))
    } catch {
      return null
    }
  }

  /** What a token omp gave back mentions: a model it has, or an address, even one of what is gone. */
  async function lookup(token: string): Promise<ChipOption | null> {
    if (!token.startsWith('^')) return tab.takesAddresses && isAddress(token) ? { token, name: addressName(token, tab.mentionLabel(token)) } : null
    const m = await lookupModel(token.slice(1))
    return m && { token: `^${m.selector}`, name: m.name }
  }

  /**
   * Puts text omp gave back after prefix, its mentions as chips once what they
   * are of is known, unless the draft changed meanwhile.
   */
  async function loadDraft(prefix: string, given: string, prefixChips: Chip[] = []) {
    setDraft(prefix + given, prefixChips)
    if (!given.includes('^') && !given.includes('://')) return
    const d = await draftFrom(given, lookup)
    if (text !== prefix + given || !d.chips.length) return
    const moved = d.chips.map((c) => ({ ...c, start: c.start + prefix.length, end: c.end + prefix.length }))
    setDraft(prefix + d.text, [...prefixChips, ...moved])
    queueMicrotask(() => {
      ta?.setSelectionRange(text.length, text.length)
      resize()
    })
  }

  // set_editor_text lands here and replaces the draft.
  $effect(() => {
    if (tab.editorText != null) {
      void loadDraft('', tab.editorText)
      tab.editorText = null
      queueMicrotask(() => {
        resize()
        ta?.focus()
      })
    }
  })

  /** What the composer holds, and where in it the user is. */
  function holds(): ComposerState {
    const selection = ta ? { start: ta.selectionStart, end: ta.selectionEnd, dir: ta.selectionDirection } : null
    return { text, chips, pasted: leadPasted || undefined, selection, walk: histPos >= 0 && parked ? { at: history[histPos], parked } : null }
  }
  $effect(() => {
    const { draft } = tab
    draft.composer = holds
    return () => {
      if (draft.composer === holds) draft.composer = null
    }
  })

  // An edit starts or ends: the composer's content changes whole.
  $effect(() => {
    const p = tab.draft.placed
    if (!p) return
    untrack(() => {
      tab.draft.placed = null
      histPos = p.walk ? history.indexOf(p.walk.at) : -1
      parked = p.walk?.parked ?? null
      leadPasted = !!p.pasted
      if (p.fromOmp) void loadDraft('', p.text)
      else setDraft(p.text, p.chips)
      void tick().then(() => {
        const at = p.selection ?? { start: text.length, end: text.length, dir: 'none' as const }
        ta?.setSelectionRange(at.start, at.end, at.dir)
        syncCaret()
        resize()
        ta?.focus()
      })
    })
  })

  // Queued input taken back is added to the draft, not put in its place.
  $effect(() => {
    if (tab.draft.restored != null) {
      const prefix = text.trim() ? `${text.trimEnd()}\n\n` : ''
      void loadDraft(prefix, tab.draft.restored, prefix ? chips : [])
      tab.draft.restored = null
      queueMicrotask(() => {
        resize()
        ta?.focus()
      })
    }
  })

  // Back on a tab, the focus returns to the composer if it was there (a request waiting there too,
  // if it was left for the composer); after answering a dialog it comes to the composer.
  let shown = false
  $effect(() => {
    void tab.id
    queueMicrotask(() => resize())
    const req = tab.ui[0]
    const here = untrack(() => tab.view.composerFocused)
    const back = req ? here && tab.requestDrafts.get(req.id)?.focused === false : shown || here
    if (back) queueMicrotask(() => ta?.focus())
    shown = true
  })
  // Where the focus is in this tab's conversation and panels: the composer, or elsewhere.
  function focusMoved(e: FocusEvent) {
    const el = e.target as Element
    if (el.closest?.('.center, .side-slot')) tab.view.composerFocused = el === ta
  }

  // /btw is pipa's: it opens the side questions panel, and asks what follows it there.
  // /new too: omp has it in its terminal only, and would take it here for a message.
  // The rest is omp's catalog, as it is: nothing hidden or sent elsewhere.
  const btwCommand = $derived<SlashCommand>({ name: 'btw', description: t('btw.commandHint'), input: { hint: t('btw.commandInput') } })
  const newCommand = $derived<SlashCommand>({ name: 'new', description: t('app.newSessionHint') })
  const catalog = $derived<SlashCommand[]>([btwCommand, newCommand, ...tab.commands.filter((c: SlashCommand) => c.name !== 'btw' && c.name !== 'new' && !(tab.accounts && REFUSED.includes(c.name)))])
  const slashL = $derived(chipFirst ? null : slashList(text, catalog))
  const slash = $derived<(SlashCommand | SlashSubcommand)[]>(slashL?.items ?? [])
  /** the command's input hint, shown after "/name " while nothing follows */
  const argHint = $derived(slashL?.kind === 'subcommands' ? null : argumentHint(text, catalog))

  $effect(() => {
    void slash.length
    sel = 0
  })

  // @ mentions: what matches what follows the @ at the caret, each kind in its tab;
  // ^ mentions: the models matching what follows the ^.
  let caret = $state(0)
  /** root: the folder added to the conversation it is in; none for the tab's own */
  type FileHit = { path: string; dir: boolean; root?: string; chat?: undefined; git?: undefined; forge?: undefined }
  type Hit = FileHit | { chat: SessionSummary; git?: undefined; forge?: undefined } | { git: GitHit; chat?: undefined; forge?: undefined } | { forge: ForgeItem; chat?: undefined; git?: undefined }
  /** The tabs of the @ list, in order: another kind of mention is one more here, and its hits. */
  const MENTION_TABS = [
    { id: 'files', name: 'composer.tabFiles', none: 'composer.noFiles' },
    { id: 'chats', name: 'composer.tabChats', none: 'composer.noChats' },
    { id: 'git', name: 'composer.tabGit', none: 'composer.noGit' },
  ] as const
  type MentionTab = (typeof MENTION_TABS)[number]['id']
  /** total: how many match, for a tab that says it */
  type Found = Record<MentionTab, { list: Hit[]; total?: number }>
  /** the files and the conversations found, and what for: git's rows come apart, as they are read */
  type Looked = Pick<Found, 'files' | 'chats'> & { query: string | null }
  const NOTHING: Looked = { files: { list: [] }, chats: { list: [] }, query: null }
  let looked = $state.raw(NOTHING)
  const hits = $derived<Found>({ files: looked.files, chats: looked.chats, git: looked.query == null ? { list: [] } : gitFound(looked.query) })
  /** the tab chosen, until the list closes */
  let picked = $state<MentionTab>('files')
  /** what the repository has to mention, as read when the @ list last opened; null until then, or when it could not be read */
  let refs = $state.raw<GitRefs | null>(null)
  let refsRead = $state(false)
  const inRepo = $derived(refsRead ? !!refs?.repo : tab.changes.inRepo)
  let options = $state<ModelOption[]>([])
  let msel = $state(0)
  /** the @ or ^ whose popup Esc closed; it stays closed while the caret is in that mention */
  let dismissed = $state<number | null>(null)
  let popLeft = $state(0)
  // Neither means anything to a shell, where user@host and HEAD^ are its own.
  /** apart from the rest of the state, which changes all the time and would start the list over */
  const addresses = $derived(tab.takesAddresses)
  // On another machine only its omp can look: what it lists of the repository is all there is.
  const tabs = $derived(MENTION_TABS.filter((x) => (tab.host ? x.id === 'git' : x.id !== 'git' || inRepo)))
  const titled = $derived(addresses ? (['chats', 'git'] as TitledKind[]).filter((k) => tabs.some((x) => x.id === k)) : [])
  // Nor in a chip, whose name may have them, or from before one.
  const typed = <T extends { start: number }>(token: T | null) => (token && placed.some((c) => token.start < c.end && c.start < caret) ? null : token)
  const modelToken = $derived(tab.blocked || shell ? null : typed(modelTokenAt(text, caret)))
  const mention = $derived(tab.blocked || (tab.host && !addresses) || shell || modelToken ? null : typed(mentionAt(text, caret, titled, picked !== 'files')))
  const mentionTab = $derived(mention?.kind ?? (tabs.some((x) => x.id === picked) ? picked : tabs[0].id))
  const mentionOpen = $derived(
    !!mention && dismissed !== mention.start && (MENTION_TABS.some((x) => hits[x.id].list.length > 0 && !(x.id === 'files' && spaced(mention))) || (mentionTab === 'git' && forgeHolds(mention.query))),
  )
  /** the mention last looked for, as looked: an answer came for it, with something or not */
  let answered = $state('')
  const lookOf = (m: NonNullable<typeof mention>) => JSON.stringify([m.start, m.query, m.quote, m.kind])
  /** the @ list is on its way: its tabs change already */
  const mentionPending = $derived(addresses && !!mention && dismissed !== mention.start && answered !== lookOf(mention))
  const shownHits = $derived(hits[mentionTab].list)
  const hitKey = (h: Hit) => (h.chat ? conversationAddress(h.chat) : h.git ? h.git.url : h.forge ? forgeAddress(h.forge) : mentionPath(h))
  // Rows that come later leave the chosen one chosen, wherever it is now; another text or tab starts over.
  let listed: { of: unknown; tab: MentionTab; list: Hit[] } | null = null
  $effect.pre(() => {
    const now = { of: looked, tab: mentionTab, list: shownHits }
    untrack(() => {
      const was = listed
      listed = now
      if (was?.of !== now.of || was.tab !== now.tab || was.list === now.list || !was.list[msel]) return
      const chosen = hitKey(was.list[msel])
      msel = Math.max(0, now.list.findIndex((h) => hitKey(h) === chosen))
    })
  })
  const modelOpen = $derived(!!modelToken && dismissed !== modelToken.start && options.length > 0)
  const popStart = $derived(modelOpen ? modelToken!.start : mentionOpen ? mention!.start : null)
  let searches = 0
  let modelSearches = 0

  /** Follows the caret, keeping it and the selection off the inside of a chip. */
  function syncCaret() {
    if (!ta) return
    if (chips.length) {
      const [a, b] = snapSelection(chips, ta.selectionStart, ta.selectionEnd)
      if (a !== ta.selectionStart || b !== ta.selectionEnd) ta.setSelectionRange(a, b, ta.selectionDirection)
    }
    caret = ta.selectionStart
  }

  /** The text changed by typing, pasting, cutting, undo or redo: the chips follow it. */
  function edited(e: Event) {
    const kind = (e as InputEvent).inputType
    const next = ta.value
    const kept = (kind === 'historyUndo' || kind === 'historyRedo') && chipMemo.get(next)
    chips = kept || rebase(chips, chipsText, next, ta.selectionEnd)
    chipsText = next
    remember(next, chips)
    if (!next.trim()) leadPasted = false
    resize()
    syncCaret()
  }

  $effect(() => {
    const m = modelToken
    if (!m || dismissed === m.start) {
      options = []
      return
    }
    const n = ++modelSearches
    const timer = setTimeout(() => {
      modelOptions(m.query, pickerRows).then(
        (r) => {
          if (n !== modelSearches) return
          options = r
          msel = 0
        },
        () => n === modelSearches && (options = []),
      )
    }, 60)
    return () => clearTimeout(timer)
  })

  $effect(() => {
    const m = mention
    void tab.cwd // other files, once the conversation moved
    if (!m || dismissed === m.start) {
      if (!m && !modelToken) dismissed = null
      looked = NOTHING
      answered = ''
      return
    }
    const n = ++searches
    // All kinds show at once: a tab is empty only when nothing was found for it.
    const show = (files: FileHit[]) => {
      if (n !== searches) return
      answered = lookOf(m)
      const chats = untrack(() => chatHits(m))
      looked = { files: { list: files }, chats: { list: chats.list.map((chat) => ({ chat })), total: chats.total }, query: m.query }
      msel = 0
    }
    const timer = setTimeout(() => {
      if (tab.host) return show([])
      svc.MentionCandidates(tab.id, m.query).then(
        (r) => show(r ?? []),
        () => show([]),
      )
    }, 60)
    return () => clearTimeout(timer)
  })

  $effect(() => {
    if (!mentionOpen && !mentionPending) picked = 'files'
  })

  // The repository is read once as a mention starts, not at each key, and apart from the files.
  const mentioning = $derived(addresses && !!mention && dismissed !== mention.start)
  $effect(() => {
    void tab.cwd
    refs = null
    refsRead = false
  })
  $effect(() => {
    void tab.cwd
    if (!mentioning || tab.host) return
    let over = false
    const done = (r: GitRefs | null) => {
      if (over) return
      if (r?.repo) rememberCommits(r)
      refs = r
      refsRead = true
    }
    svc.GitRefs(tab.id).then(done, () => done(null))
    return () => (over = true)
  })
  /** git's own rows, then the pull requests and issues: these wait for the others, which are quick, and not the other way around. */
  function gitFound(query: string): Found['git'] {
    if (!tab.host && !refs?.repo) return { list: [] }
    const own = refs?.repo ? gitHits(refs, query) : { list: [], total: 0 }
    const forge = tab.forge.hits(query)
    return { list: [...own.list.map((git) => ({ git })), ...forge.map((forge) => ({ forge }))], total: own.total + forge.length }
  }
  // Nothing is asked of GitHub until the Git tab shows. What is typed in one on another machine may be a path there.
  const forgeQuery = $derived(mentioning && mentionTab === 'git' && !(tab.host && mention!.query.includes('/')) ? mention!.query : null)
  $effect(() => (forgeQuery == null ? undefined : tab.forge.want(forgeQuery)))
  /** The list stays open without rows: some may come, or it says what is missing. */
  function forgeHolds(query: string): boolean {
    const { forge } = tab
    return forgeQuery != null && (forge.searching(query) || (forge.loading && !tab.host) || (!!forge.trouble && !query))
  }
  /** What the Git tab says under its rows of the pull requests and issues it does not have. */
  const forgeNote = $derived.by(() => {
    if (forgeQuery == null) return ''
    const { trouble } = tab.forge
    if (!trouble) return tab.forge.loading || tab.forge.searching(forgeQuery) ? t('forge.looking') : ''
    if (trouble.why === 'failed') return t('forge.failed', { error: trouble.error })
    return tab.host ? t(`forge.${trouble.why}On`, { host: tab.host }) : t(`forge.${trouble.why}`)
  })

  /** Shows another tab of the @ list. The text loses the prefix of the one left, and for the files has its spaces in quotes. */
  function showTab(to: MentionTab) {
    if (!mention || to === mentionTab) return
    if (mention.kind || (to === 'files' && spaced(mention))) {
      const r = withoutPrefix(text, mention, caret, to === 'files')
      setDraft(r.text, rebase(chips, text, r.text, r.caret))
      placeCaret(r.caret)
    }
    picked = to
    msel = 0
  }

  function nextTab(by: number) {
    const at = tabs.findIndex((x) => x.id === mentionTab)
    showTab(tabs[(at + by + tabs.length) % tabs.length].id)
  }

  // The popup sits over the @ or ^, kept inside the box.
  $effect(() => {
    if (popStart == null || !ta) return
    const box = ta.closest('.box') as HTMLElement
    const x = caretOffset(ta, popStart).left + ta.getBoundingClientRect().left - box.getBoundingClientRect().left
    popLeft = Math.max(0, Math.min(x - 8, box.clientWidth - 440))
  })

  function placeCaret(at: number) {
    caret = at
    queueMicrotask(() => {
      ta.focus()
      ta.setSelectionRange(at, at)
      resize()
    })
  }

  /** The conversations to offer: the list is of this machine, as the tab is. */
  function chatHits(m: NonNullable<typeof mention>): { list: SessionSummary[]; total: number } {
    if (!addresses || tab.host) return { list: [], total: 0 }
    const file = tab.localSession
    return chatsFor(m, { cwd: tab.cwd, bucket: dirname(file), profile: tab.profile }, { id: tab.state?.sessionId ?? '', file })
  }

  /** the path a mention has: from the tab's folder, or whole when it is of an added one */
  const mentionPath = (hit: FileHit) => (hit.root ? `${hit.root.replace(/\/$/, '')}/${hit.path}` : hit.path)

  function chooseMention(hit: Hit) {
    if (!mention) return
    if (hit.chat) {
      chooseChip(mention, { token: conversationAddress(hit.chat), name: chipTitle(hit.chat) })
      return
    }
    if (hit.git) {
      chooseChip(mention, { token: hit.git.url, name: addressName(hit.git.url) })
      return
    }
    if (hit.forge) {
      const token = forgeAddress(hit.forge)
      chooseChip(mention, { token, name: addressName(token) })
      return
    }
    const r = insertMention(text, mention, mentionPath(hit), hit.dir)
    setDraft(r.text, rebase(chips, text, r.text, r.caret))
    placeCaret(r.caret)
  }

  function chooseModel(option: ModelOption) {
    if (modelToken) chooseChip(modelToken, { token: `^${option.selector}`, name: option.name })
  }

  function chooseChip(at: { start: number; end: number }, option: ChipOption) {
    picked = 'files'
    const r = insertChip(text, chips, at, option)
    setDraft(r.text, r.chips)
    placeCaret(r.caret)
  }

  function resize() {
    if (!ta) return
    const max = (260 * prefs.uiScale) / 100
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, max) + 'px'
    if (mirror) mirror.scrollTop = ta.scrollTop
  }
  // A new interface size changes the lines' height: the box fits them again.
  $effect(() => {
    void prefs.uiScale
    untrack(() => void tick().then(resize))
  })

  // omp's magic keywords in the text: what omp would apply on send. A command
  // omp runs itself sends no prompt; a skill or a prompt file sends its text.
  const prompting = $derived.by(() => {
    if (shell) return false
    if (chipFirst) return true
    const name = /^\/(\S+)/.exec(text)?.[1]
    const c = name ? findCommand(catalog, name) : undefined
    return !c || c.source === 'skill' || c.source === 'file'
  })
  const magic = $derived.by(() => {
    if (!prompting) return []
    return keywordRanges(text, keywordsOn(tab.host ? null : tab.profile)).filter((r) => !placed.some((c) => r.from < c.end && r.to > c.start))
  })
  /** each keyword the text has, once */
  const magicFound = $derived([...new Set(magic.map((r) => r.keyword))])

  // The chips and the keywords are drawn under the text, so the mirror has the textarea's text.
  const mirrorParts = $derived.by(() => {
    const marks: { start: number; end: number; token?: string; keyword?: MagicKeyword; sigil?: boolean }[] = [...placed]
    for (const r of magic) marks.push({ start: r.from, end: r.to, keyword: r.keyword })
    // The sigil stands where the prompt marker was, marked as one.
    if (shell) marks.push({ start: text.indexOf('!'), end: text.indexOf('!') + (shell === 'excluded' ? 2 : 1), sigil: true })
    if (!marks.length) return []
    marks.sort((a, b) => a.start - b.start)
    const out: { text: string; chip?: boolean; token?: string; keyword?: MagicKeyword; sigil?: boolean }[] = []
    let at = 0
    for (const m of marks) {
      out.push({ text: text.slice(at, m.start) }, { text: text.slice(m.start, m.end), chip: !m.keyword, token: m.token, keyword: m.keyword, sigil: m.sigil })
      at = m.end
    }
    out.push({ text: text.slice(at) + '\n' })
    return out
  })

  $effect(() => {
    if (mirrorParts.length) queueMicrotask(resize)
  })
  // The shell's text has its own size: the box fits it, and the usual one again after it.
  $effect(() => {
    void shell
    untrack(() => void tick().then(resize))
  })

  /** The title of the pull request or issue whose chip, drawn under the text, the mouse is over. */
  function chipHint(e: MouseEvent) {
    const over = [...(mirror?.querySelectorAll<HTMLElement>('mark[data-token]') ?? [])].find((m) =>
      [...m.getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom),
    )
    const title = over ? (tab.forge.item(over.dataset.token!)?.title ?? '') : ''
    if (ta.title !== title) ta.title = title
  }

  /** Backspace and Delete take a chip whole; the arrows step over it. */
  function chipKey(e: KeyboardEvent): boolean {
    const at = ta.selectionStart
    if (!chips.length || e.isComposing || at !== ta.selectionEnd || e.altKey) return false
    if (e.key === 'Backspace' || e.key === 'Delete') {
      const c = chips.find((c) => (e.key === 'Backspace' ? c.end : c.start) === at)
      // The selection is deleted as one edit, which undo brings back.
      if (c) ta.setSelectionRange(c.start, c.end)
      return false
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return false
    const c = chips.find((c) => (e.key === 'ArrowLeft' ? c.end : c.start) === at)
    if (!c) return false
    const to = e.key === 'ArrowLeft' ? c.start : c.end
    ta.setSelectionRange(to, to)
    caret = to
    e.preventDefault()
    return true
  }

  function submit(mode: 'prompt' | 'steer' | 'followUp' = 'prompt') {
    const typed = serialize(text, chips).trim()
    const images = tab.draft.images
    const files = tab.draft.files
    if (!typed && !images.length && !files.length) return
    const btw = /^\/btw(?:\s+([\s\S]*))?$/.exec(typed)
    if (btw && !images.length && !files.length) {
      history.unshift({ text, chips })
      histPos = -1
      parked = null
      setDraft('')
      tab.sideRequest = 'btw'
      if (btw[1]?.trim()) void tab.askBtw(btw[1])
      return
    }
    if (typed === '/new' && !images.length && !files.length) {
      history.unshift({ text, chips })
      histPos = -1
      parked = null
      setDraft('')
      void tab.newSession()
      return
    }
    // "/mcp" alone opens the servers screen, which runs omp's /mcp commands itself; with an argument it goes to omp.
    if (/^\/mcp$/.test(typed) && !images.length && !files.length && tab.mcp.available()) {
      history.unshift({ text, chips })
      histPos = -1
      parked = null
      setDraft('')
      tab.mcp.show()
      return
    }
    if (tab.accounts) {
      // With the accounts lent to a host, omp there can neither do these nor tell.
      const command = /^\/(\w+)(?:\s|$)/.exec(typed)?.[1] ?? ''
      if (REFUSED.includes(command)) {
        tab.toast('error', t('lent.noSpeed', { command }))
        return
      }
      if (/^\/usage$/.test(typed)) {
        setDraft('')
        tab.sideRequest = 'usage'
        return
      }
    }
    if (shell) {
      const run = shellInput(typed, leadPasted)
      // Only the sigil: the command is still to come.
      if (!run) return
      const sent = { text, chips }
      history.unshift(sent)
      const edit = leave()
      void tab.runShell(run.command, run.excluded).then((ok) => ok || (edit ? tab.draft.resumeEdit(edit) : recover(sent, [], [])))
      return
    }
    if (images.length && !tab.draft.imagesAllowed) {
      tab.toast('error', t('composer.imagesUnsupported'))
      return
    }
    // Text files go after the text: their paths as @ mentions omp reads, or their text in a block.
    const msg = withFiles(typed, files)
    const size = commandBytes('prompt', promptParams(msg, images, mode))
    if (size > FRAME_LIMIT) {
      tab.toast('error', t('composer.messageTooLarge', { size: bytes(size), limit: bytes(FRAME_LIMIT) }))
      return
    }
    const sent = { text, chips }
    if (typed) history.unshift(sent)
    const edit = leave()
    void tab.send(msg, mode, images).then((ok) => ok || (edit ? tab.draft.resumeEdit(edit) : recover(sent, images, files)))
  }

  /** What the composer holds was sent: it is left empty or, after an edit, with the draft from before it. */
  function leave() {
    histPos = -1
    parked = null
    const edit = tab.draft.endEdit()
    if (edit) return edit
    setDraft('')
    tab.draft.clearAttachments()
    queueMicrotask(resize)
    return null
  }

  /**
   * A message omp refused comes back: into an empty composer as it was, not
   * sent again; when something new was typed meanwhile, on request from a toast.
   */
  function recover(d: { text: string; chips: Chip[] }, images: Attachment[], files: FileAttachment[]) {
    if (!text.trim() && !chips.length && !tab.draft.images.length && !tab.draft.files.length) {
      setDraft(d.text, d.chips)
      tab.draft.setAttachments(images, files)
      queueMicrotask(resize)
      return
    }
    tab.toast('error', t('composer.sendFailed'), undefined, { label: t('composer.restoreDraft'), run: () => restore(d, images, files) })
  }

  /** Puts a refused message back after what the composer holds. */
  function restore(d: { text: string; chips: Chip[] }, images: Attachment[], files: FileAttachment[]) {
    const prefix = text.trim() ? `${text.trimEnd()}\n\n` : ''
    const moved = d.chips.map((c) => ({ ...c, start: c.start + prefix.length, end: c.end + prefix.length }))
    setDraft(prefix + d.text, [...(prefix ? chips : []), ...moved])
    tab.draft.addAttachments(images, files)
    queueMicrotask(resize)
  }

  /**
   * Files pasted go to the draft: those the page holds (a screenshot, a file
   * copied where the webview hands it over), or those a file manager put on
   * the clipboard as file:// URIs, which the Go side reads. Text pastes as text.
   */
  function paste(e: ClipboardEvent) {
    const files = transferFiles(e.clipboardData)
    if (files.length) {
      e.preventDefault()
      void tab.draft.attach(files)
      return
    }
    const uris = copiedFileUris(e.clipboardData)
    // Text pasted where the draft is still blank starts it: omp does not read a ! there as a shell command.
    if (!uris.length) {
      if (!text.slice(0, ta.selectionStart).trim() && e.clipboardData?.getData('text/plain').trim()) leadPasted = true
      return
    }
    e.preventDefault()
    void svc.ReadFiles(uris).then((r) => tab.draft.attachDropped(r ?? []))
  }

  async function pick() {
    try {
      await tab.draft.attachDropped((await svc.PickFiles()) ?? [])
    } catch (e) {
      tab.toast('error', errorText(e))
    }
  }

  function complete(i: number) {
    if (!slashL) return
    setDraft(completion(slashL, i))
    ta.focus()
  }

  /**
   * ↑ and ↓ walk the sent messages, newest first; -1 is the draft. Leaving the
   * draft parks it, text, chips and selection, and ↓ past the newest message
   * brings it back as it was. Edits to a message on the way are dropped, as in a shell.
   */
  function recall(i: number) {
    if (histPos < 0 && i >= 0) parked = holds()
    histPos = i
    if (i >= 0) {
      setDraft(history[i].text, history[i].chips)
      void tick().then(resize)
      return
    }
    const p = parked
    parked = null
    setDraft(p?.text ?? '', p?.chips ?? [])
    const at = p?.selection
    if (at)
      void tick().then(() => {
        ta.setSelectionRange(at.start, at.end, at.dir)
        syncCaret()
        resize()
      })
  }

  function key(e: KeyboardEvent) {
    if (tabs.length > 1 && (mentionPending || (mentionOpen && addresses)) && e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      nextTab(e.shiftKey ? -1 : 1)
      e.preventDefault()
      return
    }
    if ((modelOpen || mentionOpen) && e.key === 'Escape') {
      dismissed = popStart
      e.preventDefault()
      return
    }
    // In an empty tab Enter sends, as with no list.
    const count = modelOpen ? options.length : mentionOpen ? shownHits.length : 0
    if (count) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        msel = (msel + (e.key === 'ArrowDown' ? 1 : count - 1)) % count
        e.preventDefault()
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
        if (modelOpen) chooseModel(options[msel])
        else chooseMention(shownHits[msel])
        e.preventDefault()
        return
      }
    }
    if (chipKey(e)) return
    if (slash.length) {
      if (e.key === 'ArrowDown') {
        moveSel(1)
        e.preventDefault()
        return
      }
      if (e.key === 'ArrowUp') {
        moveSel(-1)
        e.preventDefault()
        return
      }
      if (e.key === 'Tab') {
        complete(sel)
        e.preventDefault()
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      // Enter completes a name being typed; one typed whole, or a command whose subcommands are
      // only offered (nothing typed after it), is sent as it is.
      if (slashL && text.trimEnd() !== completion(slashL, sel).trimEnd() && !(slashL.kind === 'subcommands' && text.endsWith(' '))) {
        complete(sel)
        return
      }
      submit(e.altKey ? 'followUp' : mod(e) ? 'steer' : 'prompt')
      return
    }
    // Walking the history, Esc first brings the parked draft back, never drops it.
    if (e.key === 'Escape' && histPos >= 0) {
      e.preventDefault()
      recall(-1)
      return
    }
    if (e.key === 'Escape' && text) {
      // Clears the draft first; a second Escape then stops a reply. Deleting
      // through the editor keeps Ctrl+Z able to bring the text back.
      e.preventDefault()
      ta.select()
      if (!document.execCommand('delete')) setDraft('')
      histPos = -1
      parked = null
      return
    }
    if (e.key === 'Escape' && tab.busy) {
      e.preventDefault()
      void tab.abort()
      return
    }
    // A draft of one line walks the history from its start. A recalled message of several lines
    // goes on walking from its first line (↑) and its last (↓): it never traps the parked draft.
    const lines = text.includes('\n')
    const walking = histPos >= 0
    const onFirst = !text.slice(0, ta.selectionStart).includes('\n')
    const onLast = !text.slice(ta.selectionEnd).includes('\n')
    if (e.key === 'ArrowUp' && history.length && (walking && lines ? onFirst : !lines && ta.selectionStart === 0)) {
      recall(Math.min(histPos + 1, history.length - 1))
      e.preventDefault()
    } else if (e.key === 'ArrowDown' && walking && onLast) {
      recall(histPos - 1)
      e.preventDefault()
    }
  }

  // A pending request takes the height: the composer keeps one line, its draft (text,
  // caret, images) untouched, and says what it holds; all of it comes back once answered.
  const waiting = $derived(tab.ui.length > 0)
  const queued = $derived(tab.queue.steering.length + tab.queue.followUp.length)
  // A pending request needs the room: the queue folds to its count in the composer's line, unless opened.
  let openDuringRequest = $state(false)
  $effect(() => {
    if (!waiting) openDuringRequest = false
  })
  /** a queued message as it was typed, the conversations it mentions by name */
  const queuedText = (q: string) => (addresses ? withNames(typedPrompt(q)) : typedPrompt(q))
  /** the loop takes the next message as the one it repeats: it has none yet, or is paused */
  const loopNext = $derived(tab.loop && tab.loop.state !== 'running' ? tab.loop.state : null)
  const draftLines = $derived(text ? text.split('\n').length : 0)
  $effect(() => {
    if (!waiting) untrack(() => void tick().then(resize))
  })
</script>

<div class="wrap">
  <GoalBar {tab} />
  <TodoPanel {tab} />
  <RunningSubagents {tab} onOpen={onOpenSubagent} />
  <JobsPanel {tab} />
  {#if queued && (!waiting || openDuringRequest)}
    <div class="queue">
      <!-- omp queues what it made of a command: it shows as typed, and is taken back as omp has it. -->
      {#each tab.queue.steering as q, i (i + q)}
        <span class="qchip"><span class="faint">{t('composer.queuedNow')}</span> {queuedText(q)}
          <button onclick={() => tab.removeQueued(q, 'steering')} title={t('composer.removeQueued')} aria-label={t('composer.removeQueued')}>✕</button></span>
      {/each}
      {#each tab.queue.followUp as q, i (i + q)}
        <span class="qchip"><span class="faint">{t('composer.queuedLater')}</span> {queuedText(q)}
          {#if tab.busy}
            <button class="now" onclick={() => tab.promoteQueued(q)} title={t('composer.sendNow')} aria-label={t('composer.sendNow')}>↑</button>
          {/if}
          <button onclick={() => tab.removeQueued(q, 'followUp')} title={t('composer.removeQueued')} aria-label={t('composer.removeQueued')}>✕</button></span>
      {/each}
    </div>
  {/if}

  {#if !waiting}<ExtensionWidgets widgets={tab.widgets} placement="aboveEditor" />{/if}
  <div class={['box', { busy: tab.phase === 'running', waiting, shell: shell && !waiting }]}>
    {#if slashL}
      <Suggestions items={slash} selected={sel} key={(c) => c.name} onHover={(i) => (sel = i)} onPick={(c) => complete(slash.indexOf(c))} rowClass="cmd">
        {#snippet row(c)}
          {#snippet desc(text: string)}<span class="dim desc">{#each codeParts(text) as p, i (i)}{#if p.code}<code class="inline">{p.text}</code>{:else}{p.text}{/if}{/each}</span>{/snippet}
          <!-- The syntax on one line, what the command does on its own: the list never scrolls sideways. -->
          {#if slashL?.kind === 'subcommands'}
            {const s = $derived(c as SlashSubcommand)}
            <span class="syntax"><span class="mono">/{slashL.command.name} {s.name}</span>{#if s.usage}<span class="faint mono">{s.usage}</span>{/if}</span>
            {#if s.description}{@render desc(s.description)}{/if}
          {:else}
            {const cmd = $derived(c as SlashCommand)}
            <span class="syntax"
              ><span class="mono">/{cmd.name}</span>{#if cmd.input?.hint}<span class="faint mono">{cmd.input.hint}</span>{/if}{#if cmd.source && cmd.source !== 'builtin'}<span
                  class="source"
                  title={t('slash.sourceHint')}>{t(`slash.source.${cmd.source}`)}</span
                >{/if}{#if cmd.source === 'builtin' && cmd.name === TAN && tab.approval.mode !== 'yolo'}<span class="source asks-not" title={t('slash.noApprovalHint')}>{t('slash.noApproval')}</span>{/if}</span
            >
            {#if cmd.description}{@render desc(cmd.description)}{/if}
          {/if}
        {/snippet}
      </Suggestions>
    {/if}
    {#snippet mentionTabs()}
      <div class="kinds" role="tablist" aria-label={t('composer.mentions')}>
        <!-- The focus stays in the text: its Tab goes through them. -->
        {#each tabs as x (x.id)}
          {const total = $derived(mention?.query ? hits[x.id].total : undefined)}
          <button role="tab" tabindex="-1" aria-selected={x.id === mentionTab} onmousedown={(e) => e.preventDefault()} onclick={() => showTab(x.id)}
            >{t(x.name)}{#if total != null}<span class="faint">{` ${total}`}</span>{/if}</button
          >
        {/each}
        {#if tabs.length > 1}<span class="hint faint">{t('composer.tabHint')}</span>{/if}
      </div>
    {/snippet}
    {#snippet forgeLine()}<div class="forge faint" role="status" title={forgeNote}>{forgeNote}</div>{/snippet}
    {#if mentionOpen}
      <Suggestions items={shownHits} selected={msel} key={hitKey} footer={forgeNote ? forgeLine : undefined} onHover={(i) => (msel = i)} onPick={chooseMention} mention left={popLeft} label={t('composer.mentions')} listbox header={addresses ? mentionTabs : undefined} none={t(mentionTab === 'git' && !refsRead && !tab.host ? 'composer.readingGit' : MENTION_TABS.find((x) => x.id === mentionTab)!.none)}>
        {#snippet row(h)}
          {#if h.chat}
            <span class="faint ico"><Icon name="chat" size={13} /></span>
            <span class="ellipsis" title={fullTitle(h.chat)}>{fullTitle(h.chat)}</span>
            <span class="when faint">{relTime(h.chat.modified)}</span>
          {:else if h.git}
            <span class="faint ico"><Icon name={h.git.kind} size={13} /></span>
            {#if h.git.sha}<span class="faint mono">{h.git.sha}</span>{/if}
            <span class={['ellipsis', { mono: h.git.kind === 'branch' }]} title={h.git.name}>{h.git.name}</span>
            {#if h.git.count}<span class="when faint">{tn('composer.draftFiles', h.git.count)}</span>{/if}
          {:else if h.forge}
            <span class="faint ico" title={t(`forge.${h.forge.kind}`)}><Icon name={h.forge.kind} size={13} /></span>
            <span class="faint mono">#{h.forge.number}</span>
            <span class="ellipsis" title={h.forge.title}>{h.forge.title}</span>
            {#if h.forge.state !== 'open'}<span class="when faint">{t(`forge.${h.forge.state}`)}</span>{:else if h.forge.isDraft}<span class="when faint">{t('forge.draft')}</span>{/if}
          {:else}
            {const cut = $derived(h.path.lastIndexOf('/'))}
            <span class="faint ico"><Icon name={h.dir ? 'folder' : 'file'} size={13} /></span>
            <span class="path mono" title={mentionPath(h)}>{#if cut > 0}<span class="faint ellipsis">{h.path.slice(0, cut)}</span>{/if}<span class={['base ellipsis', { under: cut > 0 }]}>{#if cut >= 0}<span class="faint">/</span>{/if}{h.path.slice(cut + 1)}{h.dir ? '/' : ''}</span></span>
            {#if h.root}
              {const from = $derived(shortPath(h.root, home))}
              {const name = $derived(from.lastIndexOf('/') + 1)}
              <span class="from faint mono" title={h.root}><span class="ellipsis">{from.slice(0, name)}</span><span class="ellipsis">{from.slice(name)}</span></span>
            {/if}
          {/if}
        {/snippet}
      </Suggestions>
    {/if}
    {#if modelOpen}
      <Suggestions items={options} selected={msel} key={(o) => o.selector} onHover={(i) => (msel = i)} onPick={chooseModel} mention left={popLeft} label={t('composer.modelMentions')} listbox>
        {#snippet row(o)}
          <span class="faint ico mono">^</span>
          <span class="ellipsis">{o.name}</span>
          <span class="faint mono ellipsis">{o.selector}</span>
        {/snippet}
      </Suggestions>
    {/if}
    {#if !waiting && tab.draft.edit}
      {const block = $derived(tab.dormant ? t('branch.closed') : tab.branchBlock)}
      <div class="editing">
        <span class="ico"><Icon name="edit" size={13} /></span>
        <span class="what" role="status">{t('composer.editing')}{#if tab.draft.keeps}<span class="faint">{` · ${t('composer.draftKept')}`}</span>{/if}</span>
        <button class="btn" disabled={!!block} title={block ?? t('composer.editBackHint')} onclick={() => void tab.cancelEdit()}>{t('composer.editBack')}</button>
      </div>
    {/if}
    {#if !waiting && (tab.draft.images.length || tab.draft.files.length)}
      <AttachmentStrip {tab} />
    {/if}
    <div class="input">
      {#if mirrorParts.length}
        <div class="mirror" bind:this={mirror} aria-hidden="true">{#each mirrorParts as p, i (i)}{#if p.keyword}<span class="magic kw-{p.keyword.id}">{p.text}</span>{:else if p.chip}<mark class={{ sigil: p.sigil }} data-token={p.token}>{p.text}</mark>{:else}{p.text}{/if}{/each}</div>
      {:else if argHint}
        <div class="mirror" bind:this={mirror} aria-hidden="true">{text}<span class="arg-hint">{argHint}</span></div>
      {/if}
      <textarea
        data-composer
        bind:this={ta}
        bind:value={text}
        oninput={edited}
        onscroll={() => mirror && (mirror.scrollTop = ta.scrollTop)}
        onkeydown={key}
        onkeyup={syncCaret}
        onclick={syncCaret}
        onmousemove={chipHint}
        onselect={syncCaret}
        onpaste={paste}
        rows="1"
        placeholder={loopNext
          ? t(loopNext === 'paused' ? 'composer.placeholderLoopPaused' : 'composer.placeholderLoop')
          : tab.busy
            ? t('composer.placeholderBusy')
            : tab.planMode
              ? t('composer.placeholderPlan')
              : t('composer.placeholder')}
        disabled={tab.blocked}
        spellcheck={!shell}
        aria-label={shell ? t('composer.shellInput') : undefined}
      ></textarea>
    </div>
    {#if waiting && (text.trim() || tab.draft.images.length || tab.draft.files.length)}
      <span class="draft faint" title={t('composer.draftKeptHint')}
        >{[
          t('composer.draftKept'),
          draftLines > 1 ? tn('composer.draftLines', draftLines) : '',
          tab.draft.images.length ? tn('composer.draftImages', tab.draft.images.length) : '',
          tab.draft.files.length ? tn('composer.draftFiles', tab.draft.files.length) : '',
        ]
          .filter(Boolean)
          .join(' · ')}</span
      >
    {/if}
    {#if waiting && queued}
      <button class="btn queued" aria-expanded={openDuringRequest} onclick={() => (openDuringRequest = !openDuringRequest)}>{tn('composer.queuedCount', queued)}</button>
    {/if}
    {#if waiting}<PauseButton {tab} onPress={() => ta.focus()} />{/if}
    {#if waiting && tab.busy}
      <!-- Stops the reply and never answers the request, as its text says. It goes away with the reply: the focus goes to the composer. -->
      <button
        class="btn stop"
        onclick={() => {
          ta.focus()
          void tab.abort()
        }}
        title={t('composer.stopHint')}>{t('composer.stopReply')}</button
      >
    {/if}
    {#if !waiting && magicFound.length}
      <div class="magic-note" title={t('magic.onSend')}>
        {#each magicFound as k (k.id)}<span><span class="magic kw-{k.id}">{k.word}</span> {t(k.hint)}</span>{/each}
      </div>
    {/if}
    {#if !waiting && loopNext && text.trim() && prompting}<div class="keys faint">{t(loopNext === 'paused' ? 'composer.loopResumes' : 'composer.loopRepeats')}</div>{/if}
    {#if !waiting && tab.busy && text.trim() && !shell}<div class="keys faint">{t('composer.busyKeys')}</div>{/if}
    {#if !waiting}
      <!-- The model picker opens from the usual bar, also by its shortcut. -->
      {#if shell && !tab.modelPickerOpen}
        <ShellBar {tab} {home} excluded={shell === 'excluded'} canRun={!!shellInput(text.trim(), leadPasted)} onExcluded={setExcluded} onRun={() => submit()} />
      {:else}
        <ComposerBar {tab} onPick={() => void pick()} onSubmit={() => submit()} canSend={!!text.trim() || tab.draft.images.length > 0 || tab.draft.files.length > 0} />
      {/if}
    {/if}
  </div>
  {#if !waiting}<ExtensionWidgets widgets={tab.widgets} placement="belowEditor" />{/if}
</div>

<svelte:window onfocusin={focusMoved} />

<style>
  .wrap {
    max-width: 860px;
    width: 100%;
    margin: 0 auto;
    padding: 0 28px 14px;
  }
  .queue {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 6px;
  }
  .qchip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-sm);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 2px 4px 2px 8px;
    max-width: 100%;
  }
  .qchip button {
    color: var(--text-faint);
    padding: 0 4px;
  }
  .box {
    position: relative;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
    transition: border-color 0.15s;
  }
  .box:focus-within {
    border-color: var(--focus-ring);
  }
  .box.busy {
    border-color: var(--running);
  }
  /* A shell command: a terminal's box. The light border is its own, as the other colours say focus, running and "needs you". */
  .box.shell,
  .box.shell:focus-within {
    background: var(--bg-code);
    border-color: var(--text);
  }
  /* The keywords the text has, with what each does on send. */
  .magic-note {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin: 8px 14px 4px 30px;
    padding-top: 7px;
    border-top: 1px dashed var(--border);
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  /* In the legend the word is only named: its color, no glow, so it does not read as typed text. */
  .magic-note .magic {
    color: var(--kw);
    font-family: var(--mono);
    background: none;
    box-shadow: none;
    margin-right: 4px;
  }
  .keys {
    padding: 0 14px 2px;
    font-size: var(--fs-xs);
    text-align: right;
  }
  /* The composer holds an earlier message. */
  .editing {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 12px;
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
    color: var(--text-dim);
  }
  .editing .what {
    flex: 1;
    min-width: 0;
  }
  .editing .btn {
    flex: none;
  }
  /* The prompt line of the log. */
  .input {
    position: relative;
  }
  /* While a request waits: one line, the draft's note and what the reply still takes beside it. */
  .box.waiting {
    display: flex;
    align-items: center;
  }
  /* The draft's note gives way first: there is always room to type. */
  .box.waiting .input {
    flex: 1;
    min-width: calc(140px * var(--ui-scale));
  }
  .box.waiting .btn {
    flex: none;
    margin-right: 6px;
  }
  .queued {
    font-size: var(--fs-sm);
  }
  .box.waiting textarea {
    height: calc(var(--fs-prose) * 1.55 + 16px) !important;
    padding-bottom: 4px;
    overflow: hidden;
  }
  .draft {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 45%;
    padding: 0 12px;
    font-size: var(--fs-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* The prompt marker sits on the first line: same top and line height as the text. */
  .input::before {
    content: '›';
    position: absolute;
    left: 13px;
    top: 12px;
    font: 600 calc(15px * var(--ui-scale)) var(--mono);
    line-height: calc(var(--fs-prose) * 1.55);
    color: var(--text-faint);
    pointer-events: none;
  }
  /* In a shell the text's own ! is the marker. */
  .box.shell .input::before {
    content: none;
  }
  textarea {
    display: block;
    width: 100%;
    resize: none;
    border: 0;
    outline: none;
    background: transparent;
    padding: 12px 14px 4px 30px;
    font-size: var(--fs-prose);
    line-height: 1.55;
    max-height: calc(260px * var(--ui-scale));
    user-select: text;
  }
  /* Draws the chips under the textarea's text: the same text, wrapped the same way, only the chips seen. */
  .mirror {
    position: absolute;
    inset: 0;
    padding: 12px 14px 4px 30px;
    font-size: var(--fs-prose);
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    overflow: hidden;
    color: transparent;
    pointer-events: none;
  }
  /* Both keep room for the textarea's scrollbar, so their text wraps alike. */
  .mirror,
  textarea {
    scrollbar-gutter: stable;
  }
  .mirror mark {
    color: transparent;
    background: var(--match-bg);
    box-shadow: 0 0 0 2px var(--match-bg);
    border-radius: 3px;
  }
  /* The command starts right after the sigil: its mark grows to the left only. */
  .mirror mark.sigil {
    padding: 2px 0;
    box-shadow: -5px 0 0 var(--match-bg);
    border-radius: 0;
  }
  textarea {
    position: relative;
  }
  textarea::placeholder {
    color: var(--text-faint);
  }
  .box.shell textarea,
  .box.shell .mirror {
    padding-left: 15px;
    font-family: var(--mono);
    font-size: var(--fs-md);
  }
  /* Under the rows of git, about those of GitHub. */
  .forge {
    flex: none;
    padding: 6px 12px;
    border-top: 1px solid var(--border);
    font-size: var(--fs-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* What the suggestion rows show: they are drawn here, in the rows of Suggestions. */
  .syntax {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .desc {
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .ico {
    display: flex;
    flex: none;
  }
  /* Where a command comes from, when it is not omp's own. */
  .source {
    align-self: center;
    font-size: var(--fs-xs);
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--text-dim);
  }
  .asks-not {
    color: var(--warn);
    border-color: color-mix(in srgb, var(--warn) 45%, transparent);
  }
  /* A suggestion's folder and name are items of its row. For lack of room the folder is cut, and the added
     folder it is in, down to a few letters; the name only once that is not enough. */
  .path {
    display: contents;
  }
  .path > .ellipsis {
    min-width: 0;
  }
  /* the whole row but for its icon, and for the least of the added folder's */
  .path > .base {
    --from: 0px;
    flex: none;
    max-width: calc(100% - 23px - var(--from));
  }
  .path:has(+ .from) > .base {
    --from: (10px + var(--fs-xs) * 6);
  }
  /* the row's gap is not between a folder and what is in it */
  .path > .under {
    margin-left: -10px;
  }
  /* The added folder a suggestion is in, at the right: its name, after as much of the path as fits. */
  .from {
    display: flex;
    flex: 0 2 auto;
    min-width: calc(var(--fs-xs) * 6);
    justify-content: flex-end;
    margin-left: auto;
    font-size: var(--fs-xs);
  }
  .from > :first-child {
    flex: 1 1 0;
    max-width: max-content;
  }
  /* The tabs of the @ list. */
  .kinds {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    font-size: var(--fs-xs);
  }
  .kinds button {
    flex: none;
    padding: 3px 9px;
    border-radius: var(--radius);
    color: var(--text-dim);
  }
  .kinds button:hover {
    color: var(--text);
  }
  .kinds button[aria-selected='true'] {
    background: var(--sel-bg);
    color: var(--sel-fg);
  }
  .kinds .hint {
    margin-left: auto;
    padding: 0 6px;
    white-space: nowrap;
  }
  /* How long ago a suggested conversation changed. */
  .when {
    flex: none;
    margin-left: auto;
    font-size: var(--fs-xs);
  }
  /* The command's input hint after "/name ", drawn where the argument goes. */
  .arg-hint {
    color: var(--text-faint);
  }
  .desc code {
    font-family: var(--mono);
    font-size: 0.92em;
    padding: 0 4px;
    border-radius: 4px;
    background: var(--bg-hover);
  }
</style>
