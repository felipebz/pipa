<script lang="ts">
  import { untrack } from 'svelte'
  import type { TabState, UiRequest } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { addOtherInputs, collectForm, formMarkup } from '../lib/form'
  import { requestHead } from '../lib/permission'
  import { layerOpen } from '../lib/layers'
  import ApprovalPreview from './ApprovalPreview.svelte'

  let { tab }: { tab: TabState } = $props()

  const req = $derived<UiRequest | undefined>(tab.ui[0])
  // An approval shows what it approves when its call is known; else only omp's text, as before.
  const target = $derived(req ? tab.approvalTargetOf(req) : null)
  let value = $state('')
  let formEl = $state<HTMLFormElement>()
  let box = $state<HTMLDivElement>()
  /** Whether focus is inside the request; keys answer it only then. */
  let inside = $state(false)
  /** When the request on screen appeared: a key pressed before it can't answer it. */
  let shownAt = 0

  function editable(el: EventTarget | Element | null) {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
    if (el instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(el.type)
    return el instanceof HTMLElement && el.isContentEditable
  }

  /** Focus a request's field, or the request itself: never an option, so nothing is pre-selected for Enter. */
  function focusRequest() {
    if (!box || !req) return
    const field =
      req.method === 'input' || req.method === 'editor'
        ? box.querySelector<HTMLElement>('input, textarea')
        : req.method === 'form'
          ? formEl?.querySelector<HTMLElement>('input, select, textarea')
          : null
    ;(field ?? box).focus()
    inside = box.contains(document.activeElement)
  }

  // A request that appears (new, or back with its tab) takes focus, unless a layer is open or the
  // user is typing elsewhere (the composer): then it only shows that it waits, with the shortcut to reach it.
  $effect(() => {
    const r = req
    const el = box
    if (!r || !el || (r.method === 'form' && !formEl)) return
    untrack(() => {
      shownAt = performance.now()
      if (r.method === 'form' && formEl) {
        formEl.innerHTML = formMarkup(r.html ?? '')
        addOtherInputs(formEl)
      }
      const at = document.activeElement
      if (layerOpen() || (at && !el.contains(at) && editable(at))) inside = el.contains(at)
      else focusRequest()
    })
  })
  // A call's card asked to reach the request.
  $effect(() => {
    if (tab.requestReach) untrack(focusRequest)
  })
  let answers = $state<Record<string, { selected: string[]; custom: string }>>({})

  $effect(() => {
    const r = req
    if (!r) return
    value = r.method === 'editor' ? (r.prefill ?? '') : ''
    if (r.method === 'ask') {
      const a: Record<string, { selected: string[]; custom: string }> = {}
      for (const q of r.questions ?? []) {
        const rec = q.recommended != null ? q.options?.[q.recommended]?.label : undefined
        a[q.id] = { selected: rec ? [rec] : [], custom: '' }
      }
      answers = a
    }
  })

  function answer(response: Record<string, any>) {
    if (req) void tab.answer(req.id, response)
  }

  function cancel() {
    answer({ cancelled: true })
  }

  function submitForm(e: Event) {
    e.preventDefault()
    if (!formEl) return
    if (!formEl.reportValidity()) return
    answer({ data: collectForm(formEl) })
  }

  function submitAsk() {
    const list = (req?.questions ?? []).map((q: any) => {
      const a = answers[q.id]
      const out: any = { id: q.id, selectedOptions: a?.custom.trim() && !q.multi ? [] : (a?.selected ?? []) }
      if (a?.custom.trim()) out.customInput = a.custom.trim()
      return out
    })
    answer({ answers: list })
  }

  function toggle(q: any, label: string) {
    const a = answers[q.id]
    if (q.multi) {
      a.selected = a.selected.includes(label) ? a.selected.filter((l) => l !== label) : [...a.selected, label]
    } else {
      a.selected = [label]
      a.custom = ''
    }
  }

  /** Keys answer only a request that has focus, with nothing over it, from a fresh, unmodified press. */
  function keydown(e: KeyboardEvent) {
    if (!req) return
    const stale = e.repeat || e.timeStamp < shownAt
    if (stale || e.isComposing || e.defaultPrevented || layerOpen()) {
      // A held Enter or Space must not click the option it lands on either.
      if (stale && !editable(e.target) && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
      return
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
    } else if (req.method === 'select' && /^[1-9]$/.test(e.key) && !e.shiftKey && !editable(e.target)) {
      const opt = req.options?.[Number(e.key) - 1]
      if (opt != null) {
        e.preventDefault()
        answer({ value: opt })
      }
    }
  }

  // Alt+↑ reaches a waiting request from anywhere (the composer included), unless a layer is open.
  function jump(e: KeyboardEvent) {
    if (!req || e.key !== 'ArrowUp' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || layerOpen()) return
    e.preventDefault()
    e.stopPropagation()
    focusRequest()
  }
</script>

<svelte:window onkeydowncapture={jump} />

{#if req}
  {#key req.id}
  <div
    class="dialog"
    class:approval={req.approval}
    class:wide={!!target}
    role="dialog"
    aria-label={req.title ?? t('dialog.question')}
    tabindex="-1"
    bind:this={box}
    onkeydown={keydown}
    onfocusin={() => (inside = true)}
    onfocusout={(e) => (inside = !!box?.contains(e.relatedTarget as Node | null))}
  >
    <!-- The origin and, while the focus is elsewhere, the way to reach the request: one line. -->
    {#if !inside || (req.method === 'select' && req.approval)}
      <div class="top">
        {#if req.method === 'select' && req.approval}
          <span class="from faint small ellipsis">
            {target?.subagent ? t('permission.fromSubagent', { tab: tab.title, agent: target.subagent.id }) : t('permission.fromTab', { tab: tab.title })}
          </span>
        {/if}
        {#if !inside}
          <button class="jump small" onclick={focusRequest}>{t('dialog.waiting', { key: 'Alt+↑' })}</button>
        {/if}
      </div>
    {/if}
    {#if req.method === 'select'}
      <div class="title">{req.approval ? t('dialog.permission') : t('dialog.choose')}</div>
      <div class="scroll">
        {#if target}
          {#if !target.nested}<div class="text selectable">{requestHead(req.title ?? '')}</div>{/if}
          <ApprovalPreview run={target.run} nested={target.nested ? req.title : undefined} cwd={tab.cwd} onFail={(m) => tab.toast('error', m)} />
        {:else}
          <div class="text selectable">{req.title}</div>
        {/if}
      </div>
      <div class="options">
        {#each req.options ?? [] as opt, i (i)}
          <button class="opt" onclick={() => answer({ value: opt })}>
            <kbd>{i + 1}</kbd>
            <span>{opt}</span>
            {#if req.optionDetails?.[i]?.description}<span class="faint desc">{req.optionDetails[i].description}</span>{/if}
          </button>
        {/each}
      </div>
    {:else if req.method === 'confirm'}
      <div class="title">{req.title}</div>
      {#if req.message}<div class="scroll"><div class="text selectable">{req.message}</div></div>{/if}
      <div class="actions">
        <button class="btn" onclick={() => answer({ confirmed: false })}>{t('dialog.no')}</button>
        <button class="btn primary" onclick={() => answer({ confirmed: true })}>{t('dialog.yes')}</button>
      </div>
    {:else if req.method === 'input' || req.method === 'editor'}
      <div class="title">{req.title}</div>
      <div class="scroll">
        {#if req.method === 'input'}
          <input
            class="field"
            type={req.secret ? 'password' : 'text'}
            bind:value
            placeholder={req.placeholder ?? ''}
            onkeydown={(e) => e.key === 'Enter' && !e.isComposing && !e.repeat && e.timeStamp >= shownAt && answer({ value })}
          />
        {:else}
          <textarea class="field mono" rows="8" bind:value></textarea>
        {/if}
      </div>
      <div class="actions">
        <button class="btn" onclick={cancel}>{t('dialog.cancel')}</button>
        <button class="btn primary" onclick={() => answer({ value })}>{t('dialog.send')}</button>
      </div>
    {:else if req.method === 'ask'}
      <div class="title">{t('dialog.question')}</div>
      <div class="scroll">
        {#each req.questions ?? [] as q (q.id)}
          <div class="q">
            {#if q.header}<div class="faint small">{q.header}</div>{/if}
            <div class="text selectable">{q.question}</div>
            <div class="options">
              {#each q.options ?? [] as o, i (i)}
                <button class="opt" class:on={answers[q.id]?.selected.includes(o.label)} onclick={() => toggle(q, o.label)}>
                  <span class="mark">{q.multi ? (answers[q.id]?.selected.includes(o.label) ? '☑' : '☐') : answers[q.id]?.selected.includes(o.label) ? '◉' : '○'}</span>
                  <span>{o.label}</span>
                  {#if o.description}<span class="faint desc">{o.description}</span>{/if}
                </button>
              {/each}
              {#if answers[q.id]}
                <input class="field" placeholder={t('dialog.otherAnswer')} bind:value={answers[q.id].custom} />
              {/if}
            </div>
          </div>
        {/each}
      </div>
      <div class="actions">
        <button class="btn" onclick={cancel}>{t('dialog.skip')}</button>
        <button class="btn primary" onclick={submitAsk}>{t('dialog.answer')}</button>
      </div>
    {:else if req.method === 'form'}
      <div class="title">{t('dialog.question')}</div>
      <div class="scroll"><form class="form selectable" bind:this={formEl} onsubmit={submitForm}></form></div>
      <div class="actions">
        <button class="btn" onclick={cancel}>{t('dialog.skip')}</button>
        <button class="btn primary" onclick={submitForm}>{t('dialog.answer')}</button>
      </div>
    {:else}
      <div class="title">{t('dialog.unsupported', { method: req.method })}</div>
      <div class="actions"><button class="btn" onclick={cancel}>{t('dialog.dismiss')}</button></div>
    {/if}
    {#if tab.ui.length > 1}<div class="faint small more">{t('dialog.queued', { n: tab.ui.length - 1 })}</div>{/if}
  </div>
  {/key}
{/if}

<style>
  /* The origin, the question and every answer always show; only the middle
     (the preview, the text, the questions) gives up its height and scrolls. */
  .dialog {
    max-width: 804px;
    margin: 0 auto 10px;
    width: calc(100% - 56px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    flex: 0 1 auto;
    min-height: 0;
  }
  .dialog > * {
    flex: none;
  }
  .dialog > .scroll {
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }
  .scroll > * {
    flex: none;
  }
  /* An approval's preview shrinks first and scrolls inside its frame. */
  .scroll > :global(.preview) {
    flex: 0 1 auto;
    min-height: 3em;
  }
  .dialog:focus {
    outline: none;
  }
  .top {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin-bottom: 4px;
  }
  .from {
    flex: 1;
    min-width: 0;
  }
  .jump {
    flex: none;
    margin-left: auto;
    padding: 0;
    color: var(--needs-you);
    white-space: nowrap;
  }
  .jump:hover {
    text-decoration: underline;
  }
  .dialog.wide {
    max-width: 960px;
  }
  /* With a preview, only the preview scrolls: one scrollbar. */
  .dialog > .scroll:has(> :global(.preview)) {
    overflow: hidden;
  }
  .dialog.approval {
    border-color: color-mix(in srgb, var(--warn) 45%, transparent);
  }
  .title {
    font-weight: 600;
    margin-bottom: 6px;
  }
  .approval .title {
    color: var(--warn);
  }
  .text {
    white-space: pre-wrap;
    overflow-wrap: break-word;
    margin-bottom: 10px;
    color: var(--text-dim);
  }
  .options {
    display: flex;
    flex-direction: column;
  }
  .opt {
    display: flex;
    align-items: baseline;
    gap: 10px;
    text-align: left;
    padding: 7px 10px;
    border-radius: 0;
    background: transparent;
  }
  .opt + .opt {
    border-top: 1px solid var(--border-soft);
  }
  .opt:hover,
  .opt:focus-visible,
  .opt.on {
    background: var(--sel-bg);
  }
  .opt:focus-visible {
    outline: none;
    box-shadow: inset 2px 0 var(--focus-ring);
  }
  .mark {
    color: var(--sel-mark);
  }
  .desc {
    font-size: var(--fs-sm);
  }
  .q + .q {
    margin-top: 12px;
  }
  .field {
    width: 100%;
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    padding: 7px 10px;
    outline: none;
    user-select: text;
    margin-top: 4px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .more {
    margin-top: 6px;
  }
  .form :global(fieldset) {
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    margin: 0 0 10px;
    padding: 8px 12px 10px;
  }
  .form :global(legend) {
    padding: 0 4px;
    color: var(--text);
  }
  .form :global(label) {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 0;
    cursor: pointer;
  }
  .form :global(input[type='text']),
  .form :global(input[type='number']),
  .form :global(input[type='email']),
  .form :global(input[type='url']),
  .form :global(textarea),
  .form :global(select) {
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    padding: 5px 8px;
    outline: none;
    width: 100%;
  }
  .form :global(input.other) {
    margin-top: 4px;
  }
  .form :global(input[type='radio']),
  .form :global(input[type='checkbox']) {
    accent-color: var(--sel-mark);
  }
</style>
