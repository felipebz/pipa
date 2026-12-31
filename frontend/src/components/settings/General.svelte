<script lang="ts">
  import { i18n, LOCALES, setLocale, t, type Locale } from '../../lib/i18n.svelte'
  import { SCALES, SLEEP_TIMES, prefs, setPrefs } from '../../lib/prefs.svelte'
  import { svc } from '../../lib/bridge'
  import { readHideThinking, setHideThinking } from '../../lib/thinking.svelte'
  import type { SectionProps } from './sections'
  import OmpSwitch from './OmpSwitch.svelte'
  import Row from './Row.svelte'

  let { profile }: SectionProps = $props()
</script>

<Row id="set-locale" label={t('settings.language')}>
  <select id="set-locale" class="select" value={i18n.locale} onchange={(e) => setLocale(e.currentTarget.value as Locale)}>
    {#each LOCALES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
  </select>
</Row>
<Row id="set-reopen" label={t('settings.reopenTabs')}>
  <input id="set-reopen" type="checkbox" checked={prefs.reopenTabs} onchange={(e) => setPrefs({ reopenTabs: e.currentTarget.checked })} />
</Row>
<Row id="set-sleep" label={t('settings.sleepAfter')} description={t('settings.sleepAfterHint')}>
  <select id="set-sleep" class="select" value={prefs.sleepAfter} onchange={(e) => setPrefs({ sleepAfter: Number(e.currentTarget.value) })}>
    {#each SLEEP_TIMES as m (m)}<option value={m}>{!m ? t('settings.sleepNever') : m < 60 ? t('settings.sleepMinutes', { n: m }) : t('settings.sleepHours', { n: m / 60 })}</option>{/each}
  </select>
</Row>
<Row id="set-suggest" label={t('settings.suggest')} description={t('settings.suggestHint')}>
  <input id="set-suggest" type="checkbox" checked={prefs.suggestConversations} onchange={(e) => setPrefs({ suggestConversations: e.currentTarget.checked })} />
</Row>
<Row id="set-schedule" label={t('settings.schedule')} description={t('settings.scheduleHint')}>
  <input id="set-schedule" type="checkbox" checked={prefs.scheduleMessages} onchange={(e) => setPrefs({ scheduleMessages: e.currentTarget.checked })} />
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
<OmpSwitch
  id="set-hide-thinking"
  label={t('settings.hideThinking')}
  description={t('settings.hideThinkingHint', { key: 'Ctrl+T' })}
  read={() => readHideThinking(profile)}
  write={(on) => setHideThinking(profile, on)}
/>
<OmpSwitch
  id="set-thinking-titles"
  label={t('settings.thinkingTitles')}
  description={t('settings.thinkingTitlesHint')}
  read={() => svc.ThinkingTitles(profile)}
  write={(on) => svc.SetThinkingTitles(profile, on)}
/>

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
