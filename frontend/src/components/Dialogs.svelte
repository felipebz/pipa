<script lang="ts">
  import type { TabState, UiRequest } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { addOtherInputs, collectForm, formMarkup } from '../lib/form'
  import { requestHead } from '../lib/permission'
  import ApprovalPreview from './ApprovalPreview.svelte'

  let { tab }: { tab: TabState } = $props()

  const req = $derived<UiRequest | undefined>(tab.ui[0])
  // An approval shows what it approves when its call is known; else only omp's text, as before.
  const target = $derived(req ? tab.approvalTargetOf(req) : null)
  let value = $state('')
  let formEl = $state<HTMLFormElement>()
  let box = $state<HTMLDivElement>()

  // Take focus when a choice appears, so 1-9, Enter and Esc answer it.
  $effect(() => {
    if (req && box && (req.method === 'select' || req.method === 'confirm')) {
      box.querySelector<HTMLElement>('.opt, .btn.primary')?.focus()
    }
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

  $effect(() => {
    if (req?.method === 'form' && formEl) {
      formEl.innerHTML = formMarkup(req.html ?? '')
      addOtherInputs(formEl)
      formEl.querySelector<HTMLElement>('input, select, textarea')?.focus()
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

  function keydown(e: KeyboardEvent) {
    if (!req) return
    if (e.key === 'Escape') {
      cancel()
      e.preventDefault()
    } else if (
      req.method === 'select' &&
      /^[1-9]$/.test(e.key) &&
      !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
    ) {
      const opt = req.options?.[Number(e.key) - 1]
      if (opt != null) {
        e.preventDefault()
        answer({ value: opt })
      }
    }
  }
</script>

<svelte:window onkeydown={keydown} />

{#if req}
  <div class="dialog" class:approval={req.approval} class:wide={!!target} bind:this={box}>
    {#if req.method === 'select'}
      {#if req.approval}
        <div class="from faint small ellipsis">
          {target?.subagent ? t('permission.fromSubagent', { tab: tab.title, agent: target.subagent.id }) : t('permission.fromTab', { tab: tab.title })}
        </div>
      {/if}
      <div class="title">{req.approval ? t('dialog.permission') : t('dialog.choose')}</div>
      {#if target}
        {#if !target.nested}<div class="text selectable">{requestHead(req.title ?? '')}</div>{/if}
        <ApprovalPreview run={target.run} nested={target.nested ? req.title : undefined} cwd={tab.cwd} onFail={(m) => tab.toast('error', m)} />
      {:else}
        <div class="text selectable">{req.title}</div>
      {/if}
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
      {#if req.message}<div class="text selectable">{req.message}</div>{/if}
      <div class="actions">
        <button class="btn" onclick={() => answer({ confirmed: false })}>{t('dialog.no')}</button>
        <button class="btn primary" onclick={() => answer({ confirmed: true })}>{t('dialog.yes')}</button>
      </div>
    {:else if req.method === 'input' || req.method === 'editor'}
      <div class="title">{req.title}</div>
      {#if req.method === 'input'}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="field"
          type={req.secret ? 'password' : 'text'}
          bind:value
          placeholder={req.placeholder ?? ''}
          autofocus
          onkeydown={(e) => e.key === 'Enter' && answer({ value })}
        />
      {:else}
        <textarea class="field mono" rows="8" bind:value></textarea>
      {/if}
      <div class="actions">
        <button class="btn" onclick={cancel}>{t('dialog.cancel')}</button>
        <button class="btn primary" onclick={() => answer({ value })}>{t('dialog.send')}</button>
      </div>
    {:else if req.method === 'ask'}
      <div class="title">{t('dialog.question')}</div>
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
      <div class="actions">
        <button class="btn" onclick={cancel}>{t('dialog.skip')}</button>
        <button class="btn primary" onclick={submitAsk}>{t('dialog.answer')}</button>
      </div>
    {:else if req.method === 'form'}
      <div class="title">{t('dialog.question')}</div>
      <form class="form selectable" bind:this={formEl} onsubmit={submitForm}></form>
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
{/if}

<style>
  .dialog {
    max-width: 804px;
    margin: 0 auto 10px;
    width: calc(100% - 56px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px 16px;
  }
  .dialog.wide {
    max-width: 960px;
  }
  .from {
    margin-bottom: 4px;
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
    word-break: break-word;
    margin-bottom: 10px;
    color: var(--text-dim);
    max-height: 220px;
    overflow: auto;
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
    background: var(--bg-active);
  }
  .opt:focus-visible {
    outline: none;
    box-shadow: inset 2px 0 var(--accent);
  }
  .mark {
    color: var(--accent);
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
    border: 1px solid var(--border);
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
    border: 1px solid var(--border);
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
    accent-color: var(--accent);
  }
</style>
