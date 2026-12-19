<script lang="ts">
  import { i18n, LOCALES, setLocale, t, type Locale } from '../../lib/i18n.svelte'
  import { SCALES, prefs, setPrefs } from '../../lib/prefs.svelte'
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
<Row id="set-ui-size" label={t('settings.uiSize')} description={t('settings.uiSizeHint')}>
  <select id="set-ui-size" class="select" value={prefs.uiScale} onchange={(e) => setPrefs({ uiScale: Number(e.currentTarget.value) })}>
    {#each SCALES as s (s)}<option value={s}>{s}%</option>{/each}
  </select>
</Row>
<Row id="set-code-size" label={t('settings.codeSize')} description={t('settings.codeSizeHint')}>
  <select id="set-code-size" class="select" value={prefs.codeScale} onchange={(e) => setPrefs({ codeScale: Number(e.currentTarget.value) })}>
    {#each SCALES as s (s)}<option value={s}>{s}%</option>{/each}
  </select>
</Row>

<style>
  .select {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .select:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
</style>
