<script lang="ts">
  // The whole session tree, as omp's /tree shows it: every branch, the active path
  // marked. Clicking a point moves there; a prompt comes back to the composer.
  // To the keyboard the rows are one stop of Tab: the arrows go between them.
  import { tick } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { arrowTarget } from '../lib/menuKeys'
  import Kite from './Kite.svelte'
  import Modal from './Modal.svelte'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  let summarize = $state(false)
  const rows = $derived(tab.tree.rows())
  const block = $derived(tab.branchBlock)
  let panel = $state<HTMLElement | null>(null)
  let list = $state<HTMLElement | null>(null)
  /** the row that last had the focus */
  let focused = $state('')
  /** the row Tab stops at; as the tree opens, the current point */
  const stop = $derived((rows.find((r) => r.id === focused) ?? rows.find((r) => r.leaf) ?? rows.at(-1))?.id)
  const stopRow = () => list?.querySelector<HTMLButtonElement>('.row[tabindex="0"]')
  const kinds = { user: 'tree.user', assistant: 'tree.assistant', summary: 'tree.summary', compaction: 'tree.compaction' } as const

  async function jump(id: string) {
    if (await tab.moveTo(id, summarize)) onClose()
  }

  // While it moves, the tree stays: Esc and a click outside wait for it.
  function close() {
    if (!tab.moving) onClose()
  }

  /** Once the dialog is open: until then its rows have no place to scroll to, and it takes the focus itself. */
  function start() {
    void tick().then(() => {
      const row = stopRow()
      row?.scrollIntoView({ block: 'center' })
      row?.focus({ preventScroll: true })
    })
  }

  function keydown(e: KeyboardEvent) {
    // The Enter that opened the tree, still held, is no choice of a row.
    if (e.key === 'Enter' && e.repeat) return e.preventDefault()
    const to = arrowTarget(e, [...list!.querySelectorAll<HTMLElement>('.row')], false)
    if (!to) return
    e.preventDefault()
    to.focus({ preventScroll: true })
    to.scrollIntoView({ block: 'nearest' })
  }

  // A control that is disabled or goes away drops the focus out of the dialog, and the keys
  // with it: the panel holds it, and a row that had it has it back once it can.
  let fromRow = false
  $effect.pre(() => {
    void [rows, block]
    const at = document.activeElement
    if (!panel?.contains(at)) return
    if (at !== panel) fromRow = !!list?.contains(at)
    void tick().then(() => {
      if (!panel) return
      const now = document.activeElement
      const lost = !panel.contains(now) || now!.matches(':disabled')
      if (!lost && !(now === panel && fromRow)) return
      const row = stopRow()
      ;(row && !row.disabled ? row : panel).focus({ preventScroll: true })
    })
  })
</script>

<Modal onClose={close} place="tall" labelledby="tree-title">
  <div class="panel" tabindex="-1" data-autofocus bind:this={panel}>
    <div class="head">
      <h2 id="tree-title">{t('tree.title')}</h2>
      <button class="x" onclick={onClose} disabled={!!tab.moving} title={t('tree.cancel')} aria-label={t('tree.cancel')}>✕</button>
    </div>
    <p class="faint hint">{t('tree.hint')}</p>
    <div class="rows" bind:this={list} {@attach start}>
      {#each rows as r (r.id)}
        <button
          class={['row', { active: r.active, user: r.kind === 'user', leaf: r.leaf, start: r.start }]}
          style:padding-left="{10 + r.depth * 18}px"
          disabled={!!block}
          tabindex={r.id === stop ? 0 : -1}
          title={block ?? r.text}
          onfocus={() => (focused = r.id)}
          onkeydown={keydown}
          onclick={() => jump(r.id)}
        >
          <span class="mark">{r.start ? '↳' : ''}</span>
          {#if r.label}<span class="label">[{r.label}]</span>{/if}
          <span class="kind {r.kind}">{t(kinds[r.kind])}</span>
          <span class="text ellipsis">{r.text}</span>
          {#if r.leaf}<span class="cur">{t('tree.current')}</span>{/if}
        </button>
      {/each}
      {#if rows.length === 0}<div class="faint none">{tab.entriesError ? t('tree.failed', { error: tab.entriesError }) : t('tree.empty')}</div>{/if}
    </div>
    <div class="foot">
      {#if tab.moving === 'summarizing'}
        <span class="busy"><Kite size={10} flying /> {t('tree.summarizing')}</span>
        <button class="btn" onclick={() => tab.abortSummary()}>{t('tree.cancel')}</button>
      {:else}
        <label class="sum"><input type="checkbox" bind:checked={summarize} disabled={!!tab.moving} /> {t('tree.summarize')}</label>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .panel {
    width: 720px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
  }
  .head {
    display: flex;
    align-items: center;
    padding: 12px 16px 0;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .x {
    color: var(--text-dim);
    padding: 2px 6px;
  }
  .hint {
    margin: 4px 16px 10px;
    font-size: var(--fs-xs);
  }
  .rows {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border-top: 1px solid var(--border-soft);
    border-bottom: 1px solid var(--border-soft);
    padding: 6px 0;
  }
  .row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding-top: 4px;
    padding-bottom: 4px;
    padding-right: 12px;
    color: var(--text-dim);
  }
  .row:hover:not(:disabled) {
    background: var(--hover-bg);
    color: var(--text);
  }
  /* Your turns stand out as bands, the chat's own bubble; omp's answers sit dimmer between them. */
  .row.user {
    background: var(--bg-elev2);
    color: var(--text);
    font-weight: 600;
  }
  .row.start {
    margin-top: 6px;
  }
  .row.start .mark {
    color: var(--text-faint);
  }
  /* Where you are: the one row selected, as in the sidebar. */
  .row.leaf {
    background: var(--sel-bg);
    color: var(--sel-fg);
  }
  /* However it came: the tree opens with it, by the mouse too. Inside the row, as the list cuts what is out of it. */
  .row:focus {
    outline: 1.5px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .mark {
    position: relative;
    align-self: stretch;
    width: 12px;
    flex: none;
  }
  /* The current path: a grey line down its rows, no colour. */
  .row.active .mark::before {
    content: '';
    position: absolute;
    top: -4px;
    bottom: -4px;
    left: 3px;
    width: 2px;
    background: var(--text-faint);
  }
  .row.active.start .mark::before {
    content: none;
  }
  .label {
    flex: none;
    color: var(--warn);
    font-family: var(--mono);
    font-size: var(--fs-xs);
  }
  .kind {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--text-faint);
    min-width: 44px;
  }
  .kind.user {
    color: var(--text);
  }
  .kind.summary,
  .kind.compaction {
    color: var(--accent-2);
  }
  .text {
    min-width: 0;
    flex: 1;
  }
  .cur {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--sel-mark);
  }
  .none {
    padding: 8px 16px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    font-size: var(--fs-sm);
  }
  .sum {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-dim);
  }
  .busy {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    color: var(--text-dim);
  }
</style>
