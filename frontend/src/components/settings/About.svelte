<script lang="ts">
  import { onMount } from 'svelte'
  import { svc, errorText, type UpdateCheck } from '../../lib/bridge'
  import { t } from '../../lib/i18n.svelte'
  import { stamp } from '../../lib/format'
  import { ompUpdates } from '../../lib/ompUpdate.svelte'
  import { pipaUpdates } from '../../lib/pipaUpdate.svelte'
  import { prefs, setPrefs } from '../../lib/prefs.svelte'
  import type { SectionProps } from './sections'
  import Row from './Row.svelte'
  import Kite from '../Kite.svelte'

  let { info, onOmpChanged }: SectionProps = $props()

  /** Drops the omp located in pipa, so PATH is looked in again. */
  async function usePath() {
    try {
      await svc.ForgetOmp()
      onOmpChanged?.()
    } catch (e) {
      error = errorText(e)
    }
  }
  let error = $state('')
  /** omp's update.auto, null until read */
  let auto = $state<boolean | null>(null)
  let autoError = $state('')

  const status = $derived(ompUpdates.status)
  const last = $derived(status.last)

  onMount(() => {
    if (!ompUpdates.status.disabled) void readAuto()
  })

  async function openConfig() {
    error = ''
    try {
      await svc.OpenConfigDir()
    } catch (e) {
      error = errorText(e)
    }
  }

  async function readAuto() {
    try {
      auto = await svc.OmpAutoUpdate()
    } catch (e) {
      autoError = errorText(e)
    }
  }

  async function setAuto(on: boolean) {
    autoError = ''
    auto = on
    try {
      await svc.SetOmpAutoUpdate(on)
    } catch (e) {
      autoError = errorText(e)
      auto = !on
    }
  }

  function outcome(c: UpdateCheck): string {
    switch (c.result) {
      case 'current':
        return t('settings.update.current')
      case 'available':
        return t('settings.update.available', { version: c.version ?? '' })
      case 'updated':
        return t('settings.update.updated', { version: c.version ?? '' })
      default:
        return t('settings.update.failed')
    }
  }

  const own = $derived(pipaUpdates.status)
  const ownText = $derived(pipaUpdates.checking ? t('settings.checking') : own.last ? `${outcome(own.last)} · ${stamp(own.last.at)}` : t('settings.neverChecked'))

  async function setCheckUpdates(on: boolean) {
    await setPrefs({ checkUpdates: on })
    await pipaUpdates.check(false)
  }

  const checkText = $derived(
    status.running === 'update'
      ? t('update.updating', { version: status.target })
      : status.running
        ? t('settings.checking')
        : last
          ? `${outcome(last)} · ${stamp(last.at)}`
          : t('settings.neverChecked'),
  )
</script>

<dl class="about">
  <dt>{t('settings.pipaVersion')}</dt>
  <dd class="mono">{info.version || '—'}</dd>
  <dt>{t('settings.ompVersion')}</dt>
  <dd class="mono">{info.ompVersion || info.ompError || '—'}</dd>
  <dt>{t('settings.ompPath')}</dt>
  <dd>
    <span class="mono path">{info.ompPath || '—'}</span>
    {#if info.ompFrom === 'located'}
      <button class="btn open" onclick={usePath} title={t('settings.ompUsePathHint')}>{t('settings.ompUsePath')}</button>
    {/if}
  </dd>
  <dt>{t('settings.configDir')}</dt>
  <dd>
    <span class="mono path">{info.configDir || '—'}</span>
    {#if info.configDir}
      <button class="btn open" onclick={openConfig}>{t('settings.openFolder')}</button>
    {/if}
  </dd>
</dl>
{#if error}<p class="error">{error}</p>{/if}

<h3>{t('settings.pipaUpdates')}</h3>
{#if own.disabled}
  <p class="faint note">{t('settings.pipaUpdatesDisabled')}</p>
{:else}
  <div class="updates">
    <Row label={t('settings.lastCheck')} description={ownText}>
      {#snippet extra()}
        {#if !pipaUpdates.checking && own.last?.result === 'failed' && own.last.message}
          <p class="error mono selectable">{own.last.message}</p>
        {/if}
      {/snippet}
      {#if pipaUpdates.checking}
        <Kite size={12} flying />
      {:else}
        {#if own.url}
          <button class="btn primary" onclick={() => pipaUpdates.open()}>{t('pipaUpdate.open')}</button>
        {/if}
        <button class="btn" onclick={() => void pipaUpdates.check()}>{t('settings.checkNow')}</button>
      {/if}
    </Row>
    <Row id="set-check-updates" label={t('settings.checkUpdates')} description={t('settings.checkUpdatesHint')}>
      <input id="set-check-updates" type="checkbox" checked={prefs.checkUpdates} onchange={(e) => void setCheckUpdates(e.currentTarget.checked)} />
    </Row>
  </div>
{/if}

<h3>{t('settings.updates')}</h3>
{#if status.disabled}
  <p class="faint note">{t('settings.updatesDisabled')}</p>
{:else}
  <div class="updates">
    <Row label={t('settings.lastCheck')} description={checkText}>
      {#snippet extra()}
        {#if !status.running && last?.result === 'failed' && last.message}
          <p class="error mono selectable">{last.message}</p>
        {/if}
        {#if ompUpdates.error}<p class="error">{ompUpdates.error}</p>{/if}
      {/snippet}
      {#if status.running}
        <Kite size={12} flying />
      {:else}
        {#if last?.result === 'available'}
          <button class="btn primary" onclick={() => void ompUpdates.install()}>{t('update.install')}</button>
        {/if}
        <button class="btn" onclick={() => void ompUpdates.check()}>{t('settings.checkNow')}</button>
      {/if}
    </Row>
    <Row id="set-auto-update" label={t('settings.autoUpdate')} description={t('settings.autoUpdateHint')}>
      {#snippet extra()}
        {#if autoError}<p class="error">{autoError}</p>{/if}
      {/snippet}
      <input id="set-auto-update" type="checkbox" checked={auto ?? false} disabled={auto === null} onchange={(e) => void setAuto(e.currentTarget.checked)} />
    </Row>
  </div>
{/if}

<style>
  .about {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 10px 20px;
    margin: 12px 0 0;
  }
  dt {
    color: var(--text-dim);
  }
  dd {
    margin: 0;
    font-size: var(--fs-sm);
    min-width: 0;
  }
  .path {
    word-break: break-all;
  }
  .open {
    display: block;
    margin-top: 8px;
  }
  h3 {
    margin: 22px 0 0;
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--text-dim);
  }
  .updates :global(.control) {
    gap: 8px;
  }
  .note {
    font-size: var(--fs-sm);
    line-height: 1.45;
  }
  .error {
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .updates .error {
    margin: 4px 0 0;
    word-break: break-word;
  }
</style>
