<script lang="ts">
  // A conversation whose folder is gone: which folder it goes on in. Nothing is looked for nor made again.
  import { tick } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import type { Elsewhere, ElsewhereAsk } from '../lib/elsewhere.svelte'
  import { shortPath } from '../lib/paths'
  import Modal from './Modal.svelte'

  let { flow, ask, home }: { flow: Elsewhere; ask: ElsewhereAsk; home: string } = $props()

  let choose = $state<HTMLButtonElement>()
  let go = $state<HTMLButtonElement>()

  // With a folder to go on in, Enter goes on; a suggestion may come after the dialog opened.
  $effect(() => {
    if (ask.to && document.activeElement === choose) void tick().then(() => go?.focus())
  })

  async function pick() {
    await flow.pick()
    await tick()
    ;(ask.to ? go : choose)?.focus()
  }
</script>

<Modal onClose={() => flow.cancel()} place="top" labelledby="elsewhere-title" describedby="elsewhere-lead">
  <form
    class="box"
    onsubmit={(e) => {
      e.preventDefault()
      flow.confirm()
    }}
  >
    <div class="title" id="elsewhere-title">{t('gone.title')}</div>
    <p class="dim" id="elsewhere-lead">{t('gone.lead')}</p>
    <dl>
      <dt>{t('gone.missing')}</dt>
      <dd class="mono selectable">{shortPath(ask.dir, home)}</dd>
      <dt>{t('gone.to')}</dt>
      <dd class={['selectable', ask.to ? 'mono' : 'faint']} aria-live="polite">{ask.to ? shortPath(ask.to, home) : t('gone.none')}</dd>
    </dl>
    {#if ask.error}<p class="err selectable" role="alert">{ask.error}</p>{/if}
    <div class="actions">
      <button class="btn choose" type="button" bind:this={choose} onclick={pick} data-autofocus>{t(ask.to ? 'gone.other' : 'gone.choose')}</button>
      <button class="btn" type="button" onclick={() => flow.cancel()}>{t('gone.cancel')}</button>
      <button class="btn primary" type="submit" bind:this={go} disabled={!ask.to}>{t('gone.go')}</button>
    </div>
  </form>
</Modal>

<style>
  .box {
    width: 480px;
    max-width: calc(100% - 40px);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .title {
    font-weight: 600;
  }
  p,
  dl {
    margin: 0;
    font-size: var(--fs-sm);
  }
  dt {
    color: var(--text-dim);
  }
  dd {
    margin: 0 0 8px;
    max-height: 5em;
    overflow: auto;
    overflow-wrap: anywhere;
  }
  dd:last-child {
    margin-bottom: 0;
  }
  .err {
    color: var(--err);
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
  .choose {
    margin-right: auto;
  }
</style>
