<script lang="ts">
  // Asks for the branch of a worktree, for a new conversation or for the one on
  // show. omp names, creates and refuses: its words show here when it fails.
  import { t } from '../lib/i18n.svelte'
  import { copyBlock, type WorktreeFlow, type WorktreeAsk } from '../lib/worktreeFlow.svelte'
  import Kite from './Kite.svelte'
  import Modal from './Modal.svelte'

  let { flow, ask = $bindable() }: { flow: WorktreeFlow; ask: WorktreeAsk } = $props()

  let branch = $state('')
  let field = $state<HTMLInputElement>()
  /** there is something to copy */
  const copyable = $derived(ask.kind === 'move' && (!!ask.tab || !!ask.from.tree.tip))
  /** why it cannot be copied now */
  const block = $derived(copyable && !ask.running ? copyBlock(ask) : null)

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    await flow.confirm(branch)
    // Still here: it failed, and the name is what to change.
    field?.focus()
    field?.select()
  }
</script>

<Modal onClose={() => flow.cancel()} place="top" labelledby="worktree-title" describedby="worktree-lead">
  <form class="box" onsubmit={submit} novalidate>
    <div class="title" id="worktree-title">{t(ask.kind === 'new' ? 'worktree.newTitle' : ask.copy ? 'worktree.copyTitle' : 'worktree.moveTitle')}</div>
    <p class="dim" id="worktree-lead">{t('worktree.carries')}</p>
    {#if ask.kind === 'move' && !ask.copy && !ask.running && ask.from.busy}<p class="warn">{t('worktree.interrupts')}</p>{/if}
    <label>
      <span>{t('worktree.branch')}</span>
      <input class="field mono" bind:value={branch} bind:this={field} readonly={ask.running} placeholder={t('worktree.branchEmpty')} autocomplete="off" autocapitalize="off" spellcheck="false" data-autofocus />
    </label>
    {#if copyable}
      <div>
        <!-- One that is on can always be turned off: the conversation itself then moves. -->
        <label class="choice"><input type="checkbox" bind:checked={ask.copy} disabled={ask.running || !!ask.tab || (!!block && !ask.copy)} aria-describedby={block ? 'worktree-block' : undefined} />{t('worktree.copy')}</label>
        {#if block}<p class={['block', ask.copy ? 'warn' : 'faint']} id="worktree-block">{block}</p>{/if}
      </div>
    {/if}
    <div class="said" aria-live="polite">
      {#if ask.running}
        <p class="working"><Kite size={10} flying /><span>{t('worktree.creating')}{#if ask.sent}{' '}{t('worktree.goesOn')}{/if}</span></p>
      {:else if ask.error}
        <p class="err selectable">{ask.error}</p>
      {/if}
    </div>
    <div class="actions">
      <button class="btn" type="button" onclick={() => flow.cancel()}>{t(ask.sent ? 'worktree.close' : 'worktree.cancel')}</button>
      <button class="btn primary" type="submit" disabled={ask.running || (ask.copy && !!block)}>{t(ask.kind === 'new' ? 'worktree.create' : ask.copy ? 'worktree.copyNow' : 'worktree.moveNow')}</button>
    </div>
  </form>
</Modal>

<style>
  .box {
    width: 440px;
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
  p {
    margin: 0;
    font-size: var(--fs-sm);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--fs-sm);
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 8px;
  }
  .choice input {
    margin: 0;
    accent-color: var(--accent);
  }
  .choice:has(:disabled) {
    color: var(--disabled-fg);
  }
  .block {
    margin: 4px 0 0 21px;
  }
  .field {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font-size: var(--fs-sm);
    padding: 6px 8px;
  }
  .field:read-only {
    color: var(--text-dim);
  }
  .warn {
    color: var(--warn);
  }
  .said:empty {
    display: none;
  }
  .working {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--text-dim);
  }
  .err {
    max-height: 25vh;
    overflow: auto;
    color: var(--err);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
</style>
