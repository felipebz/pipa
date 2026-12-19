<script lang="ts">
  import { onMount } from 'svelte'
  import { i18n, LOCALES, setLocale, t, type Locale } from '../../lib/i18n.svelte'
  import { SCALES, prefs, setPrefs } from '../../lib/prefs.svelte'
  import { errorText } from '../../lib/bridge'
  import { readHideThinking, setHideThinking } from '../../lib/thinking.svelte'
  import type { SectionProps } from './sections'
  import Row from './Row.svelte'

  let { profile }: SectionProps = $props()

  /** omp's hideThinkingBlock in the profile of the tab on show, null until read */
  let hideThinking = $state<boolean | null>(null)
  let thinkingError = $state('')

  onMount(() => {
    readHideThinking(profile).then(
      (on) => (hideThinking = on),
      (e) => (thinkingError = errorText(e)),
    )
  })

  async function setThinking(on: boolean) {
    thinkingError = ''
    hideThinking = on
    try {
      await setHideThinking(profile, on)
    } catch (e) {
      thinkingError = errorText(e)
      hideThinking = !on
    }
  }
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
<Row id="set-hide-thinking" label={t('settings.hideThinking')} description={t('settings.hideThinkingHint')}>
  {#snippet extra()}
    {#if thinkingError}<p class="error">{thinkingError}</p>{/if}
  {/snippet}
  <input id="set-hide-thinking" type="checkbox" checked={hideThinking ?? false} disabled={hideThinking === null} onchange={(e) => void setThinking(e.currentTarget.checked)} />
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
  .error {
    margin: 4px 0 0;
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .select:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
</style>
