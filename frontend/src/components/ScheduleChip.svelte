<script lang="ts">
  // What is scheduled in the conversation, beside the modes: a clock and when it
  // runs next. The menu has the message, and runs, pauses or cancels it.
  import { errorText, svc } from '../lib/bridge'
  import { focusComposer } from '../lib/focus'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { menuKeys } from '../lib/menuKeys'
  import { ruleText } from '../lib/schedule'
  import { nextRun, scheduleOf, scheduleState } from '../lib/schedules.svelte'
  import type { TabState } from '../lib/tab.svelte'
  import Icon from './Icon.svelte'

  let { tab }: { tab: TabState } = $props()
  const s = $derived(scheduleOf(tab))
  const rule = $derived(s ? ruleText(s.every, s.daily) : '')
  const why = $derived(s?.paused === 'held' || s?.paused === 'failures' || s?.paused === 'unsent' ? t(`schedule.why.${s.paused}`) : '')

  let open = $state(false)
  // Gone while its menu shows, the next one does not come with it.
  $effect(() => {
    if (!s) open = false
  })
  function run(what: (id: string) => Promise<unknown>) {
    open = false
    focusComposer()
    if (s) what(s.id).catch((e) => tab.toast('error', errorText(e)))
  }
</script>

{#if s}
  <div class="pop sched">
    <button class={['chip', { on: open }]} onclick={() => (open = !open)} title={t('schedule.hint')} aria-haspopup="menu" aria-expanded={open}>
      <span class={['ico', { held: s.paused }]}><Icon name="clock" size={12} /></span><span>{scheduleState(s)}</span>
    </button>
    {#if open}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="backdrop" onclick={() => (open = false)}></div>
      <div class="menu" role="menu" tabindex="-1" aria-label={t('schedule.hint')} {@attach layer(() => (open = false))} {@attach menuKeys}>
        <div class="when">
          {[rule || t('schedule.once'), s.due ? t('schedule.waitingFree') : s.paused ? t('schedule.paused') : t('schedule.next', { when: nextRun(s) })].join(' · ')}
        </div>
        {#if why}<div class="why">{why}</div>{/if}
        <div class="prompt selectable">{s.prompt}</div>
        <div class="actions">
          <button class="btn small" role="menuitem" disabled={s.due} onclick={() => run((id) => svc.RunScheduleNow(id))}>{t('schedule.runNow')}</button>
          {#if s.paused}
            <button class="btn small" role="menuitem" onclick={() => run((id) => svc.ResumeSchedule(id))}>{t('schedule.resume')}</button>
          {:else}
            <button class="btn small" role="menuitem" onclick={() => run((id) => svc.PauseSchedule(id))}>{t('schedule.pause')}</button>
          {/if}
          <button class="btn small" role="menuitem" onclick={() => run((id) => svc.CancelSchedule(id))}>{t('schedule.cancel')}</button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .sched {
    position: relative;
  }
  .chip {
    white-space: nowrap;
  }
  .ico {
    display: inline-flex;
    margin-right: 4px;
  }
  .ico.held {
    color: var(--needs-you);
  }
  /* The menu of the modes (ModeChip). */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .menu {
    position: absolute;
    bottom: calc(100% + 8px);
    right: 0;
    width: 420px;
    max-width: calc(100vw - 40px);
    padding: 10px 12px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
    outline: none;
  }
  .when {
    font-weight: 600;
  }
  .why {
    margin-top: 2px;
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .prompt {
    margin: 6px 0 10px;
    max-height: 200px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: var(--fs-sm);
    line-height: 1.5;
    color: var(--text-dim);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
</style>
