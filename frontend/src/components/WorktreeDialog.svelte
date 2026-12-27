<script lang="ts">
  // Asks for the branch of a worktree, for a new conversation or for the one on
  // show. omp names, creates and refuses: its words show here when it fails.
  import { t } from '../lib/i18n.svelte'
  import type { WorktreeFlow, WorktreeAsk } from '../lib/worktreeFlow.svelte'
  import Kite from './Kite.svelte'
  import Modal from './Modal.svelte'

  let { flow, ask }: { flow: WorktreeFlow; ask: WorktreeAsk } = $props()

  let branch = $state('')
  let field = $state<HTMLInputElement>()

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
    <div class="title" id="worktree-title">{t(ask.kind === 'new' ? 'worktree.newTitle' : 'worktree.moveTitle')}</div>
    <p class="dim" id="worktree-lead">{t('worktree.carries')}</p>
    {#if ask.kind === 'move' && !ask.running && ask.from.busy}<p class="warn">{t('worktree.interrupts')}</p>{/if}
    <label>
      <span>{t('worktree.branch')}</span>
      <input class="field mono" bind:value={branch} bind:this={field} readonly={ask.running} placeholder={t('worktree.branchEmpty')} autocomplete="off" autocapitalize="off" spellcheck="false" data-autofocus />
    </label>
    <div class="said" aria-live="polite">
      {#if ask.running}
        <p class="working"><Kite size={10} flying /><span>{t('worktree.creating')}{#if ask.sent}{' '}{t('worktree.goesOn')}{/if}</span></p>
      {:else if ask.error}
        <p class="err selectable">{ask.error}</p>
      {/if}
    </div>
    <div class="actions">
      <button class="btn" type="button" onclick={() => flow.cancel()}>{t(ask.sent ? 'worktree.close' : 'worktree.cancel')}</button>
      <button class="btn primary" type="submit" disabled={ask.running}>{t(ask.kind === 'new' ? 'worktree.create' : 'worktree.moveNow')}</button>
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
