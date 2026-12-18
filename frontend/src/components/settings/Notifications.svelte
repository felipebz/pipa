<script lang="ts">
  import { t } from '../../lib/i18n.svelte'
  import type { AttentionKind } from '../../lib/attention'
  import { prefs, setPrefs } from '../../lib/prefs.svelte'
  import type { SectionProps } from './sections'
  import Row from './Row.svelte'

  // Every section takes the same props; this one needs none of them.
  let {}: SectionProps = $props()

  const kinds: AttentionKind[] = ['done', 'waiting', 'error']

  function set(key: 'enabled' | AttentionKind, on: boolean) {
    void setPrefs({ notify: { ...prefs.notify, [key]: on } })
  }
</script>

<Row id="set-notify" label={t('notify.enabled')} description={t('notify.hint')}>
  <input id="set-notify" type="checkbox" checked={prefs.notify.enabled} onchange={(e) => set('enabled', e.currentTarget.checked)} />
</Row>
{#each kinds as k (k)}
  <Row id={`set-notify-${k}`} label={t(`notify.on.${k}`)} off={!prefs.notify.enabled}>
    <input id={`set-notify-${k}`} type="checkbox" disabled={!prefs.notify.enabled} checked={prefs.notify[k]} onchange={(e) => set(k, e.currentTarget.checked)} />
  </Row>
{/each}
