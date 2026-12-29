<script lang="ts">
  import { tick, untrack } from 'svelte'
  import type { RequestDraft, TabState, UiRequest } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { addOtherInputs, collectForm, formMarkup } from '../lib/form'
  import { requestHead } from '../lib/permission'
  import { approvalOptionLabel, permanentOption } from '../lib/approvalOptions'
  import { toolSummary } from '../lib/tools'
  import { cycleFocus, layerOpen } from '../lib/layers'
  import ApprovalPreview from './ApprovalPreview.svelte'
  import Markdown from './Markdown.svelte'
  import { svc } from '../lib/bridge'
  import { openFile } from '../lib/open'
  import { planPreview, planSlug } from '../lib/plan'

  let { tab }: { tab: TabState } = $props()

  const req = $derived<UiRequest | undefined>(tab.ui[0])
  // An approval shows what it approves when its call is known; else only omp's text, as before.
  const target = $derived(req ? tab.approvalTargetOf(req) : null)
  /** The plan a plan approval asks about: its file, read whole (null when it can't be, undefined until then). */
  const planPath = $derived(req?.method === 'select' && req.approval && req.planFilePath ? (req.planFilePath as string) : null)
  const planName = $derived(planPath ? planSlug(req?.title, planPath) : '')
  let planText = $state<string | null | undefined>(undefined)
  $effect(() => {
    const path = planPath
    void req?.id
    planText = undefined
    if (!path) return
    let live = true
    svc.ReadText(tab.id, path).then(
      (text) => live && (planText = text),
      () => live && (planText = null),
    )
    return () => (live = false)
  })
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

  /** Focus a request's field, or the request itself: never an option, so nothing is pre-selected for Enter.
      A request that doesn't fit opens first, over the conversation. */
  function focusRequest() {
    if (!box || !req) return
    if (compact && !reviewing) {
      reviewing = true
      void tick().then(focusRequest)
      return
    }
    const field =
      req.method === 'input' || req.method === 'editor'
        ? box.querySelector<HTMLElement>('input, textarea')
        : req.method === 'form'
          ? formEl?.querySelector<HTMLElement>('input, select, textarea')
          : null
    ;(field ?? box).focus()
    inside = box.contains(document.activeElement)
  }

  // What was done in a request is kept in the tab (requestDrafts) while it waits, so a request
  // left for another tab comes back as it was: fields, choices, the preview's scroll, the focus.
  // Defaults and the recommendation apply only the first time a request shows.
  function draftOf(r: UiRequest): RequestDraft {
    let d = tab.requestDrafts.get(r.id)
    if (!d) tab.requestDrafts.set(r.id, (d = { scroll: {}, focused: false, shown: false }))
    return d
  }
  const draft = () => (req ? tab.requestDrafts.get(req.id) : undefined)

  /** An element's place in the request: child positions down from it, without the top line
      (it comes and goes with the focus). */
  function pathOf(el: Element): string | null {
    const steps: number[] = []
    for (let e: Element = el; e !== box; ) {
      const p = e.parentElement
      if (!p) return null
      const at = kids(p).indexOf(e)
      if (at < 0) return null
      steps.unshift(at)
      e = p
    }
    return steps.join('/')
  }
  function atPath(path: string): HTMLElement | null {
    let e: Element | undefined = box
    if (path) for (const s of path.split('/')) e = e && kids(e)[Number(s)]
    return e instanceof HTMLElement ? e : null
  }
  function kids(p: Element): Element[] {
    const all = Array.from(p.children)
    return p === box ? all.filter((k) => !k.classList.contains('top')) : all
  }

  type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  const fieldsOf = (form: HTMLFormElement) => Array.from(form.querySelectorAll<Field>('input, select, textarea'))
  function saveFields(d: RequestDraft) {
    if (!formEl) return
    d.fields = fieldsOf(formEl).map((el) => ({
      value: el.value,
      checked: el instanceof HTMLInputElement && el.checked,
      selected: el instanceof HTMLSelectElement ? Array.from(el.options, (o) => o.selected) : undefined,
    }))
  }
  function restoreFields(form: HTMLFormElement, fields: NonNullable<RequestDraft['fields']>) {
    fieldsOf(form).forEach((el, i) => {
      const f = fields[i]
      if (!f) return
      if (el instanceof HTMLSelectElement) Array.from(el.options).forEach((o, j) => (o.selected = !!f.selected?.[j]))
      else if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) el.checked = f.checked
      else if (el.type !== 'file') el.value = f.value
    })
  }

  function saveFocus() {
    const d = draft()
    const at = document.activeElement
    if (!d || !box || !at || !box.contains(at)) return
    const path = pathOf(at)
    if (path == null) return
    let start: number | null = null
    let end: number | null = null
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) {
      try {
        start = at.selectionStart
        end = at.selectionEnd
      } catch {
        // a field without a caret (number, date)
      }
    }
    d.focus = { at: path, start, end }
    d.focused = true
  }
  function edited() {
    const d = draft()
    if (d && req?.method === 'form') saveFields(d)
    saveFocus()
  }
  function scrolled(e: Event) {
    const d = draft()
    const el = e.target
    if (!d || !(el instanceof HTMLElement) || !box?.contains(el)) return
    const path = pathOf(el)
    if (path != null) d.scroll[path] = el.scrollTop
  }
  function focusIn() {
    inside = true
    saveFocus()
  }
  function focusOut(e: FocusEvent) {
    inside = !!box?.contains(e.relatedTarget as Node | null)
    const d = draft()
    const el = box
    if (inside || !d || !el) return
    // Focus moved elsewhere: the request no longer had it. Gone with its tab, it still did.
    if (e.relatedTarget) d.focused = false
    else queueMicrotask(() => {
      if (el.isConnected && !el.contains(document.activeElement)) d.focused = false
    })
  }

  /** Back on a request: its scroll, and the focus where it was, if it was in the request and nothing is open over it. */
  async function restoreView(d: RequestDraft) {
    // as left: focusing below records the focus anew
    const { focus, focused } = d
    const scroll = Object.entries(d.scroll)
    const r = req
    await tick()
    // switched again meanwhile: that request is the one on screen now
    if (req !== r) return
    const put = () => {
      for (const [path, top] of scroll) {
        const el = atPath(path)
        if (el) el.scrollTop = top
      }
    }
    put()
    requestAnimationFrame(put)
    if (!focused || layerOpen()) return
    if (compact && !reviewing) {
      reviewing = true
      await tick()
      if (req !== r) return
    }
    const el = (focus && atPath(focus.at)) || box
    if (!el) return
    el.focus({ preventScroll: true })
    if (focus?.start != null && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      try {
        el.setSelectionRange(focus.start, focus.end ?? focus.start)
        saveFocus()
      } catch {
        // a field without a caret
      }
    }
    inside = !!box?.contains(document.activeElement)
    put()
  }

  // A request that shows for the first time takes focus, unless a layer is open or the user is
  // typing elsewhere (the composer): then it only shows that it waits, with the shortcut to reach it.
  // One that comes back (with its tab) is put back as it was.
  $effect(() => {
    const r = req
    const el = box
    if (!r || !el || (r.method === 'form' && !formEl)) return
    untrack(() => {
      shownAt = performance.now()
      const d = draftOf(r)
      const fresh = !d.shown
      d.shown = true
      if (r.method === 'form' && formEl) {
        formEl.innerHTML = formMarkup(r.html ?? '')
        addOtherInputs(formEl)
        if (d.fields) restoreFields(formEl, d.fields)
      }
      const at = document.activeElement
      if (!fresh) {
        inside = el.contains(at)
        void restoreView(d)
      } else if (layerOpen() || (at && !el.contains(at) && editable(at))) inside = el.contains(at)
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
    untrack(() => {
      const d = draftOf(r)
      value = d.value ?? (r.method === 'editor' ? (r.prefill ?? '') : '')
      if (r.method !== 'ask') return
      if (d.answers) {
        answers = d.answers
        return
      }
      const a: Record<string, { selected: string[]; custom: string }> = {}
      for (const q of r.questions ?? []) {
        const rec = q.recommended != null ? q.options?.[q.recommended]?.label : undefined
        a[q.id] = { selected: rec ? [rec] : [], custom: '' }
      }
      answers = a
      // the state proxy itself: what is chosen from here on lands in the draft
      d.answers = answers
    })
  })
  // The text of an input or editor, as it is typed.
  $effect(() => {
    const v = value
    untrack(() => {
      const d = draft()
      if (d && (req?.method === 'input' || req?.method === 'editor')) d.value = v
    })
  })

  /** omp's option that approves a plan; the other one leaves the agent waiting for what to change. */
  const APPROVE_PLAN = 'Approve and execute'

  function answer(response: Record<string, any>) {
    if (!req) return
    void tab.answer(req.id, response)
    // A plan to refine: what to change is written in the composer.
    if (planPath && response.value !== undefined && response.value !== APPROVE_PLAN)
      void tick().then(() => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]:not(:disabled)')?.focus())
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

  const picked = (q: any, label: string) => !!answers[q.id]?.selected.includes(label)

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
    if (reviewing) cycleFocus(e, box!)
    if (e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'Escape') {
      e.preventDefault()
      // Reviewed over the conversation, Esc goes back without deciding.
      if (reviewing) {
        reviewing = false
        void tick().then(() => host?.querySelector<HTMLElement>('.review-btn')?.focus())
      } else cancel()
    } else if (req.method === 'select' && /^[1-9]$/.test(e.key) && !e.shiftKey && !editable(e.target)) {
      const opt = req.options?.[Number(e.key) - 1]
      // A permission that outlives the session takes a click, or Tab and Enter: never a number.
      if (opt != null && !permanentOption(req, opt)) {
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

  /** What an approval acts on, always in view: the file it writes or edits, the command it runs. */
  const targetLine = $derived.by(() => {
    if (!req?.approval) return null
    if (planPath) return t('plan.approve', { slug: planName })
    const run = target?.run
    const a = run?.args && typeof run.args === 'object' ? run.args : {}
    if (run?.name === 'bash' && typeof a.command === 'string') return '$ ' + a.command
    const path = run?.name === 'edit' ? toolSummary('edit', a) : typeof a.path === 'string' ? a.path : ''
    return path || requestHead(req.title ?? '')
  })

  // The title, the target and every answer always show; only the preview gives up its height.
  // When even they don't fit, a button stands in for the request and opens it over the
  // conversation: never an answer shown alone. The request stays mounted meanwhile (a form keeps
  // what was typed).
  let host = $state<HTMLDivElement>()
  /** too short for the request: the button shows instead */
  let compact = $state(false)
  /** the request open over the conversation, from the button or Alt+↑ */
  let reviewing = $state(false)
  /** the height the request needed when it last didn't fit */
  let need = 0
  let width = 0

  /** The height an approval's preview shows at least, a few lines of code; all of a shorter one. */
  function previewRoom(): { visible: number; wanted: number } | null {
    const preview = box?.querySelector<HTMLElement>('.scroll > .preview')
    const scroll = preview?.parentElement
    if (!preview || !scroll) return null
    const pr = preview.getBoundingClientRect()
    const sr = scroll.getBoundingClientRect()
    const visible = Math.max(0, Math.min(pr.bottom, sr.bottom) - Math.max(pr.top, sr.top))
    const pre = preview.querySelector<HTMLElement>('pre')
    // A plan reads as prose: a few of its lines, whatever it starts with.
    if (preview.classList.contains('plan')) {
      const css = getComputedStyle(preview)
      const line = parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.5 || 20
      return { visible, wanted: Math.min(preview.scrollHeight, Math.ceil((parseFloat(css.paddingTop) || 0) + 5 * line)) }
    }
    if (!pre) return { visible, wanted: Math.min(preview.scrollHeight, pr.height) }
    const css = getComputedStyle(pre)
    // what comes before the code (the file's name, a label), then four of its lines
    const before = pre.getBoundingClientRect().top - pr.top + preview.scrollTop
    const lines = before + parseFloat(css.paddingTop) + 4 * (parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.5)
    return { visible, wanted: Math.min(preview.scrollHeight, Math.ceil(lines)) }
  }

  function fit() {
    if (!host || !box || reviewing) return
    const w = host.clientWidth
    if (w !== width) {
      // At another width the lines wrap anew: measure the whole request again.
      width = w
      if (compact) {
        compact = false
        return
      }
    }
    if (!compact) {
      const scroll = box.querySelector<HTMLElement>(':scope > .scroll')
      const room = previewRoom()
      // Its answers past the bottom, or a preview cut below a few readable lines: the button instead.
      if (box.scrollHeight > box.clientHeight + 1) {
        need = box.scrollHeight - (scroll?.clientHeight ?? 0) + (room?.wanted ?? 0)
        compact = true
      } else if (room && room.visible < room.wanted - 1) {
        need = box.clientHeight - room.visible + room.wanted
        compact = true
      }
    } else {
      // The room the request would have: the button's, and all the history gives up for it.
      const history = host.parentElement?.querySelector<HTMLElement>('.scroller')
      if (host.offsetHeight + (history?.clientHeight ?? 0) >= need + 4) compact = false
    }
  }

  // Reviewed over the conversation, what is behind it (the conversation, the plan, the composer) can't take the focus.
  $effect(() => {
    const slot = host
    if (!reviewing || !slot?.parentElement) return
    const behind = [...slot.parentElement.children].filter((el) => el !== slot && !el.hasAttribute('inert'))
    for (const el of behind) el.setAttribute('inert', '')
    return () => behind.forEach((el) => el.removeAttribute('inert'))
  })

  $effect(() => {
    const el = host
    const b = box
    if (!el || !b || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => fit())
    ro.observe(el)
    ro.observe(b)
    if (el.parentElement) ro.observe(el.parentElement)
    // The history gives up its height for the request: when it gets some back (the plan or the
    // queue above the composer folds again), the request may fit once more.
    const history = el.parentElement?.querySelector('.scroller')
    if (history) ro.observe(history)
    return () => ro.disconnect()
  })
  $effect(() => {
    void req?.id
    untrack(() => {
      compact = false
      reviewing = false
      width = 0
    })
  })
</script>

<svelte:window onkeydowncapture={jump} />

{#if req}
  <div class="slot" bind:this={host}>
  {#if compact && !reviewing}
    <button class="review-btn" onclick={focusRequest}>
      <span class="needs">{t('dialog.review', { key: 'Alt+↑' })}</span>
      {#if targetLine}<span class="faint mono ellipsis">{targetLine}</span>{/if}
    </button>
  {/if}
  {#if reviewing}<div class="scrim" aria-hidden="true"></div>{/if}
  {#key req.id}
  <div
    class={['dialog', { approval: req.approval, stowed: compact && !reviewing, review: reviewing, wide: !!target }]}
    aria-modal={reviewing || undefined}
    role="dialog"
    aria-label={req.title ?? t('dialog.question')}
    tabindex="-1"
    bind:this={box}
    onkeydown={keydown}
    onfocusin={focusIn}
    onfocusout={focusOut}
    oninput={edited}
    onchange={edited}
    onkeyup={saveFocus}
    onpointerup={saveFocus}
    onscrollcapture={scrolled}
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
    {#if req.method === 'select' && planPath}
      <div class="title">{t('plan.approve', { slug: planName })}</div>
      <div class="scroll">
        <div class="preview plan selectable">
          {#if planText != null}
            <Markdown text={planText} />
          {:else if planText === null}
            <div class="faint small">{t('plan.unread')}</div>
            <div class="text selectable">{planPreview(req.title)}</div>
          {/if}
        </div>
      </div>
      <div class="options">
        {#each req.options ?? [] as opt, i (i)}
          <button class={['opt', { primary: opt === APPROVE_PLAN }]} onclick={() => answer({ value: opt })}>
            <kbd>{i + 1}</kbd>
            <span>{approvalOptionLabel(opt)}</span>
          </button>
        {/each}
      </div>
      <div class="actions">
        <button class="btn ghost" disabled={!!tab.host} onclick={() => planPath && openFile(tab, '', planPath, {}, undefined, (m) => tab.toast('error', m))}>{t('plan.openEditor')}</button>
      </div>
    {:else if req.method === 'select'}
      <div class="title">{req.approval ? t('dialog.permission') : t('dialog.choose')}</div>
      {#if targetLine}<div class="target mono selectable" title={targetLine}>{targetLine}</div>{/if}
      <div class="scroll">
        {#if target}
          {#if !target.nested}<div class="text selectable">{requestHead(req.title ?? '')}</div>{/if}
          <ApprovalPreview run={target.run} nested={target.nested ? req.title : undefined} {tab} cwd={tab.cwd} onFail={(m) => tab.toast('error', m)} />
        {:else}
          <div class="text selectable">{req.title}</div>
        {/if}
      </div>
      <div class="options">
        {#each req.options ?? [] as opt, i (i)}
          {const permanent = $derived(permanentOption(req, opt))}
          <button class="opt" title={permanent ? t('dialog.permanentHint') : undefined} onclick={() => answer({ value: opt })}>
            {#if permanent}<kbd class="nokey" aria-hidden="true"></kbd>{:else}<kbd>{i + 1}</kbd>{/if}
            <span>{req.approval ? approvalOptionLabel(opt) : opt}</span>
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
                <button class={['opt', { on: picked(q, o.label) }]} aria-pressed={picked(q, o.label)} onclick={() => toggle(q, o.label)}>
                  <svg class="mark" viewBox="0 0 14 14" aria-hidden="true">
                    {#if q.multi}<rect x="1.5" y="1.5" width="11" height="11" rx="1.5" />{#if picked(q, o.label)}<path d="M4 7.2l2.2 2.3L10.2 4.8" />{/if}
                    {:else}<circle cx="7" cy="7" r="5.5" />{#if picked(q, o.label)}<circle class="in" cx="7" cy="7" r="2.75" />{/if}{/if}
                  </svg>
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
  </div>
{/if}

<style>
  /* The request's place above the composer: it takes the height the history gives up. */
  .slot {
    display: flex;
    flex-direction: column;
    flex: 0 1 auto;
    min-height: 0;
  }
  /* The origin, the question, the target and every answer always show; only the middle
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
  /* Too short for it: the request stays mounted, out of sight, behind its button. */
  .dialog.stowed {
    display: none;
  }
  /* Opened from the button: over the conversation, all of its height. */
  .dialog.review {
    position: absolute;
    z-index: 6;
    inset: 10px 0;
    margin: 0 auto;
    max-height: none;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
  }
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: color-mix(in srgb, var(--bg) 70%, transparent);
  }
  .review-btn {
    display: flex;
    align-items: baseline;
    gap: 10px;
    max-width: 804px;
    width: calc(100% - 56px);
    margin: 0 auto 8px;
    padding: 6px 12px;
    min-width: 0;
    text-align: left;
    background: var(--bg-elev2);
    border: 1px solid color-mix(in srgb, var(--needs-you) 45%, transparent);
    border-radius: var(--radius);
  }
  .review-btn:hover {
    background: var(--hover-bg);
  }
  .needs {
    flex: none;
    color: var(--needs-you);
    font-weight: 600;
  }
  .target {
    font-size: var(--fs-code);
    color: var(--text);
    margin-bottom: 6px;
    /* A long command: two lines, all of it in the tooltip and the preview below. */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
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
  .plan {
    max-height: min(46vh, 440px);
    overflow: auto;
    margin-bottom: 10px;
    padding: 4px 12px;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .opt.primary {
    font-weight: 600;
  }
  .opt.primary kbd {
    color: var(--accent);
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
  /* Where the others have their number: one that takes no key shows none, its text in line with theirs
     (a digit wide, with the padding and the border of a key). */
  .nokey {
    flex: none;
    width: calc(1ch + 10px);
    visibility: hidden;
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
    /* the focus ring, whole: a stripe on one side is not one */
    box-shadow: inset 0 0 0 1px var(--focus-ring);
  }
  .mark {
    flex: none;
    width: calc(14px * var(--ui-scale));
    height: calc(14px * var(--ui-scale));
    position: relative; /* centred on the text, not on its baseline */
    top: calc(2px * var(--ui-scale));
    fill: none;
    stroke: var(--sel-mark);
    stroke-width: 1.3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .mark .in {
    fill: var(--sel-mark);
    stroke: none;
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
  .field:focus {
    border-color: var(--focus-ring);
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
  /* An option: its control beside one block of text that wraps, whatever inline tags it holds. */
  .form :global(label.choice) {
    align-items: flex-start;
  }
  .form :global(label.choice > input) {
    flex: none;
    margin: calc((1lh - 13px) / 2) 0 0;
  }
  .form :global(label.choice > .opt) {
    flex: 1;
    min-width: 0;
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
  .form :global(input[type='text']:focus),
  .form :global(input[type='number']:focus),
  .form :global(input[type='email']:focus),
  .form :global(input[type='url']:focus),
  .form :global(textarea:focus),
  .form :global(select:focus) {
    border-color: var(--focus-ring);
  }
  .form :global(input.other) {
    margin-top: 4px;
  }
  .form :global(input[type='radio']),
  .form :global(input[type='checkbox']) {
    accent-color: var(--sel-mark);
  }
</style>
