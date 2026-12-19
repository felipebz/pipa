<script lang="ts">
  import { onMount } from 'svelte'
  import { svc } from '../../lib/bridge'
  import { t } from '../../lib/i18n.svelte'
  import { prefs, setPrefs } from '../../lib/prefs.svelte'
  import type { SectionProps } from './sections'
  import Row from './Row.svelte'

  // Every section takes the same props; this one needs none of them.
  let {}: SectionProps = $props()

  let options = $state<{ id: string; name: string; available: boolean }[]>([])
  onMount(() => void svc.Editors().then((o) => (options = o ?? [])))
  const detected = $derived(options.find((o) => o.available))
  let command = $state(prefs.editor.command ?? '')
  // a command, not words to translate
  const example = 'hx {file}:{line}:{col}'

  function choose(preset: string) {
    void setPrefs({ editor: { preset, command: preset === 'custom' ? command : prefs.editor.command } })
  }
</script>

<Row id="set-editor" label={t('settings.editor')} description={t('settings.editorHint')}>
  <select id="set-editor" class="select" value={prefs.editor.preset || 'auto'} onchange={(e) => choose(e.currentTarget.value)}>
    <option value="auto">{detected ? t('settings.editorAutoFound', { name: detected.name }) : t('settings.editorAutoNone')}</option>
    {#each options as o (o.id)}
      <option value={o.id}>{o.available ? o.name : t('settings.editorMissing', { name: o.name })}</option>
    {/each}
    <option value="custom">{t('settings.editorCustom')}</option>
  </select>
</Row>
{#if prefs.editor.preset === 'custom'}
  <Row id="set-editor-command" label={t('settings.editorCommand')} description={t('settings.editorCommandHint')}>
    <input
      id="set-editor-command"
      class="command mono"
      spellcheck="false"
      placeholder={example}
      bind:value={command}
      onchange={() => void setPrefs({ editor: { preset: 'custom', command } })}
    />
  </Row>
{/if}

<style>
  .select,
  .command {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .command {
    width: 260px;
    font-family: var(--mono);
  }
  .select:focus-visible,
  .command:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
</style>
