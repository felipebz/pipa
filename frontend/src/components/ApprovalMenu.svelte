<script lang="ts">
  // The tab's tool approval mode in the header, and the menu that changes it:
  // for this tab only (omp restarts with its own mode) or as the profile's default.
  import { folderErrorText } from '../lib/folderError'
  import { tick } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import { APPROVAL_MODES, type ApprovalMode } from '../lib/approval'
  import type { TabState } from '../lib/tab.svelte'
  import Icon from './Icon.svelte'
  import EndJobs from './EndJobs.svelte'
  import { layer } from '../lib/layers'
  import { focusComposer, focusOnMount } from '../lib/focus'

  let { tab, onProfileChanged }: { tab: TabState; onProfileChanged: () => void } = $props()
  let open = $state(false)
  let picked = $state<ApprovalMode | null>(null)
  let saving = $state(false)
  /** the mode waiting for a yes: the restart that brings it in ends the background jobs */
  let ending = $state<ApprovalMode | '' | null>(null)
  let root = $state<HTMLElement>()

  const mode = $derived(tab.approval.mode)
  const choice = $derived(picked ?? mode)
  // A restart now would lose the reply in progress, or the user's shell command.
  const canRestart = $derived(!tab.working && !tab.shellRunning && !tab.blocked)
  const busyHint = $derived(t(tab.shellRunning && !tab.working ? 'approval.shellHint' : 'approval.busyHint'))

  function toggle() {
    open = !open
    picked = null
  }

  async function thisTab(m: ApprovalMode | '') {
    open = false
    if (await tab.jobs.check()) ending = m
    else {
      focusComposer()
      await tab.approval.setTab(m)
    }
  }

  function endJobsAndSet() {
    const m = ending
    ending = null
    if (m === null) return
    void tab.approval.setTab(m)
    // The page takes no focus until the question leaves it.
    void tick().then(focusComposer)
  }

  async function profileDefault(m: ApprovalMode) {
    saving = true
    const ok = await tab.approval.setProfile(m)
    saving = false
    if (ok) {
      open = false
      focusComposer()
      onProfileChanged()
    }
  }

  function outside(e: PointerEvent) {
    if (open && !root?.contains(e.target as Node)) open = false
  }
</script>

<svelte:window onpointerdown={outside} />

<!-- Hidden until the mode is read; one that could not be read says so, never the mode read before. -->
{#if mode || tab.approval.error}
  <div class="wrap" bind:this={root}>
    <button
      class={['chip', { on: open, yolo: mode === 'yolo', unknown: !mode }]}
      aria-haspopup="true"
      aria-expanded={open}
      title={!mode
        ? t('approval.unknownHint')
        : mode === 'yolo'
          ? t('approval.yoloHint')
          : tab.approval.info.own
            ? t('approval.ownHint', { mode: t(`approval.mode.${mode}`) })
            : t('approval.hint', { mode: t(`approval.mode.${mode}`) })}
      onclick={toggle}
    >
      <Icon name={!mode || mode === 'yolo' ? 'alert' : 'shield'} size={13} />
      {mode ? t(`approval.mode.${mode}`) : t('approval.unknown')}
      {#if tab.approval.info.own}<span class="own">{t('approval.own')}</span>{/if}
    </button>
    {#if open}
      <div class="menu" role="dialog" aria-label={t('approval.title')} tabindex="-1" {@attach layer(() => (open = false))} {@attach focusOnMount}>
        <div class="label faint">{t('approval.title')}</div>
        {#if tab.host}
          <!-- Its config is read there as omp starts, and not again: asking once more changes nothing. -->
          {#if !tab.approval.info.own}
            <p class="there faint">{t(mode ? 'approval.hostRead' : 'approval.hostUnread', { host: tab.host })}</p>
          {/if}
        {:else if tab.approval.error}
          <div class="problem" role="alert">
            <div class="why selectable">{t('approval.unreadable', { error: folderErrorText(tab.approval.error, tab.cwd) })}</div>
            <button class="btn" onclick={() => void tab.approval.load()}>{t('approval.retry')}</button>
          </div>
        {/if}
        {#each APPROVAL_MODES as m (m)}
          <!-- Only the chosen mode explains itself; the others on hover. -->
          <button
            class={['mode', { picked: choice === m, yolo: m === 'yolo' }]}
            aria-pressed={choice === m}
            title={choice === m ? undefined : t(`approval.desc.${m}`)}
            onclick={() => (picked = m)}
          >
            <span class="name">
              {t(`approval.mode.${m}`)}
              {#if m === mode}<span class="faint small">· {t('approval.current')}</span>{/if}
            </span>
            {#if choice === m}<span class="desc faint">{t(`approval.desc.${m}`)}</span>{/if}
          </button>
        {/each}
        <!-- The tab is what the menu changes; the profile's default is a separate, named step. -->
        <div class="actions">
          <button
            class="btn primary"
            disabled={!choice || !canRestart || choice === tab.approval.info.own}
            title={canRestart ? t('approval.thisTabHint') : busyHint}
            onclick={() => choice && thisTab(choice)}>{t('approval.thisTab')}</button
          >
        </div>
        {#if !tab.host}
          <div class="extra">
            <button class="btn ghost profile" disabled={!choice || saving} title={t('approval.profileHint')} onclick={() => choice && profileDefault(choice)}>
              {tab.profile ? t('approval.profile', { profile: tab.profile }) : t('approval.profileNone')}
            </button>
          </div>
        {/if}
        {#if tab.approval.info.own}
          <div class="extra">
            <span class="faint small">{t('approval.ownNote')}</span>
            <button class="btn ghost" disabled={!canRestart} title={canRestart ? t('approval.resetHint') : busyHint} onclick={() => thisTab('')}>
              {t('approval.reset')}
            </button>
          </div>
        {/if}
        {#if mode === 'always-ask-cached'}
          <div class="extra">
            <button class="btn ghost" title={t('approval.forgetHint')} onclick={() => ((open = false), focusComposer(), tab.approval.forget())}>{t('approval.forget')}</button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if ending !== null}
  <EndJobs {tab} onConfirm={endJobsAndSet} onCancel={() => (ending = null)} />
{/if}

<style>
  .wrap {
    position: relative;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .chip.yolo,
  .chip.unknown {
    color: var(--warn);
    border-color: color-mix(in srgb, var(--warn) 55%, transparent);
    background: color-mix(in srgb, var(--warn) 12%, transparent);
  }
  .own {
    font-size: var(--fs-xs);
    padding: 0 5px;
    border-radius: var(--radius);
    background: var(--hover-bg);
    color: var(--text);
  }
  /* omp's own words on why the mode could not be read, which may be many lines. */
  .problem {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 0 14px 8px;
    font-size: var(--fs-sm);
  }
  .why {
    max-height: 7em;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--err);
  }
  .there {
    margin: 0;
    padding: 0 14px 8px;
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .menu:focus {
    outline: none;
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 360px;
    padding: 8px 0;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
  }
  .label {
    padding: 4px 14px 6px;
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .mode {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 6px 14px 6px 12px;
    text-align: left;
  }
  .mode:hover {
    background: var(--hover-bg);
  }
  .mode.picked {
    background: var(--sel-bg);
  }
  .mode.yolo .name {
    color: var(--warn);
  }
  .name {
    font-size: var(--fs-md);
  }
  .desc,
  .small {
    font-size: var(--fs-xs);
    line-height: 1.45;
  }
  .actions,
  .extra {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 8px 14px 0;
  }
  .actions {
    margin-top: 6px;
    border-top: 1px solid var(--border-soft);
  }
  .extra {
    justify-content: space-between;
  }
  .extra:only-child,
  .extra > .btn:only-child {
    margin-left: auto;
  }
</style>
