<script lang="ts">
  // The composer's "Mode" chip: plan mode and the objective in one menu. The
  // active mode names the chip; while one is on, the others wait, saying why.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { composerModes, type ModeAction } from '../lib/modes'
  import GoalSetter from './GoalSetter.svelte'

  let { tab }: { tab: TabState } = $props()

  let open = $state(false)
  let goalOpen = $state(false)
  /** the action that asks again before it runs, by mode and action */
  let confirming = $state<string | null>(null)

  const modes = $derived(composerModes(tab, () => (goalOpen = true)))
  const active = $derived(modes.find((m) => m.active))

  function close() {
    open = false
    confirming = null
  }

  function run(modeId: string, a: ModeAction) {
    const key = `${modeId}:${a.id}`
    if (a.confirm && confirming !== key) {
      confirming = key
      return
    }
    close()
    a.run()
  }

  function focusOnMount(el: HTMLElement) {
    el.focus()
  }
</script>

<div class="pop modepop">
  <button
    class="chip mode"
    class:on={!!active}
    onclick={() => (open ? close() : (open = true))}
    title={active ? active.description : t('modes.hint')}
    aria-haspopup="menu"
    aria-expanded={open}
  >
    {#if active}
      {#if active.icon}<span class="ico">{active.icon}</span>{/if}<span>{active.label}</span>
    {:else}
      <span>{t('modes.chip')}</span>
    {/if}<span class="faint">▾</span>
  </button>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="backdrop" onclick={close}></div>
    <div class="menu" role="menu" tabindex="-1" aria-label={t('modes.chip')} use:layer={{ close }} use:focusOnMount>
      {#each modes as m (m.id)}
        {@const blocked = !!m.block || (m.id === 'goal' && tab.goalBusy)}
        <div class="mode-row" class:cur={m.active} class:off={blocked && !m.active} data-mode={m.id} title={m.block ?? undefined}>
          <div class="head">
            <span class="name">{#if m.icon}<span class="ico">{m.icon}</span>{/if}{m.label}</span>
            {#if m.active}<span class="state">{t('modes.on')}</span>{/if}
          </div>
          <div class="desc faint">{m.block && !m.active ? m.block : m.description}</div>
          <div class="actions">
            {#each m.actions as a (a.id)}
              {@const asking = confirming === `${m.id}:${a.id}`}
              <button class="btn small" class:danger={asking} role="menuitem" disabled={blocked} title={a.hint} onclick={() => run(m.id, a)}>{asking ? a.confirm : a.label}</button>
            {/each}
          </div>
        </div>
      {/each}
    </div>
  {/if}
  <GoalSetter {tab} bind:open={goalOpen} />
</div>

<style>
  .modepop {
    position: relative;
  }
  .chip.mode.on {
    color: var(--sel-fg);
    background: var(--sel-bg);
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
