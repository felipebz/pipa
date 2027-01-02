<script lang="ts">
  // The composer's bottom bar: attach, the model, reasoning, the objective, the context meter, the cost, and Send or Stop.
  import { tick, untrack } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { call } from '../lib/bridge'
  import { money, tokens } from '../lib/format'
  import { layer } from '../lib/layers'
  import { focusComposer, focusOnMount } from '../lib/focus'
  import { menuKeys } from '../lib/menuKeys'
  import { advisorProblem, advisorTrouble } from '../lib/advisor'
  import { statusLabel } from '../lib/advisor.svelte'
  import { motion } from '../lib/motion.svelte'
  import Icon from './Icon.svelte'
  import PauseButton from './PauseButton.svelte'
  import ModeChip from './ModeChip.svelte'
  import ScheduleChip from './ScheduleChip.svelte'
  import { scheduleOf, scheduleState } from '../lib/schedules.svelte'
  import ModelPicker from './ModelPicker.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import Caret from './Caret.svelte'

  let {
    tab,
    onPick,
    onSubmit,
    canSend,
  }: {
    tab: TabState
    /** attach files: the composer reads them, as it does pasted ones */
    onPick: () => void
    /** send what the composer holds */
    onSubmit: () => void
    /** the composer holds something to send: text or attachments */
    canSend: boolean
  } = $props()

  let showThinking = $state(false)
  let thinkSel = $state(0)
  let showContext = $state(false)
  let levels = $state<string[]>([])
  // The advisor, when on: a mark by the model's name, in the warning colour while it cannot
  // review, and pulsing while it does.
  const advisor = $derived(tab.advisor.overview)
  const advisorWhy = $derived.by(() => {
    const bad = advisorProblem(advisor)
    return bad ? `${bad.name}: ${statusLabel(bad.status)}` : statusLabel('no_model')
  })
  const trouble = $derived(advisorTrouble(advisor))
  const reviewing = $derived(trouble ? [] : tab.advisor.reviewing)
  const advisorHint = $derived.by(() => {
    if (trouble) return t('advisor.trouble', { why: advisorWhy })
    if (!reviewing.length) return t('advisor.active')
    return Math.max(advisor.advisors.length, reviewing.length) > 1 ? t('advisor.reviewingNamed', { names: reviewing.join(', ') }) : t('advisor.reviewing')
  })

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
    focusComposer()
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

  const ctx = $derived(tab.state?.contextUsage)
  const ctxPct = $derived(ctx?.percent ?? 0)
  // Where omp compacts on its own, in percent of the context: null when it will not, absent before omp 19.9.0.
  const auto = $derived(tab.state?.compactionBoundaries)
  // The warning colour comes as omp starts preparing the summary, or before it compacts.
  const warnAt = $derived(auto ? (auto.speculationPercent ?? Math.min(75, auto.thresholdPercent)) : 75)
  const contextHint = $derived.by(() => {
    const used = t('composer.context', { used: tokens(ctx?.tokens), total: tokens(ctx?.contextWindow) })
    if (auto === undefined) return used
    return `${used}\n${auto ? t('composer.autoCompact', { pct: Math.round(auto.thresholdPercent) }) : t('composer.noAutoCompact')}`
  })
  const model = $derived(tab.state?.model)
  const cost = $derived(tab.stats?.cost)
  const thinking = $derived(tab.state?.configuredThinkingLevel ?? tab.state?.thinkingLevel)
  // In auto mode the level omp chose for the turn follows, as the state has it.
  const chosen = $derived(thinking === 'auto' ? tab.state?.thinkingLevel : undefined)
  const thinkingLabel = $derived(t('composer.thinking', { level: chosen && chosen !== 'auto' ? t('composer.thinkingAuto', { level: chosen }) : (thinking ?? t('composer.thinkingDefault')) }))

  // The bar's chips keep their whole labels: measured with every chip, the bar goes
  // compact when they do not fit, then tight when that is not enough (two modes on in
  // the narrowest window), and again at each change of its width or labels.
  const scheduled = $derived.by(() => {
    const s = scheduleOf(tab)
    return s && scheduleState(s)
  })
  let bar = $state<HTMLDivElement>()
  let barW = $state(0)
  let compact = $state(false)
  let tight = $state(false)
  let showMore = $state(false)
  const over = () => !!bar && bar.scrollWidth > bar.clientWidth
  /** the last measuring: one that a new change overtook would read the bar halfway */
  let measuring = 0
  $effect(() => {
    void [barW, model?.name, model?.id, thinkingLabel, tab.busy, tab.pause.on, tab.pause.offered, ctx, cost, tab.planMode, tab.goal, tab.loop, scheduled]
    untrack(async () => {
      const run = ++measuring
      compact = tight = false
      await tick()
      if (run !== measuring || !over()) return
      compact = true
      await tick()
      if (run === measuring) tight = over()
    })
  })
</script>

<div class={['bar', { compact, tight }]} bind:this={bar} bind:clientWidth={barW}>
  <button
    class="chip attach"
    onclick={onPick}
    disabled={tab.blocked}
    title={t('composer.attachHint')}
    aria-label={t('composer.attachHint')}><Icon name="paperclip" size={14} /></button>
  <div class="pop model">
    <button class="chip" onclick={() => (tab.modelPickerOpen = !tab.modelPickerOpen)} title={t('composer.modelHint')}>
      <span class="mono">{model?.name ?? model?.id ?? t('composer.model')}</span>{#if tab.fast.active}<span class="fast" title={t('composer.fastActive')} aria-label={t('composer.fastActive')}>⚡</span>{/if}{#if tab.slow.enabled}<span class="slow" title={t('composer.slowActive')} aria-label={t('composer.slowActive')}><Icon name="hourglass" size={12} /></span>{/if}{#if advisor.enabled}<span class={['advisor', { trouble, reviewing: reviewing.length, loop: reviewing.length && !motion.reduced }]} title={advisorHint} aria-label={advisorHint}><Icon name="eye" size={12} /></span>{/if}<span class="faint"><Caret /></span>
    </button>
    {#if tab.modelPickerOpen}<ModelPicker {tab} onClose={() => (tab.modelPickerOpen = false)} />{/if}
  </div>
  <!-- Whole chips or none: short of room, reasoning goes to "⋯"; its menu still opens here. The modes keep their chip. -->
  {#if compact}
    <div class="pop">
      <button class={['chip', { on: showMore }]} onclick={() => (showMore = !showMore)} title={t('app.more')} aria-label={t('app.more')} aria-haspopup="menu" aria-expanded={showMore}>⋯</button>
      {#if showMore}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="backdrop" onclick={() => (showMore = false)}></div>
        <div class="menu" role="menu" tabindex="-1" {@attach layer(() => (showMore = false))} {@attach menuKeys}>
          <button class="item" role="menuitem" onclick={() => ((showMore = false), void openThinking())}>{thinkingLabel}</button>
        </div>
      {/if}
    </div>
  {/if}
  <div class="pop">
    {#if !compact}
      <button class="chip" onclick={openThinking} title={t('composer.thinkingHint')}>
        <span>{thinkingLabel}</span><span class="faint"><Caret /></span>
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
        {@attach layer(() => (showThinking = false))}
        {@attach focusOnMount}
        onkeydown={thinkingKey}
      >
        {#if levels.length === 0}<div class="faint item">{t('composer.noLevels')}</div>{/if}
        {#each ['auto', ...levels] as l, i (l)}
          <button
            class={['item', { cur: l === thinking, sel: i === thinkSel }]}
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
  <ModeChip {tab} />
  <ScheduleChip {tab} />
  <span class="spacer"></span>
  {#if ctx}
    <div class="pop ctxpop">
      <button
        class={['meter', { on: showContext }]}
        onclick={() => (showContext = !showContext)}
        title={contextHint}
        aria-haspopup="dialog"
        aria-expanded={showContext}
      >
        <span class="gauge">
          <span class="track"><span class={['fill', { hi: ctxPct >= warnAt }]} style={`width:${Math.min(100, ctxPct)}%`}></span></span>
          {#if auto}<span class="mark" style={`left:${auto.thresholdPercent}%`}></span>{/if}
        </span>
        <span class="faint ctxlabel">{tab.context.running ? `${t('context.title')} …` : tight ? `${Math.round(ctxPct)}%` : t('composer.contextLabel', { pct: Math.round(ctxPct) })} <Caret to={showContext ? 'up' : 'down'} /></span>
      </button>
      {#if showContext}<ContextMenu {tab} onClose={() => (showContext = false)} />{/if}
    </div>
  {/if}
  {#if cost}<span class="faint cost">{money(cost)}</span>{/if}
  <PauseButton {tab} {tight} onPress={focusComposer} />
  {#if tab.busy}
    <!-- With the least room, beside the pause, its sign alone. -->
    <button class={['btn stop', { sign: tight && tab.pause.offered }]} onclick={() => (focusComposer(), tab.abort())} title={t('composer.stopHint')} aria-label={t('composer.stopHint')}>{tight && tab.pause.offered ? '■' : t('composer.stop')}</button>
  {:else}
    <button class="btn primary send" onclick={() => onSubmit()} disabled={tab.blocked || !canSend} title={t('composer.sendHint')} aria-label={t('composer.sendHint')}>↑</button>
  {/if}
</div>

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px 6px 8px;
    container-type: inline-size;
  }
  /* Every chip keeps its whole label. Compact (measured, see the script),
     only the model's chip gives up width, down to a few letters, so Stop and
     Send stay inside the box. Tight, the meter is its number alone, and the
     mode's chip gives up width too, once the model's has given all of its. */
  .bar > * {
    flex-shrink: 0;
  }
  .bar.compact > .model {
    flex-shrink: 1000;
    min-width: 6em;
  }
  .bar.tight > .model {
    min-width: 4.3em;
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
    .gauge,
    .cost {
      display: none;
    }
  }
  .tight .gauge,
  .tight .cost {
    display: none;
  }
  .attach {
    padding: 0 7px;
  }
  .attach:disabled {
    color: var(--disabled-fg);
    cursor: default;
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
  .stop.sign {
    width: 30px;
    padding: 0;
    justify-content: center;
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
    color: var(--text);
  }
  .gauge {
    position: relative;
    width: 54px;
  }
  /* Taller than the track and set apart from it, to show over it empty or full. */
  .mark {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    margin-left: -1px;
    background: var(--text);
    box-shadow: 0 0 0 1px var(--bg-elev2);
  }
  .track {
    display: block;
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
  /* Fast in effect: a mark by the model's name, nothing while off. */
  .fast {
    font-size: var(--fs-xs);
    color: var(--warn);
  }
  /* Slow in effect: an hourglass by the model's name (the reasoning effort has its own glyph in omp's terminal), nothing while off. */
  .slow {
    display: inline-flex;
    margin-left: 6px;
    vertical-align: -1px;
    color: var(--text-dim);
  }
  /* The advisor on: a mark by the model's name, nothing while off. */
  .advisor {
    display: inline-flex;
    margin-left: 6px;
    vertical-align: -1px;
    color: var(--text-dim);
  }
  .advisor.trouble {
    color: var(--warn);
  }
  /* Reviewing: its colour, or a pulse of its own where things may move; in steps, as all that loops (see pulse in style.css). */
  .advisor.reviewing {
    color: var(--running);
  }
  .advisor.loop {
    color: var(--text-dim);
    animation: reviewing 1.2s steps(6) infinite;
  }
  @keyframes reviewing {
    50% {
      color: color-mix(in srgb, var(--text-dim) 30%, transparent);
    }
  }
</style>
