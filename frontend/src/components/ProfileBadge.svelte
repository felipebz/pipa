<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { profileHue } from '../lib/profiles'

  let { name }: { name: string } = $props()
  const label = $derived(name || t('profile.default'))
</script>

<span class={['badge', { default: !name }]} style:--hue={profileHue(name)} title={t('profile.badgeTitle', { name: label })}>{label}</span>

<style>
  .badge {
    flex: none;
    display: inline-block;
    max-width: 12ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: middle;
    padding: 0 5px;
    border-radius: var(--radius);
    font: 500 var(--fs-xs) / 1.45 var(--mono);
    color: oklch(0.82 0.11 var(--hue));
    background: oklch(0.82 0.11 var(--hue) / 0.13);
    border: 1px solid oklch(0.82 0.11 var(--hue) / 0.28);
  }
  .default {
    color: var(--text-dim);
    background: var(--hover-bg);
    border-color: var(--border);
  }
</style>
