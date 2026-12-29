<script lang="ts">
  // The composer's "Mode" chip: plan mode, the objective and the loop in one
  // menu. The active modes name the chip; one that cannot be turned on beside
  // another waits, saying why.
  import { tick } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { focusComposer } from '../lib/focus'
  import { menuKeys } from '../lib/menuKeys'
  import { composerModes, type ModeAction } from '../lib/modes'
  import GoalSetter from './GoalSetter.svelte'
  import LoopForm from './LoopForm.svelte'
  import Icon from './Icon.svelte'
  import Caret from './Caret.svelte'

  let { tab }: { tab: TabState } = $props()

  let open = $state(false)
  let goalOpen = $state(false)
  /** the objective's form is for the agent to ask about it, not to set it */
  let guided = $state(false)
  /** the loop's line shows its form */
  let loopForm = $state(false)
  /** the action that asks again before it runs, by mode and action */
  let confirming = $state<string | null>(null)

  // A loop with a time limit counts down.
  let now = $state(Date.now())
  const timed = $derived(tab.loop?.limit?.kind === 'duration')
  $effect(() => {
    if (!timed) return
    now = Date.now()
    const timer = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(timer)
  })

  function openLoop() {
    open = true
    loopForm = true
  }

  function openGoal(asks: boolean) {
    guided = asks
    goalOpen = true
  }

  const modes = $derived(composerModes(tab, { openGoal: () => openGoal(false), openGuidedGoal: () => openGoal(true), openLoop, now }))
  const active = $derived(modes.filter((m) => m.active))

  function close() {
    open = false
    loopForm = false
    confirming = null
  }

  /** The loop's form is done: started, the message to repeat is the next thing to type. */
  function loopDone(started: boolean) {
    loopForm = false
    if (!started) return
    close()
    void tick().then(focusComposer)
  }

  function run(modeId: string, a: ModeAction) {
    const key = `${modeId}:${a.id}`
    if (a.confirm && confirming !== key) {
      confirming = key
      return
    }
    close()
    a.run()
    // A form that opens (the objective's, the loop's) takes the focus itself.
    if (!open && !goalOpen) focusComposer()
  }
</script>

<div class="pop modepop">
  <button
    class={['chip mode', { on: active.length > 0 }]}
    onclick={() => (open ? close() : (open = true))}
    title={active.length ? active.map((m) => m.description).join('\n') : t('modes.hint')}
    aria-haspopup="menu"
    aria-expanded={open}
  >
    {#each active as m, i (m.id)}
      {#if i}<span class="faint">+</span>{/if}{#if m.icon}<span class="ico">{m.icon}</span>{/if}<span class={['part', { left: !!m.chip }]}>{m.chip || m.label}</span>{#if m.held}<span class="held" title={m.held} aria-label={m.held}><Icon name="pause" size={12} /></span>{/if}
    {:else}
      <span>{t('modes.chip')}</span>
    {/each}<span class="faint"><Caret /></span>
  </button>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="backdrop" onclick={close}></div>
    <div class="menu" role="menu" tabindex="-1" aria-label={t('modes.chip')} {@attach layer(close)} {@attach menuKeys}>
      {#each modes as m (m.id)}
        {const blocked = $derived(!!m.block || (m.id === 'goal' && tab.goalBusy))}
        <div class={['mode-row', { cur: m.active, off: blocked && !m.active }]} data-mode={m.id} title={m.block ?? undefined}>
          <div class="head">
            <span class="name">{#if m.icon}<span class="ico">{m.icon}</span>{/if}{m.label}</span>
            {#if m.active}<span class="state">{m.held ?? t('modes.on')}</span>{/if}
          </div>
          <div class="desc faint">{m.block && !m.active ? m.block : m.description}</div>
          {#if m.id === 'loop' && loopForm && !m.active}
            <LoopForm {tab} onDone={loopDone} />
          {:else}
            <div class="actions">
              {#each m.actions as a (a.id)}
                {const asking = $derived(confirming === `${m.id}:${a.id}`)}
                <button class={['btn small', { danger: asking }]} role="menuitem" disabled={blocked} title={a.hint} onclick={() => run(m.id, a)}>{asking ? a.confirm : a.label}</button>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
  <GoalSetter {tab} {guided} bind:open={goalOpen} />
</div>

<style>
  .modepop {
    position: relative;
    flex-shrink: 0;
  }
  /* The bar out of room (ComposerBar): the names are cut, what is left of a loop the last. */
  :global(.bar.tight) > .modepop {
    flex-shrink: 1;
    min-width: 0;
  }
  .chip.mode {
    max-width: 100%;
  }
  :global(.bar.tight) .chip.mode {
    gap: 3px;
  }
  .part {
    flex-shrink: 1000;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .part.left {
    flex-shrink: 1;
  }
  .chip.mode.on {
    color: var(--sel-fg);
    background: var(--sel-bg);
  }
  /* On but standing still: a paused loop waits on you. */
  .held {
    display: inline-flex;
    color: var(--needs-you);
  }
  .ico {
    margin-right: 4px;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .menu {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    width: 300px;
    max-width: calc(100vw - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
    padding: 4px;
    outline: none;
  }
  .mode-row {
    padding: 8px 10px;
    border-radius: var(--radius);
  }
  .mode-row + .mode-row {
    border-top: 1px solid var(--border-soft);
  }
  .mode-row.cur {
    background: var(--hover-bg);
  }
  .mode-row.off .name {
    color: var(--disabled-fg);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name {
    font-weight: 600;
  }
  .state {
    font-size: var(--fs-xs);
    color: var(--sel-fg);
    background: var(--sel-bg);
    padding: 0 6px;
    border-radius: 999px;
  }
  .desc {
    font-size: var(--fs-xs);
    margin: 2px 0 6px;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
</style>
