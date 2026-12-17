<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { call, svc } from '../lib/bridge'
  import { insertMention, mentionAt } from '../lib/mentions'
  import { caretOffset } from '../lib/caret'
  import { bytes, money, tokens } from '../lib/format'
  import { FRAME_LIMIT, commandBytes, dataUrl, imageFiles, promptParams } from '../lib/images'
  import Icon from './Icon.svelte'
  import Kite from './Kite.svelte'
  import ImageViewer from './ImageViewer.svelte'
  import TodoPanel from './TodoPanel.svelte'
  import ModelPicker from './ModelPicker.svelte'

  let { tab }: { tab: TabState } = $props()

  let text = $state('')
  let ta: HTMLTextAreaElement
  let showModels = $state(false)
  let showThinking = $state(false)
  let levels = $state<string[]>([])
  let sel = $state(0)
  let history: string[] = []
  let histPos = -1
  let fileInput: HTMLInputElement
  let viewing = $state<string | null>(null)

  // set_editor_text lands here and replaces the draft.
  $effect(() => {
    if (tab.editorText != null) {
      text = tab.editorText
      tab.editorText = null
      queueMicrotask(() => {
        resize()
        ta?.focus()
      })
    }
  })

  // Queued input taken back is added to the draft, not put in its place.
  $effect(() => {
    if (tab.restoredText != null) {
      text = text.trim() ? `${text.trimEnd()}\n\n${tab.restoredText}` : tab.restoredText
      tab.restoredText = null
      queueMicrotask(() => {
        resize()
        ta?.focus()
      })
    }
  })

  // Back to the composer when switching tabs or after answering a dialog.
  $effect(() => {
    void tab.id
    if (tab.ui.length === 0) queueMicrotask(() => ta?.focus())
  })

  const slash = $derived.by(() => {
    const m = /^\/(\S*)$/.exec(text)
    if (!m) return []
    const q = m[1].toLowerCase()
    return tab.commands
      .filter((c: any) => c.name.toLowerCase().startsWith(q) || (c.aliases ?? []).some((a: string) => a.startsWith(q)))
      .slice(0, 12)
  })

  $effect(() => {
    void slash.length
    sel = 0
  })

  // @ mentions: the files and folders matching what follows the @ at the caret.
  let caret = $state(0)
  let hits = $state<{ path: string; dir: boolean }[]>([])
  let msel = $state(0)
  /** the @ whose popup Esc closed; it stays closed while the caret is in that mention */
  let dismissed = $state<number | null>(null)
  let popLeft = $state(0)
  const mention = $derived(tab.blocked ? null : mentionAt(text, caret))
  const mentionOpen = $derived(!!mention && dismissed !== mention.start && hits.length > 0)
  let searches = 0

  function syncCaret() {
    if (ta) caret = ta.selectionStart
  }

  $effect(() => {
    const m = mention
    if (!m || dismissed === m.start) {
      if (!m) dismissed = null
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

  // The popup sits over the @, kept inside the box.
  $effect(() => {
    if (!mentionOpen || !ta || !mention) return
    const box = ta.closest('.box') as HTMLElement
    const x = caretOffset(ta, mention.start).left + ta.getBoundingClientRect().left - box.getBoundingClientRect().left
    popLeft = Math.max(0, Math.min(x - 8, box.clientWidth - 440))
  })

  function chooseMention(hit: { path: string; dir: boolean }) {
    if (!mention) return
    const r = insertMention(text, mention, hit.path, hit.dir)
    text = r.text
    caret = r.caret
    queueMicrotask(() => {
      ta.focus()
      ta.setSelectionRange(r.caret, r.caret)
      resize()
    })
  }

  function resize() {
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 260) + 'px'
  }

  function submit(mode: 'prompt' | 'steer' | 'followUp' = 'prompt') {
    const msg = text.trim()
    const images = tab.attachments
    if (!msg && !images.length) return
    if (images.length && !tab.imagesAllowed) {
      tab.toast('error', t('composer.imagesUnsupported'))
      return
    }
    const size = commandBytes('prompt', promptParams(msg, images, mode))
    if (size > FRAME_LIMIT) {
      tab.toast('error', t('composer.messageTooLarge', { size: bytes(size), limit: bytes(FRAME_LIMIT) }))
      return
    }
    if (msg) history.unshift(msg)
    histPos = -1
    text = ''
    tab.attachments = []
    queueMicrotask(resize)
    void tab.send(msg, mode, images)
  }

  function paste(e: ClipboardEvent) {
    const files = imageFiles(e.clipboardData)
    if (!files.length) return
    e.preventDefault()
    void tab.attach(files)
  }

  function picked(e: Event & { currentTarget: HTMLInputElement }) {
    void tab.attach(Array.from(e.currentTarget.files ?? []))
    e.currentTarget.value = ''
  }

  function complete(cmd: any) {
    text = '/' + cmd.name + ' '
    ta.focus()
  }

  function key(e: KeyboardEvent) {
    if (mentionOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        msel = (msel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length
        e.preventDefault()
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
        chooseMention(hits[msel])
        e.preventDefault()
        return
      }
      if (e.key === 'Escape') {
        dismissed = mention!.start
        e.preventDefault()
        return
      }
    }
    if (slash.length) {
      if (e.key === 'ArrowDown') {
        sel = (sel + 1) % slash.length
        e.preventDefault()
        return
      }
      if (e.key === 'ArrowUp') {
        sel = (sel - 1 + slash.length) % slash.length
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
    if (e.key === 'Escape' && text) {
      // Clears the draft first; a second Escape then stops a reply. Deleting
      // through the editor keeps Ctrl+Z able to bring the text back.
      e.preventDefault()
      ta.select()
      if (!document.execCommand('delete')) text = ''
      histPos = -1
      return
    }
    if (e.key === 'Escape' && tab.busy) {
      e.preventDefault()
      void tab.abort()
      return
    }
    if (e.key === 'ArrowUp' && !text.includes('\n') && ta.selectionStart === 0 && history.length) {
      histPos = Math.min(histPos + 1, history.length - 1)
      text = history[histPos]
      e.preventDefault()
    } else if (e.key === 'ArrowDown' && histPos >= 0 && !text.includes('\n')) {
      histPos--
      text = histPos >= 0 ? history[histPos] : ''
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
    showThinking = true
  }

  async function setThinking(level: string) {
    showThinking = false
    await tab.command('set_thinking_level', { level })
  }

  const ctx = $derived(tab.state?.contextUsage)
  const ctxPct = $derived(ctx?.percent ?? 0)
  const model = $derived(tab.state?.model)
  const thinking = $derived(tab.state?.configuredThinkingLevel ?? tab.state?.thinkingLevel)
  const cost = $derived(tab.stats?.cost)
</script>

<div class="wrap">
  <TodoPanel {tab} />
  {#if tab.queue.steering.length || tab.queue.followUp.length}
    <div class="queue">
      {#each tab.queue.steering as q, i (i + q)}
        <span class="qchip"><span class="faint">{t('composer.queuedNow')}</span> {q}
          <button onclick={() => tab.removeQueued(q, 'steering')}>✕</button></span>
      {/each}
      {#each tab.queue.followUp as q, i (i + q)}
        <span class="qchip"><span class="faint">{t('composer.queuedLater')}</span> {q}
          <button onclick={() => tab.removeQueued(q, 'followUp')}>✕</button></span>
      {/each}
    </div>
  {/if}

  {#if tab.runningSubagents}
    <div class="subs">
      <Kite size={10} flying />
      <span class="dim">{t('composer.subagentsRunning', { n: tab.runningSubagents })}</span>
      {#if tab.canCancelSubagents}
        <button class="btn danger" onclick={() => tab.cancelSubagents()}>{t('composer.cancelSubagents', { n: tab.runningSubagents })}</button>
      {/if}
    </div>
  {/if}

  <div class="box" class:busy={tab.working}>
    {#if slash.length}
      <div class="slash">
        {#each slash as c, i (c.name)}
          <button class="srow" class:sel={i === sel} onmouseenter={() => (sel = i)} onclick={() => complete(c)}>
            <span class="mono">/{c.name}</span>
            {#if c.input?.hint}<span class="faint mono">{c.input.hint}</span>{/if}
            <span class="dim ellipsis">{c.description ?? ''}</span>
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
    {#if tab.attachments.length}
      <div class="thumbs">
        {#each tab.attachments as a, i (i)}
          <div class="thumb">
            <button class="open" onclick={() => (viewing = dataUrl(a))} title={a.name || t('message.attachment')}>
              <img src={dataUrl(a)} alt={a.name || t('message.attachment')} />
            </button>
            <button class="rm" onclick={() => tab.attachments.splice(i, 1)} title={t('composer.removeImage')} aria-label={t('composer.removeImage')}>✕</button>
          </div>
        {/each}
      </div>
    {/if}
    <div class="input">
      <textarea
        data-composer
        bind:this={ta}
        bind:value={text}
        oninput={() => {
          resize()
          syncCaret()
        }}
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
    <input bind:this={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onchange={picked} />
    <div class="bar">
      <button
        class="chip attach"
        onclick={() => fileInput.click()}
        disabled={tab.blocked || !tab.imagesAllowed}
        title={tab.imagesAllowed ? t('composer.attachHint') : t('composer.imagesUnsupported')}
        aria-label={t('composer.attachHint')}><Icon name="paperclip" size={14} /></button>
      <div class="pop">
        <button class="chip" onclick={() => (showModels = !showModels)} title={t('composer.modelHint')}>
          <span class="mono">{model?.name ?? model?.id ?? t('composer.model')}</span><span class="faint">▾</span>
        </button>
        {#if showModels}<ModelPicker {tab} onClose={() => (showModels = false)} />{/if}
      </div>
      <div class="pop">
        <button class="chip" onclick={openThinking} title={t('composer.thinkingHint')}>
          <span>{t('composer.thinking', { level: thinking ?? t('composer.thinkingDefault') })}</span><span class="faint">▾</span>
        </button>
        {#if showThinking}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <div class="backdrop" onclick={() => (showThinking = false)}></div>
          <div class="menu">
            {#if levels.length === 0}<div class="faint item">{t('composer.noLevels')}</div>{/if}
            {#each ['auto', ...levels] as l (l)}
              <button class="item" class:cur={l === thinking} onclick={() => setThinking(l)}>{l}</button>
            {/each}
          </div>
        {/if}
      </div>
      <span class="spacer"></span>
      {#if ctx}
        <span class="meter" title={t('composer.context', { used: tokens(ctx.tokens), total: tokens(ctx.contextWindow) })}>
          <span class="track"><span class="fill" class:hi={ctxPct > 75} style={`width:${Math.min(100, ctxPct)}%`}></span></span>
          <span class="faint">{Math.round(ctxPct)}%</span>
        </span>
      {/if}
      {#if cost}<span class="faint cost">{money(cost)}</span>{/if}
      {#if tab.busy}
        <button class="btn stop" onclick={() => tab.abort()} title={t('composer.stopHint')}>{t('composer.stop')}</button>
      {:else}
        <button class="btn primary send" onclick={() => submit()} disabled={tab.blocked || (!text.trim() && !tab.attachments.length)} title={t('composer.sendHint')}>↑</button>
      {/if}
    </div>
  </div>
</div>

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
    border: 1px solid var(--border);
    border-radius: var(--radius);
    transition: border-color 0.15s;
  }
  .box:focus-within {
    border-color: var(--text-faint);
  }
  .box.busy {
    border-color: color-mix(in srgb, var(--accent) 40%, transparent);
  }
  /* The prompt line of the log. */
  .input {
    position: relative;
  }
  /* The prompt marker sits on the first line: same top and line height as the text. */
  .input::before {
    content: '›';
    position: absolute;
    left: 13px;
    top: 12px;
    font: 600 15px var(--mono);
    line-height: calc(var(--fs-prose) * 1.55);
    color: var(--accent);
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
    max-height: 260px;
    user-select: text;
  }
  textarea::placeholder {
    color: var(--text-faint);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px 6px 8px;
  }
  .attach {
    padding: 0 7px;
  }
  .attach:disabled {
    opacity: 0.4;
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
    font-size: 10px;
    color: var(--text);
    background: var(--bg-active);
    border: 1px solid var(--border);
    border-radius: 50%;
  }
  .thumb .rm:hover {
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
    font-size: 15px;
  }
  .stop {
    height: 30px;
    color: var(--text);
  }
  .meter {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-xs);
    margin-right: 6px;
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
    background: var(--accent);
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
    background: var(--bg-active);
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
  .item:hover {
    background: var(--bg-active);
  }
  .item.cur {
    color: var(--accent);
  }
</style>
