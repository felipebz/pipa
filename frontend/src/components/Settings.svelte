<script lang="ts">
  // The settings dialog: the sections on the left, the chosen one on the right.
  // Changes apply at once.
  import { onDestroy } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import type { AppInfo } from '../lib/bridge'
  import { accounts } from '../lib/accounts.svelte'
  import { SECTIONS } from './settings/sections'

  let {
    info,
    section: initial = SECTIONS[0].id,
    profile = '',
    onUsage,
    onClose,
  }: { info: Partial<AppInfo>; section?: string; profile?: string; onUsage?: (provider: { id: string; name: string }) => void; onClose: () => void } = $props()
  // svelte-ignore state_referenced_locally
  let current = $state(initial)
  const section = $derived(SECTIONS.find((s) => s.id === current) ?? SECTIONS[0])

  let box: HTMLElement
  $effect(() => box?.focus())
  // The Accounts section's omp lives as long as the dialog: switching sections keeps a login going.
  onDestroy(() => accounts.close())

  function keydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }
</script>

<div class="scrim" role="presentation" onclick={onClose}>
  <div
    class="box"
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
    tabindex="-1"
    bind:this={box}
    onclick={(e) => e.stopPropagation()}
    onkeydown={keydown}
  >
    <nav class="sections" aria-label={t('settings.title')}>
      <div class="title" id="settings-title">{t('settings.title')}</div>
      {#each SECTIONS as s (s.id)}
        <button class="section" class:on={s.id === current} aria-current={s.id === current ? 'page' : undefined} onclick={() => (current = s.id)}>
          {t(s.label)}
        </button>
      {/each}
    </nav>
    <section class="content" aria-labelledby="settings-section">
      <h2 id="settings-section">{t(section.label)}</h2>
      <section.component {info} {profile} {onUsage} />
    </section>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--bg) 60%, transparent);
  }
  .box {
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
    background: var(--bg-hover);
    color: var(--text);
  }
  .section.on {
    background: var(--bg-hover);
    color: var(--text);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .content {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 14px 22px 18px;
  }
  h2 {
    margin: 0 0 4px;
    font-size: var(--fs-md);
    font-weight: 600;
  }
</style>
