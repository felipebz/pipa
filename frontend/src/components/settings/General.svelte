<script lang="ts">
  import { i18n, LOCALES, setLocale, t, type Locale } from '../../lib/i18n.svelte'
  import { prefs, setPrefs } from '../../lib/prefs.svelte'
  import type { SectionProps } from './sections'
  import Row from './Row.svelte'

  // Every section takes the same props; this one needs none of them.
  let {}: SectionProps = $props()
</script>

<Row id="set-locale" label={t('settings.language')}>
  <select id="set-locale" class="select" value={i18n.locale} onchange={(e) => setLocale(e.currentTarget.value as Locale)}>
    {#each LOCALES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
  </select>
</Row>
<Row id="set-reopen" label={t('settings.reopenTabs')}>
  <input id="set-reopen" type="checkbox" checked={prefs.reopenTabs} onchange={(e) => setPrefs({ reopenTabs: e.currentTarget.checked })} />
</Row>

<style>
  .select {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--text);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .select:focus-visible {
    outline: 1px solid var(--accent);
  }
</style>
