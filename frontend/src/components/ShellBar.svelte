<script lang="ts">
  // The composer's bottom bar while it holds a shell command (!): where the command
  // runs, who sees its output, and Run. The model, its reasoning, the modes and the
  // context say nothing about a command, so their bar gives way to this one.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import PauseButton from './PauseButton.svelte'

  let {
    tab,
    home,
    excluded,
    canRun,
    onExcluded,
    onRun,
  }: {
    tab: TabState
    /** the home folder, shown as ~ */
    home: string
    /** !!: the output stays out of the model's context */
    excluded: boolean
    /** there is a command after the sigil */
    canRun: boolean
    onExcluded: (excluded: boolean) => void
    onRun: () => void
  } = $props()
</script>

<div class="shell-bar">
  <span class="tag">{t('composer.shell')}</span>
  <span class="folder mono faint ellipsis" title={tab.cwd}>{shortPath(tab.cwd, home)}</span>
  <div class="who" role="group" aria-label={t('composer.shellOutput')}>
    <button class={{ on: !excluded }} aria-pressed={!excluded} title={t('composer.shellToModelHint')} onclick={() => onExcluded(false)}>{t('composer.shellToModel')}</button>
    <button class={{ on: excluded }} aria-pressed={excluded} title={t('composer.shellToYouHint')} onclick={() => onExcluded(true)}>{t('composer.shellToYou')}</button>
  </div>
  <!-- A command runs beside the agent at work, so stopping it and running this one are both here. -->
  <div class="go">
    <PauseButton {tab} />
    {#if tab.busy}<button class="btn stop" onclick={() => tab.abort()} title={t('composer.stopHint')}>{t('composer.stop')}</button>{/if}
    <button class="btn primary run" onclick={onRun} disabled={tab.blocked || !canRun || tab.shellRunning} title={tab.shellRunning ? t('shell.running') : t('composer.shellRunHint')}
      >{t('composer.shellRun')}</button
    >
  </div>
</div>

<style>
  .shell-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding: 6px 6px 6px 12px;
  }
  .shell-bar > * {
    flex: none;
  }
  .tag {
    padding: 1px 7px;
    border-radius: var(--radius);
    background: var(--text);
    color: var(--bg);
    font: 600 var(--fs-xs) / 1.5 var(--mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  /* The folder gives up its width first, and takes what is left. */
  .shell-bar > .folder {
    flex: 1 1 60px;
    min-width: 0;
    font-size: var(--fs-xs);
  }
  .who {
    display: flex;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .who button {
    padding: 2px 9px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .who button:hover {
    color: var(--text);
  }
  .who button.on {
    background: var(--sel-bg);
    color: var(--text);
  }
  /* Short of room it goes to a line of its own, still at the end. */
  .go {
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
  .stop,
  .run {
    height: 30px;
  }
</style>
