<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { call, errorText, svc } from '../lib/bridge'
  import { insertMention, mentionAt } from '../lib/mentions'
  import {
    draftFrom,
    insertChip,
    modelOptions,
    modelTokenAt,
    rebase,
    resolveSelector,
    serialize,
    snapSelection,
    type ModelChip,
    type ModelOption,
    type PickerRow,
  } from '../lib/modelMentions'
  import { caretOffset } from '../lib/caret'
  import { bytes, money, tokens } from '../lib/format'
  import { FRAME_LIMIT, commandBytes, dataUrl, promptParams, type Attachment } from '../lib/images'
  import { copiedFileUris, transferFiles, withFiles, type FileAttachment } from '../lib/files'
  import Icon from './Icon.svelte'
  import Kite from './Kite.svelte'
  import ImageViewer from './ImageViewer.svelte'
  import TodoPanel from './TodoPanel.svelte'
  import GoalBar from './GoalBar.svelte'
  import GoalSetter from './GoalSetter.svelte'
  import ModelPicker from './ModelPicker.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import { layer } from '../lib/layers'

  import { flushSync, tick, untrack } from 'svelte'
  import { prefs } from '../lib/prefs.svelte'

  let { tab }: { tab: TabState } = $props()

  // Each tab gets its own composer (keyed in App), which starts from the tab's
  // draft and its sent messages.
  const { saved, sent: history } = untrack(() => tab.draft)
  let text = $state(saved.text)
  let ta: HTMLTextAreaElement
  let showModels = $state(false)
  let showThinking = $state(false)
  let thinkSel = $state(0)
  let showContext = $state(false)
  let levels = $state<string[]>([])
  let sel = $state(0)
  let slashList = $state<HTMLDivElement>()
  /** Moves the command chosen with the arrows, keeping it in view past the list's edge. */
  function moveSel(by: number) {
    sel = (sel + by + slash.length) % slash.length
    flushSync()
    slashList?.querySelector('.srow.sel')?.scrollIntoView({ block: 'nearest' })
  }
  let histPos = -1
  /** the draft ↑ left for the history, back when ↓ returns past the newest message */
  let parked: { text: string; chips: ModelChip[]; start: number; end: number; dir: 'forward' | 'backward' | 'none' } | null = null
  let mirror = $state<HTMLDivElement>()
  let viewing = $state<string | null>(null)

  // ^ model mentions: chips over the model names in the text, sent as their tokens.
  let chips = $state<ModelChip[]>(saved.chips)
  /** the text the chips were placed in */
  let chipsText = saved.text

  $effect(() => {
    tab.draft.saved = { text, chips }
  })
  /** the chips of recent texts, for undo and redo to bring them back */
  const chipMemo = new Map<string, ModelChip[]>()

  function remember(t: string, c: ModelChip[]) {
    chipMemo.delete(t)
    chipMemo.set(t, c)
    if (chipMemo.size > 200) chipMemo.delete(chipMemo.keys().next().value!)
  }

  /** Replaces the draft, and the chips in it. */
  function setDraft(t: string, c: ModelChip[] = []) {
    text = t
    chips = c
    chipsText = t
    remember(t, c)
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

  /**
   * Puts text omp gave back after prefix, its ^ tokens as chips once their
   * models are known, unless the draft changed meanwhile.
   */
  async function loadDraft(prefix: string, given: string, prefixChips: ModelChip[] = []) {
    setDraft(prefix + given, prefixChips)
    if (!given.includes('^')) return
    const d = await draftFrom(given, lookupModel)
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
  const btwCommand = $derived({ name: 'btw', description: t('btw.commandHint'), input: { hint: t('btw.commandInput') } })
  const slash = $derived.by(() => {
    const m = /^\/(\S*)$/.exec(text)
    if (!m) return []
    const q = m[1].toLowerCase()
    return [btwCommand, ...tab.commands.filter((c: any) => c.name !== 'btw')]
      .filter((c: any) => c.name.toLowerCase().startsWith(q) || (c.aliases ?? []).some((a: string) => a.startsWith(q)))
      .slice(0, 12)
  })

  $effect(() => {
    void slash.length
    sel = 0
  })

  // @ mentions: the files and folders matching what follows the @ at the caret;
  // ^ mentions: the models matching what follows the ^.
  let caret = $state(0)
  let hits = $state<{ path: string; dir: boolean }[]>([])
  let options = $state<ModelOption[]>([])
  let msel = $state(0)
  /** the @ or ^ whose popup Esc closed; it stays closed while the caret is in that mention */
  let dismissed = $state<number | null>(null)
  let popLeft = $state(0)
  const modelToken = $derived(tab.blocked ? null : modelTokenAt(text, caret))
  const mention = $derived(tab.blocked || modelToken ? null : mentionAt(text, caret))
  const mentionOpen = $derived(!!mention && dismissed !== mention.start && hits.length > 0)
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
    if (!m || dismissed === m.start) {
      if (!m && !modelToken) dismissed = null
      hits = []
      return
    }
    const n = ++searches
    const timer = setTimeout(() => {
      svc.MentionCandidates(tab.id, m.query).then(
        (r) => {
          if (n !== searches) return
          hits = r ?? []
          msel = 0
        },
        () => n === searches && (hits = []),
      )
    }, 60)
    return () => clearTimeout(timer)
  })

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

  function chooseMention(hit: { path: string; dir: boolean }) {
    if (!mention) return
    const r = insertMention(text, mention, hit.path, hit.dir)
    setDraft(r.text, rebase(chips, text, r.text, r.caret))
    placeCaret(r.caret)
  }

  function chooseModel(option: ModelOption) {
    if (!modelToken) return
    const r = insertChip(text, chips, modelToken, option)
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

  // The chips are drawn under the text, so the mirror has the textarea's text.
  const chipParts = $derived.by(() => {
    if (!chips.length || chipsText !== text) return []
    const out: { text: string; chip: boolean }[] = []
    let at = 0
    for (const c of chips) {
      out.push({ text: text.slice(at, c.start), chip: false }, { text: text.slice(c.start, c.end), chip: true })
      at = c.end
    }
    out.push({ text: text.slice(at) + '\n', chip: false })
    return out
  })

  $effect(() => {
    if (chipParts.length) queueMicrotask(resize)
  })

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
    if (e.shiftKey || e.ctrlKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return false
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
    histPos = -1
    parked = null
    setDraft('')
    tab.draft.clearAttachments()
    queueMicrotask(resize)
    void tab.send(msg, mode, images).then((ok) => ok || recover(sent, images, files))
  }

  /**
   * A message omp refused comes back: into an empty composer as it was, not
   * sent again; when something new was typed meanwhile, on request from a toast.
   */
  function recover(d: { text: string; chips: ModelChip[] }, images: Attachment[], files: FileAttachment[]) {
    if (!text.trim() && !chips.length && !tab.draft.images.length && !tab.draft.files.length) {
      setDraft(d.text, d.chips)
      tab.draft.setAttachments(images, files)
      queueMicrotask(resize)
      return
    }
    tab.toast('error', t('composer.sendFailed'), undefined, { label: t('composer.restoreDraft'), run: () => restore(d, images, files) })
  }

  /** Puts a refused message back after what the composer holds. */
  function restore(d: { text: string; chips: ModelChip[] }, images: Attachment[], files: FileAttachment[]) {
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
    if (!uris.length) return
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

  function complete(cmd: any) {
    setDraft('/' + cmd.name + ' ')
    ta.focus()
  }

  /**
   * ↑ and ↓ walk the sent messages, newest first; -1 is the draft. Leaving the
   * draft parks it, text, chips and selection, and ↓ past the newest message
   * brings it back as it was. Edits to a message on the way are dropped, as in a shell.
   */
  function recall(i: number) {
    if (histPos < 0 && i >= 0) parked = { text, chips, start: ta.selectionStart, end: ta.selectionEnd, dir: ta.selectionDirection }
    histPos = i
    if (i >= 0) {
      setDraft(history[i].text, history[i].chips)
      return
    }
    const p = parked
    parked = null
    setDraft(p?.text ?? '', p?.chips ?? [])
    if (p)
      void tick().then(() => {
        ta.setSelectionRange(p.start, p.end, p.dir)
        syncCaret()
        resize()
      })
  }

  function key(e: KeyboardEvent) {
    const count = modelOpen ? options.length : mentionOpen ? hits.length : 0
    if (count) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        msel = (msel + (e.key === 'ArrowDown' ? 1 : count - 1)) % count
        e.preventDefault()
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
        if (modelOpen) chooseModel(options[msel])
        else chooseMention(hits[msel])
        e.preventDefault()
        return
      }
      if (e.key === 'Escape') {
        dismissed = popStart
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
        complete(slash[sel])
        e.preventDefault()
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (slash.length && text !== '/' + slash[sel].name) {
        complete(slash[sel])
        return
      }
      submit(e.altKey ? 'followUp' : e.ctrlKey ? 'steer' : 'prompt')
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

  async function openThinking() {
    try {
      const r = (await call(tab.id, 'get_available_thinking_levels')) as any
      levels = r?.levels ?? []
    } catch {
      levels = []
    }
    thinkSel = Math.max(0, ['auto', ...levels].indexOf(thinking ?? 'auto'))
    showThinking = true
  }

  async function setThinking(level: string) {
    showThinking = false
    await tab.command('set_thinking_level', { level })
  }

  // The reasoning menu answers the arrows and Enter, as the model picker does; Esc closes it (layers).
  function thinkingKey(e: KeyboardEvent) {
    const all = ['auto', ...levels]
    if (e.key === 'ArrowDown') thinkSel = (thinkSel + 1) % all.length
    else if (e.key === 'ArrowUp') thinkSel = (thinkSel - 1 + all.length) % all.length
    else if (e.key === 'Enter') void setThinking(all[thinkSel])
    else return
    e.preventDefault()
  }

  function focusOnMount(el: HTMLElement) {
    el.focus()
  }

  const ctx = $derived(tab.state?.contextUsage)
  const ctxPct = $derived(ctx?.percent ?? 0)
  const model = $derived(tab.state?.model)
  const cost = $derived(tab.stats?.cost)
  const thinking = $derived(tab.state?.configuredThinkingLevel ?? tab.state?.thinkingLevel)
  const thinkingLabel = $derived(t('composer.thinking', { level: thinking ?? t('composer.thinkingDefault') }))

  // The bar's chips keep their whole labels: measured with every chip, the bar
  // goes compact when they do not fit, and again at each change of its width or labels.
  let bar = $state<HTMLDivElement>()
  let barW = $state(0)
  let compact = $state(false)
  let showMore = $state(false)
  let goalOpen = $state(false)
  $effect(() => {
    void [barW, model?.name, model?.id, thinkingLabel, tab.busy, ctx, cost]
    untrack(() => {
      compact = false
      void tick().then(() => {
        if (bar) compact = bar.scrollWidth > bar.clientWidth + 1
      })
    })
  })
  // A pending request takes the height: the composer keeps one line, its draft (text,
  // caret, images) untouched, and says what it holds; all of it comes back once answered.
  const waiting = $derived(tab.ui.length > 0)
  const draftLines = $derived(text ? text.split('\n').length : 0)
  $effect(() => {
    if (!waiting) untrack(() => void tick().then(resize))
  })
</script>

<div class="wrap">
  <GoalBar {tab} />
  <TodoPanel {tab} />
  {#if !waiting && (tab.queue.steering.length || tab.queue.followUp.length)}
    <div class="queue">
      {#each tab.queue.steering as q, i (i + q)}
        <span class="qchip"><span class="faint">{t('composer.queuedNow')}</span> {q}
          <button onclick={() => tab.removeQueued(q, 'steering')} title={t('composer.removeQueued')} aria-label={t('composer.removeQueued')}>✕</button></span>
      {/each}
      {#each tab.queue.followUp as q, i (i + q)}
        <span class="qchip"><span class="faint">{t('composer.queuedLater')}</span> {q}
          <button onclick={() => tab.removeQueued(q, 'followUp')} title={t('composer.removeQueued')} aria-label={t('composer.removeQueued')}>✕</button></span>
      {/each}
    </div>
  {/if}

  {#if !waiting && tab.subagents.running}
    <div class="subs">
      <Kite size={10} flying={tab.phase === 'running'} />
      <span class="dim">{t('composer.subagentsRunning', { n: tab.subagents.running })}</span>
      {#if tab.subagents.canCancel}
        <button class="btn danger" onclick={() => tab.subagents.cancel()}>{t('composer.cancelSubagents', { n: tab.subagents.running })}</button>
      {/if}
    </div>
  {/if}

  <div class="box" class:busy={tab.phase === 'running'} class:waiting>
    {#if slash.length}
      <div class="slash" bind:this={slashList}>
        {#each slash as c, i (c.name)}
          <!-- The syntax on one line, what the command does on its own: the list never scrolls sideways. -->
          <button class="srow cmd" class:sel={i === sel} onmouseenter={() => (sel = i)} onclick={() => complete(c)}>
            <span class="syntax"><span class="mono">/{c.name}</span>{#if c.input?.hint}<span class="faint mono">{c.input.hint}</span>{/if}</span>
            {#if c.description}<span class="dim desc">{c.description}</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
    {#if mentionOpen}
      <div class="slash mention" style:left="{popLeft}px" role="listbox" aria-label={t('composer.mentions')}>
        {#each hits as h, i (h.path)}
          {@const cut = h.path.lastIndexOf('/') + 1}
          <button class="srow" class:sel={i === msel} role="option" aria-selected={i === msel} onmouseenter={() => (msel = i)} onmousedown={(e) => e.preventDefault()} onclick={() => chooseMention(h)}>
            <span class="faint ico"><Icon name={h.dir ? 'folder' : 'file'} size={13} /></span>
            <span class="mono ellipsis"><span class="faint">{h.path.slice(0, cut)}</span>{h.path.slice(cut)}{h.dir ? '/' : ''}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if modelOpen}
      <div class="slash mention" style:left="{popLeft}px" role="listbox" aria-label={t('composer.modelMentions')}>
        {#each options as o, i (o.selector)}
          <button class="srow" class:sel={i === msel} role="option" aria-selected={i === msel} onmouseenter={() => (msel = i)} onmousedown={(e) => e.preventDefault()} onclick={() => chooseModel(o)}>
            <span class="faint ico mono">^</span>
            <span class="ellipsis">{o.name}</span>
            <span class="faint mono ellipsis">{o.selector}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if !waiting && (tab.draft.images.length || tab.draft.files.length)}
      <div class="thumbs">
        {#each tab.draft.images as a, i (i)}
          <div class="thumb">
            <button class="open" onclick={() => (viewing = dataUrl(a))} title={a.name || t('message.attachment')}>
              <img src={dataUrl(a)} alt={a.name || t('message.attachment')} />
            </button>
            <button class="rm" onclick={() => tab.draft.images.splice(i, 1)} title={t('composer.removeImage')} aria-label={t('composer.removeImage')}>✕</button>
          </div>
        {/each}
        {#each tab.draft.files as f, i (i)}
          <div class="file-chip" title={f.pathOnly ? t('composer.filePathHint', { path: f.path ?? '' }) : f.path ? t('composer.fileHint', { path: f.path }) : t('composer.fileInlineHint')}>
            <Icon name="file" size={13} />
            <span class="fname ellipsis">{f.name}</span>
            <span class="fsize faint">{bytes(f.size) || '0 B'}</span>
            {#if f.pathOnly}<span class="fkind faint">{t('composer.filePathOnly')}</span>{/if}
            <button class="frm" onclick={() => tab.draft.files.splice(i, 1)} title={t('composer.removeFile')} aria-label={`${t('composer.removeFile')} ${f.name}`}>✕</button>
          </div>
        {/each}
      </div>
    {/if}
    <div class="input">
      {#if chipParts.length}
        <div class="mirror" bind:this={mirror} aria-hidden="true">{#each chipParts as p, i (i)}{#if p.chip}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}</div>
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
        onselect={syncCaret}
        onpaste={paste}
        rows="1"
        placeholder={tab.busy ? t('composer.placeholderBusy') : t('composer.placeholder')}
        disabled={tab.blocked}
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
    {#if !waiting && tab.busy && text.trim()}<div class="keys faint">{t('composer.busyKeys')}</div>{/if}
    {#if !waiting}
    <div class="bar" class:compact bind:this={bar} bind:clientWidth={barW}>
      <button
        class="chip attach"
        onclick={() => void pick()}
        disabled={tab.blocked}
        title={t('composer.attachHint')}
        aria-label={t('composer.attachHint')}><Icon name="paperclip" size={14} /></button>
      <div class="pop model">
        <button class="chip" onclick={() => (showModels = !showModels)} title={t('composer.modelHint')}>
          <span class="mono">{model?.name ?? model?.id ?? t('composer.model')}</span><span class="faint">▾</span>
        </button>
        {#if showModels}<ModelPicker {tab} onClose={() => (showModels = false)} />{/if}
      </div>
      <!-- Whole chips or none: short of room, reasoning and the objective go to "⋯"; their menus still open here. -->
      {#if compact}
        <div class="pop">
          <button class="chip" class:on={showMore} onclick={() => (showMore = !showMore)} title={t('app.more')} aria-label={t('app.more')} aria-haspopup="menu" aria-expanded={showMore}>⋯</button>
          {#if showMore}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="backdrop" onclick={() => (showMore = false)}></div>
            <div class="menu" role="menu" tabindex="-1" use:layer={{ close: () => (showMore = false) }} use:focusOnMount>
              <button class="item" role="menuitem" onclick={() => ((showMore = false), void openThinking())}>{thinkingLabel}</button>
              <button class="item" role="menuitem" disabled={!!tab.goalBlock} title={tab.goalBlock ?? undefined} onclick={() => ((showMore = false), (goalOpen = true))}>◎ {t('goal.chip')}</button>
            </div>
          {/if}
        </div>
      {/if}
      <div class="pop">
        {#if !compact}
          <button class="chip" onclick={openThinking} title={t('composer.thinkingHint')}>
            <span>{thinkingLabel}</span><span class="faint">▾</span>
          </button>
        {/if}
        {#if showThinking}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div class="backdrop" onclick={() => (showThinking = false)}></div>
          <div
            class="menu"
            role="listbox"
            tabindex="-1"
            aria-label={t('composer.thinkingHint')}
            aria-activedescendant="think-{thinkSel}"
            use:layer={{ close: () => (showThinking = false) }}
            use:focusOnMount
            onkeydown={thinkingKey}
          >
            {#if levels.length === 0}<div class="faint item">{t('composer.noLevels')}</div>{/if}
            {#each ['auto', ...levels] as l, i (l)}
              <button
                class="item"
                class:cur={l === thinking}
                class:sel={i === thinkSel}
                id="think-{i}"
                role="option"
                aria-selected={i === thinkSel}
                tabindex="-1"
                onmouseenter={() => (thinkSel = i)}
                onclick={() => setThinking(l)}>{l}</button
              >
            {/each}
          </div>
        {/if}
      </div>
      <GoalSetter {tab} bind:open={goalOpen} hidden={compact} />
      <span class="spacer"></span>
      {#if ctx}
        <div class="pop ctxpop">
          <button
            class="meter"
            class:on={showContext}
            onclick={() => (showContext = !showContext)}
            title={t('composer.context', { used: tokens(ctx.tokens), total: tokens(ctx.contextWindow) })}
            aria-haspopup="dialog"
            aria-expanded={showContext}
          >
            <span class="track"><span class="fill" class:hi={ctxPct > 75} style={`width:${Math.min(100, ctxPct)}%`}></span></span>
            <span class="faint ctxlabel">{tab.context.running ? `${t('context.title')} …` : t('composer.contextLabel', { pct: Math.round(ctxPct) })} {showContext ? '▴' : '▾'}</span>
          </button>
          {#if showContext}<ContextMenu {tab} onClose={() => (showContext = false)} />{/if}
        </div>
      {/if}
      {#if cost}<span class="faint cost">{money(cost)}</span>{/if}
      {#if tab.busy}
        <button class="btn stop" onclick={() => tab.abort()} title={t('composer.stopHint')}>{t('composer.stop')}</button>
      {:else}
        <button class="btn primary send" onclick={() => submit()} disabled={tab.blocked || (!text.trim() && !tab.draft.images.length && !tab.draft.files.length)} title={t('composer.sendHint')} aria-label={t('composer.sendHint')}>↑</button>
      {/if}
    </div>
    {/if}
  </div>
</div>

<svelte:window onfocusin={focusMoved} />

<ImageViewer src={viewing} onClose={() => (viewing = null)} />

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
  .subs {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    font-size: var(--fs-sm);
  }
  .subs .btn {
    height: 24px;
    font-size: var(--fs-sm);
  }
  .box {
    position: relative;
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    transition: border-color 0.15s;
  }
  .box:focus-within {
    border-color: var(--focus-ring);
  }
  .box.busy {
    border-color: var(--running);
  }
  .keys {
    padding: 0 14px 2px;
    font-size: var(--fs-xs);
    text-align: right;
  }
  /* The prompt line of the log. */
  .input {
    position: relative;
  }
  /* While a request waits: one line, the draft's note beside it. */
  .box.waiting {
    display: flex;
    align-items: center;
  }
  .box.waiting .input {
    flex: 1;
    min-width: 0;
  }
  .box.waiting textarea {
    height: calc(var(--fs-prose) * 1.55 + 16px) !important;
    padding-bottom: 4px;
    overflow: hidden;
  }
  .draft {
    flex: none;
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
  textarea {
    position: relative;
  }
  textarea::placeholder {
    color: var(--text-faint);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px 6px 8px;
    container-type: inline-size;
  }
  /* Every chip keeps its whole label. Compact (measured, see the script),
     only the model's chip gives up width, down to a few letters, so Stop and
     Send stay inside the box. */
  .bar > * {
    flex-shrink: 0;
  }
  .bar.compact > .model {
    flex-shrink: 1;
    min-width: 6em;
  }
  .model > .chip {
    max-width: 100%;
  }
  .model > .chip > span:first-child {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @container (max-width: 420px) {
    .track,
    .cost {
      display: none;
    }
  }
  .attach {
    padding: 0 7px;
  }
  .attach:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .thumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px 0 30px;
  }
  .thumb {
    position: relative;
  }
  .thumb .open {
    display: block;
    cursor: zoom-in;
  }
  .thumb img {
    display: block;
    width: 64px;
    height: 64px;
    object-fit: cover;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .thumb .rm {
    position: absolute;
    top: -6px;
    right: -6px;
    width: 18px;
    height: 18px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: calc(10px * var(--ui-scale));
    color: var(--text);
    background: var(--bg-active);
    border: 1px solid var(--border);
    border-radius: 50%;
  }
  .thumb .rm:hover {
    background: var(--err);
    color: var(--accent-ink);
  }
  /* a text file: its name and size, removable */
  .file-chip {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 280px;
    height: 28px;
    padding: 0 4px 0 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
    font-size: var(--fs-sm);
    color: var(--text-dim);
    align-self: flex-end;
  }
  .file-chip .fname {
    min-width: 0;
    color: var(--text);
  }
  .file-chip .fsize {
    flex: none;
    font-size: var(--fs-xs);
  }
  .file-chip .fkind {
    flex: none;
    font-size: var(--fs-xs);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 4px;
  }
  .file-chip .frm {
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    font-size: calc(10px * var(--ui-scale));
    color: var(--text-dim);
  }
  .file-chip .frm:hover {
    background: var(--err);
    color: var(--accent-ink);
  }
  .spacer {
    flex: 1;
  }
  .pop {
    position: relative;
  }
  .send {
    width: 30px;
    height: 30px;
    padding: 0;
    justify-content: center;
    border-radius: var(--radius);
    font-size: calc(15px * var(--ui-scale));
  }
  .stop {
    height: 30px;
    color: var(--text);
  }
  .bar > .ctxpop {
    flex-shrink: 0;
  }
  .meter {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 6px;
    margin-right: 2px;
    border-radius: var(--radius);
    font-size: var(--fs-xs);
  }
  .meter:hover,
  .meter.on {
    background: var(--hover-bg);
  }
  .track {
    width: 54px;
    height: 4px;
    border-radius: var(--radius);
    background: var(--bg-active);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--text-dim);
  }
  .fill.hi {
    background: var(--warn);
  }
  .cost {
    font-size: var(--fs-xs);
    margin-right: 6px;
  }
  .slash {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    right: 0;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 4px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 30;
    max-height: 320px;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .srow {
    display: flex;
    gap: 10px;
    align-items: baseline;
    width: 100%;
    text-align: left;
    padding: 5px 8px;
    border-radius: var(--radius);
  }
  .srow.sel {
    background: var(--sel-bg);
  }
  .srow.cmd {
    flex-direction: column;
    align-items: stretch;
    gap: 1px;
  }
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
  .mention {
    right: auto;
    width: 440px;
    max-width: 100%;
  }
  .mention .srow {
    align-items: center;
  }
  .ico {
    display: flex;
    flex: none;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .menu {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    min-width: 160px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 4px;
    z-index: 41;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
  }
  .item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 5px 10px;
    border-radius: var(--radius);
  }
  .item:hover,
  .item.sel {
    background: var(--sel-bg);
  }
  .menu:focus {
    outline: none;
  }
  .item.cur {
    color: var(--sel-mark);
  }
</style>
