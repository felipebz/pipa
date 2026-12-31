<script lang="ts">
  // The settings dialog: the sections on the left, the chosen one on the right.
  // Changes apply at once.
  import { onDestroy } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import type { AppInfo } from '../lib/bridge'
  import { accounts } from '../lib/accounts.svelte'
  import { SECTIONS } from './settings/sections'
  import Modal from './Modal.svelte'

  let {
    info,
    section: initial = SECTIONS[0].id,
    profile = '',
    tabId = '',
    preset = '',
    onUsage,
    onOmpChanged,
    onConfigWritten,
    onClose,
  }: {
    info: Partial<AppInfo>
    section?: string
    profile?: string
    tabId?: string
    preset?: string
    onUsage?: (provider: { id: string; name: string }) => void
    onOmpChanged?: () => void
    onConfigWritten?: () => void
    onClose: () => void
  } = $props()
  // svelte-ignore state_referenced_locally
  let current = $state(initial)
  const section = $derived(SECTIONS.find((s) => s.id === current) ?? SECTIONS[0])

  // The Accounts section's omp lives as long as the dialog: switching sections keeps a login going.
  onDestroy(() => accounts.close())
</script>

<Modal {onClose} labelledby="settings-title">
  <div class="box" tabindex="-1" data-autofocus>
    <nav class="sections" aria-label={t('settings.title')}>
      <div class="title" id="settings-title">{t('settings.title')}</div>
      {#each SECTIONS as s (s.id)}
        <button class={['section', { on: s.id === current }]} aria-current={s.id === current ? 'page' : undefined} onclick={() => (current = s.id)}>
          {t(s.label)}
        </button>
      {/each}
    </nav>
    <section class="content" aria-labelledby="settings-section">
      <h2 id="settings-section">{t(section.label)}</h2>
      <section.component {info} {profile} {tabId} {preset} {onUsage} {onOmpChanged} {onConfigWritten} onSection={(id) => (current = id)} />
    </section>
    <button class="x" onclick={onClose} aria-label={t('settings.close')} title={t('settings.close')}>✕</button>
  </div>
</Modal>

<style>
  .box {
    position: relative;
    display: flex;
    width: 720px;
    max-width: calc(100% - 40px);
    height: 480px;
    max-height: calc(100% - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    overflow: hidden;
    outline: none;
  }
  .sections {
    flex: none;
    width: 180px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 14px 8px;
    border-right: 1px solid var(--border-soft);
    background: var(--bg-elev);
  }
  .title {
    padding: 0 8px 10px;
    font-weight: 600;
  }
  .section {
    text-align: left;
    padding: 6px 8px;
    border-radius: var(--radius);
    color: var(--text-dim);
  }
  .section:hover {
    background: var(--hover-bg);
    color: var(--text);
  }
  .section.on {
    background: var(--sel-bg);
    color: var(--sel-fg);
  }
  .x {
    position: absolute;
    top: 8px;
    right: 10px;
    padding: 2px 6px;
    color: var(--text-dim);
    border-radius: var(--radius);
  }
  .x:hover {
    color: var(--text);
    background: var(--hover-bg);
  }
  .content {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    /* The right is the ✕'s room: nothing sits under it. */
    padding: 14px 44px 18px 22px;
  }
  h2 {
    margin: 0 0 4px;
    font-size: var(--fs-md);
    font-weight: 600;
  }
</style>
