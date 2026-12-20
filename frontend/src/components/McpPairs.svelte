<script lang="ts">
  // The environment variables (stdio) or headers (http, sse) of an MCP server,
  // as rows of name and value. A value that is a variable's name or a !command
  // shows as it is; any other is the secret itself, masked until asked for.
  import { t } from '../lib/i18n.svelte'
  import { isReference, newRow, type PairRow } from '../lib/mcp'

  let { rows = $bindable(), field }: { rows: PairRow[]; field: 'env' | 'headers' } = $props()

  const masked = (r: PairRow) => !isReference(r.value) && !r.show
</script>

<fieldset class="pairs">
  <legend>{t(field === 'env' ? 'mcp.env' : 'mcp.headers')}</legend>
  {#each rows as row, i (row.id)}
    <div class="pair">
      <input class="in mono" aria-label={t('mcp.pairKey')} placeholder={field === 'env' ? 'API_KEY' : 'X-Team'} bind:value={row.key} autocomplete="off" spellcheck="false" />
      <input
        class="in mono"
        type={masked(row) ? 'password' : 'text'}
        aria-label={t('mcp.pairValue')}
        placeholder={field === 'env' ? 'MY_API_KEY' : '!pass show team'}
        bind:value={row.value}
        autocomplete="off"
        spellcheck="false"
      />
      {#if !isReference(row.value)}
        <button class="btn ghost" aria-pressed={row.show} onclick={() => (row.show = !row.show)}>{t(row.show ? 'mcp.pairHide' : 'mcp.pairShow')}</button>
      {/if}
      <button class="btn ghost" aria-label={t('mcp.pairRemove')} title={t('mcp.pairRemove')} onclick={() => rows.splice(i, 1)}>✕</button>
    </div>
  {/each}
  <div class="foot">
    <button class="btn" onclick={() => rows.push(newRow())}>{t('mcp.pairAdd')}</button>
  </div>
  <div class="faint hint">{t('mcp.pairsHint')}</div>
</fieldset>

<style>
  .pairs {
    border: 0;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--fs-sm);
  }
  .pairs legend {
    padding: 0;
    margin-bottom: 4px;
  }
  .pair {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .in {
    flex: 1;
    min-width: 0;
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    padding: 5px 8px;
  }
  .in:first-child {
    flex: 0 0 34%;
  }
  .in:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
  .foot {
    display: flex;
  }
  .hint {
    font-size: var(--fs-xs);
  }
</style>
