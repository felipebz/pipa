<script lang="ts">
  // The window of a screen over omp's commands (MCP servers, plugins): the
  // title with the tab's folder, reading the list again, and, when a change
  // waits for it, starting omp again. The styles of what goes in it (rows,
  // fields, omp's answers) are here too, so these screens look the same.
  import type { Snippet } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import type { OmpScreen } from '../lib/ompScreen.svelte'
  import { t } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import Modal from './Modal.svelte'
  import EndJobs from './EndJobs.svelte'

  let {
    tab,
    home,
    screen,
    title,
    note,
    form = false,
    buttons,
    refresh,
    leave = (then) => then(),
    children,
  }: {
    tab: TabState
    home: string
    screen: OmpScreen
    title: string
    /** what waits for omp to start again */
    note: string
    /** a form takes the window: the list's own controls go */
    form?: boolean
    /** more buttons of the list, before reading it again */
    buttons?: Snippet
    refresh: () => void
    /** asked before the screen closes: it calls then, at once or once nothing would be lost */
    leave?: (then: () => void) => void
    children: Snippet
  } = $props()

  /** starting omp again waits for a yes: it ends the background jobs */
  let endingJobs = $state(false)
  const close = () => leave(() => screen.hide())
</script>

<Modal onClose={close} place="top" labelledby="omp-screen-title">
  <div class="box">
    <div class="head">
      <div class="titles">
        <div class="title" id="omp-screen-title">{title}</div>
        <div class="folder faint mono ellipsis" title={tab.cwd}>{shortPath(tab.cwd, home)}</div>
      </div>
      {#if !form}
        {@render buttons?.()}
        <button class="btn ghost" disabled={screen.loading} onclick={refresh} title={t('screen.refresh')} aria-label={t('screen.refresh')}>↻</button>
      {/if}
      <button class="btn ghost" onclick={close} title={t('screen.close')} aria-label={t('screen.close')} data-autofocus>✕</button>
    </div>

    {#if screen.changed && !form}
      <div class="apply" role="status">
        <span>{note}</span>
        <button class="btn" onclick={() => leave(() => (tab.jobs.running ? (endingJobs = true) : screen.applyNow()))}>{t('screen.applyNow')}</button>
      </div>
    {/if}

    {@render children()}
  </div>
</Modal>

{#if endingJobs}
  <EndJobs
    {tab}
    onConfirm={() => {
      endingJobs = false
      screen.applyNow(true)
    }}
    onCancel={() => (endingJobs = false)}
  />
{/if}

<style>
  .box {
    width: 640px;
    max-width: calc(100% - 40px);
    max-height: 70vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--border);
  }
  .titles {
    flex: 1;
    min-width: 0;
  }
  .title {
    font-weight: 600;
  }
  .folder {
    font-size: var(--fs-xs);
  }
  .apply {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
    background: var(--bg-elev);
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
    color: var(--text-dim);
  }
  .apply span {
    flex: 1;
  }

  /* What the screens put in the window. */
  .box :global {
    .body,
    .form {
      overflow-y: auto;
      padding: 6px 14px 14px;
    }
    .pad {
      padding: 14px 0;
    }
    .emptybox {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      padding: 16px 0 6px;
    }
    .small {
      font-size: var(--fs-xs);
    }
    .row {
      flex-wrap: wrap;
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 10px 0;
      border-bottom: 1px solid var(--border-soft);
    }
    .row:last-child {
      border-bottom: 0;
    }
    .row.off .nm {
      color: var(--text-dim);
    }
    .main {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .line1 {
      display: flex;
      align-items: baseline;
      gap: 8px;
    }
    .nm {
      font-weight: 600;
    }
    .tag {
      font-size: var(--fs-xs);
      color: var(--text-dim);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0 5px;
    }
    .where {
      font-size: var(--fs-xs);
    }
    .acts {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      justify-content: flex-end;
      max-width: 55%;
    }
    .ask {
      font-size: var(--fs-sm);
      color: var(--text-dim);
    }
    .out {
      margin: 4px 0 0;
      padding: 6px 8px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      font: var(--fs-xs) var(--mono);
      white-space: pre-wrap;
      overflow-wrap: normal;
      max-height: 180px;
      overflow-y: auto;
      user-select: text;
    }
    .out.err,
    .msg.err {
      color: var(--err);
    }
    .out.other {
      margin-top: 10px;
    }
    .msg {
      font-size: var(--fs-sm);
    }
    .note {
      font-size: var(--fs-sm);
      color: var(--text-dim);
    }
    /* What opens under a row, in line with its text. */
    .result,
    .edit {
      flex: 1 0 100%;
      padding-left: 42px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .edit {
      gap: 8px;
      margin-top: 6px;
    }
    .sw {
      appearance: none;
      flex: none;
      position: relative;
      width: 30px;
      height: 17px;
      margin: 3px 0 0;
      border-radius: 999px;
      background: var(--border);
      cursor: pointer;
      transition: background 0.15s;
    }
    .sw::after {
      content: '';
      position: absolute;
      top: 2px;
      left: 2px;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: var(--text-dim);
      transition: transform 0.15s;
    }
    .sw:checked {
      background: var(--accent);
    }
    .sw:checked::after {
      transform: translateX(13px);
      background: var(--accent-ink, #fff);
    }
    .sw:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .sw:focus-visible {
      outline: 2px solid var(--focus-ring);
      outline-offset: 2px;
    }
    .form {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding-top: 12px;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      border: 0;
      padding: 0;
      margin: 0;
      font-size: var(--fs-sm);
    }
    .field legend {
      padding: 0;
      margin-bottom: 4px;
    }
    .in {
      background: var(--bg-elev);
      border: 1px solid var(--field-border);
      border-radius: var(--radius);
      color: var(--text);
      padding: 5px 8px;
    }
    .in:focus-visible {
      outline: 1px solid var(--focus-ring);
    }
    .radios {
      display: flex;
      gap: 16px;
    }
    .radios.col {
      flex-direction: column;
      gap: 4px;
    }
    .radios label {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
  }
</style>
