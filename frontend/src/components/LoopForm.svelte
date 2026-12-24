<script lang="ts">
  // Turns omp's loop mode on, from its line in the composer's Mode menu: an
  // optional limit and an optional condition. The message to repeat is the next
  // one sent, not asked for here.
  import type { TabState } from '../lib/tab.svelte'
  import { limitLike } from '../lib/loop'
  import { t } from '../lib/i18n.svelte'
  import { focusOnMount } from '../lib/focus'

  let { tab, onDone }: { tab: TabState; onDone: (started: boolean) => void } = $props()

  let limit = $state('')
  let command = $state('')
  let until = $state(true)
  let sending = $state(false)

  const limitOk = $derived(limitLike(limit))
  const ready = $derived(limitOk && !sending && !tab.blocked)

  // What omp refuses shows in a toast, and the form stays for another try.
  async function start() {
    if (!ready) return
    sending = true
    const started = await tab.startLoop({ limit, command, until })
    sending = false
    if (started) onDone(true)
  }

  // The menu's keys (the arrows, Home, End) are the fields' own here.
  function keys(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.isComposing) {
      e.preventDefault()
      void start()
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="loop-form" onkeydown={keys}>
  <label class="field">
    <span class="faint">{t('loop.limit')}</span>
    <input class={['limit', { bad: !limitOk }]} placeholder={t('loop.limitPlaceholder')} bind:value={limit} autocomplete="off" spellcheck="false" {@attach focusOnMount} />
  </label>
  {#if !limitOk}<div class="hint bad">{t('loop.limitBad')}</div>{/if}
  <div class="field">
    <span class="faint" id="loop-condition">{t('loop.condition')}</span>
    <div class="when" role="group" aria-labelledby="loop-condition">
      <button class={{ on: until }} aria-pressed={until} onclick={() => (until = true)}>{t('loop.untilPasses')}</button>
      <button class={{ on: !until }} aria-pressed={!until} onclick={() => (until = false)}>{t('loop.whilePasses')}</button>
    </div>
    <input class="command mono" placeholder={t('loop.commandPlaceholder')} aria-labelledby="loop-condition" bind:value={command} autocomplete="off" spellcheck="false" />
  </div>
  <div class="hint faint">{t('loop.explain')}</div>
  <div class="actions">
    <button class="btn small" onclick={() => onDone(false)}>{t('goal.cancel')}</button>
    <button class="btn small primary" disabled={!ready} onclick={() => void start()}>{t('modes.turnOn')}</button>
  </div>
</div>

<style>
  .loop-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: var(--fs-xs);
  }
  input {
    width: 100%;
    padding: 5px 8px;
    font-size: var(--fs-sm);
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
  }
  /* A field marked wrong keeps its red edge: it has the usual ring around it instead. */
  input:not(.bad):focus {
    outline: none;
    border-color: var(--focus-ring);
  }
  input.bad {
    border-color: var(--err);
  }
  .when {
    display: flex;
    align-self: flex-start;
    margin-bottom: 2px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .when button {
    padding: 2px 9px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .when button:hover {
    color: var(--text);
  }
  .when button.on {
    background: var(--sel-bg);
    color: var(--text);
  }
  .hint {
    font-size: var(--fs-xs);
    line-height: 1.45;
  }
  .hint.bad {
    color: var(--err);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
</style>
