<script lang="ts">
  // Asks before the worktree of a conversation is removed: what goes, what
  // stays, and what keeps it from going. Not removing is the safe answer, so it
  // holds the focus.
  import { tick, untrack } from 'svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import type { WorktreeRemoval, RemovalAsk } from '../lib/worktreeRemoval.svelte'
  import Kite from './Kite.svelte'
  import Modal from './Modal.svelte'

  let { flow, ask, home }: { flow: WorktreeRemoval; ask: RemovalAsk; home: string } = $props()

  let cancel = $state<HTMLButtonElement>()
  const w = $derived(ask.state?.tree)
  const work = $derived(flow.work(ask))
  const blocked = $derived(flow.blocked(ask))
  const busy = $derived(ask.checking || ask.running)

  /** what keeps the worktree, each with what to do about it, and the paths it is about */
  const reasons = $derived.by(() => {
    const out: { text: string; paths?: string[]; count?: number }[] = []
    if (work.length) out.push({ text: t('removal.block.busy', { what: work.join(', ') }) })
    if (!w) return out
    if (w.changed.count) out.push({ text: tn('removal.block.changed', w.changed.count), paths: w.changed.first ?? [], count: w.changed.count })
    if (w.hidden.count) out.push({ text: tn('removal.block.hidden', w.hidden.count), paths: w.hidden.first ?? [], count: w.hidden.count })
    if (w.detached) out.push({ text: t('removal.block.detached') })
    if (w.locked) out.push({ text: w.lockReason ? t('removal.block.lockedFor', { reason: w.lockReason }) : t('removal.block.locked') })
    const tabs = flow.names(ask)
    if (tabs.length) out.push({ text: tn('removal.block.tabs', tabs.length, { names: tabs.join(', ') }) })
    if (w.inner?.length) out.push({ text: t('removal.block.inner'), paths: w.inner.map((p) => shortPath(p, home)) })
    if (w.submodules) out.push({ text: t('removal.block.submodules') })
    return out
  })

  // A reply that ran as the worktree was read ended: it is read again.
  const working = $derived(ask.tab.closeRisks.some((r) => r !== 'draft'))
  $effect(() => {
    if (!working) untrack(() => ask.state?.busy && void flow.check())
  })

  // A button that turns itself off takes the focus with it.
  async function then(action: Promise<void>) {
    cancel?.focus()
    await action
    await tick()
  }
</script>

{#snippet list(paths: string[], count = paths.length)}
  <ul class="mono selectable">
    {#each paths as p (p)}<li>{p}</li>{/each}
    {#if count > paths.length}<li class="faint more">{t('removal.more', { n: count - paths.length })}</li>{/if}
  </ul>
{/snippet}

<Modal onClose={() => flow.cancel()} place="top" role="alertdialog" labelledby="removal-title" describedby="removal-body">
  <div class="box">
    <div class="title" id="removal-title">{t('removal.title')}</div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="body" id="removal-body" tabindex="0">
      {#if w}
        {#if ask.changed}<p class="warn" role="alert">{t('removal.changed')}</p>{/if}
        {#if reasons.length}
          <div class="block" role="group" aria-label={t('removal.cannot')}>
            <p class="err">{t('removal.cannot')}</p>
            {#each reasons as r, i (i)}
              <p>{r.text}</p>
              {#if r.paths}{@render list(r.paths, r.count)}{/if}
            {/each}
          </div>
        {/if}
        <dl>
          <dt>{t('removal.folder')}</dt>
          <dd class="mono selectable">{shortPath(w.root, home)}</dd>
          <dt>{t('removal.branch')}</dt>
          <dd class="mono selectable">{w.branch || t('removal.noBranch', { head: w.head.slice(0, 7) })}</dd>
          <dt>{t('removal.main')}</dt>
          <dd class="mono selectable">{shortPath(w.main, home)}</dd>
        </dl>
        {#if w.branch}<p>{t('removal.stays')}</p>{/if}
        {#if w.ignored.count}
          <div>
            <p class="warn">{tn('removal.ignored', w.ignored.count)}</p>
            {@render list(w.ignored.first ?? [], w.ignored.count)}
          </div>
        {/if}
        {#if ask.state?.conversations}<p class="dim">{tn('removal.conversations', ask.state.conversations)}</p>{/if}
      {/if}
      {#if ask.error}<p class="err selectable said" role="alert">{ask.error}</p>{/if}
      {#if busy}
        <p class="working" role="status"><Kite size={10} flying /><span>{t(ask.running ? 'removal.running' : 'removal.checking')}</span></p>
      {/if}
    </div>
    <div class="actions">
      {#if (blocked || ask.error) && !busy}<button class="btn again" onclick={() => void then(flow.check())}>{t('removal.again')}</button>{/if}
      <button class="btn" data-autofocus bind:this={cancel} onclick={() => flow.cancel()}>{t(ask.running ? 'removal.close' : 'removal.cancel')}</button>
      <button class="btn danger" disabled={busy || blocked} onclick={() => void then(flow.confirm())}>{t('removal.go')}</button>
    </div>
  </div>
</Modal>

<style>
  .box {
    width: 520px;
    max-width: calc(100% - 40px);
    max-height: 74vh;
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
  .body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    overflow: auto;
    font-size: var(--fs-sm);
  }
  .body:focus-visible {
    outline: 1px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .body > :global(*) {
    flex: none;
  }
  p,
  dl,
  ul {
    margin: 0;
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 6px;
  }
  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 4px 12px;
  }
  dt {
    color: var(--text-dim);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  ul {
    padding: 0 0 0 12px;
    list-style: none;
    overflow-wrap: anywhere;
  }
  .more {
    font-family: var(--font);
  }
  .warn {
    color: var(--warn);
  }
  .err {
    color: var(--err);
  }
  .said {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .working {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--text-dim);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .again {
    margin-right: auto;
  }
</style>
