<script lang="ts">
  import { svc, errorText } from '../../lib/bridge'
  import { t } from '../../lib/i18n.svelte'
  import type { SectionProps } from './sections'

  let { info }: SectionProps = $props()
  let error = $state('')

  async function openConfig() {
    error = ''
    try {
      await svc.OpenConfigDir()
    } catch (e) {
      error = errorText(e)
    }
  }
</script>

<dl class="about">
  <dt>{t('settings.pipaVersion')}</dt>
  <dd class="mono">{info.version || '—'}</dd>
  <dt>{t('settings.ompVersion')}</dt>
  <dd class="mono">{info.ompVersion || info.ompError || '—'}</dd>
  <dt>{t('settings.ompPath')}</dt>
  <dd class="mono path">{info.ompPath || '—'}</dd>
  <dt>{t('settings.configDir')}</dt>
  <dd>
    <span class="mono path">{info.configDir || '—'}</span>
    {#if info.configDir}
      <button class="btn open" onclick={openConfig}>{t('settings.openFolder')}</button>
    {/if}
  </dd>
</dl>
{#if error}<p class="error">{error}</p>{/if}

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
  .error {
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>
