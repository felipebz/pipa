<script lang="ts">
  // The answer of a server's test, in omp's own format: its status and its
  // tools, folded until asked for, in columns that fit the width, grouped by
  // the prefix their names share.
  import { t, tn } from '../lib/i18n.svelte'
  import { groupTools, type McpTools } from '../lib/mcp'

  let { found }: { found: McpTools } = $props()

  /** more tools than this get a filter */
  const FILTER_FROM = 20

  let open = $state(false)
  let query = $state('')
  const groups = $derived(groupTools(found.tools, query))
</script>

<div class="tools">
  <div class="status" role="status">
    <span class="ok">{t('mcp.connected')}</span> · {tn('mcp.toolCount', found.count)}
    {#if found.tools.length}
      <button class="btn ghost" aria-expanded={open} onclick={() => (open = !open)}>{open ? t('mcp.hideTools') : t('mcp.showTools')}</button>
    {/if}
  </div>
  {#if open}
    {#if found.tools.length > FILTER_FROM}
      <input class="filter" type="search" bind:value={query} placeholder={t('mcp.filterTools')} aria-label={t('mcp.filterTools')} autocomplete="off" spellcheck="false" />
    {/if}
    {#each groups as g (g.prefix)}
      <div class="group">
        {#if g.prefix}<div class="prefix mono" title={g.prefix}>{g.prefix}</div>{/if}
        <ul class="grid mono">
          {#each g.tools as tool (tool.name)}
            <li class="ellipsis" title={tool.name}>{tool.label}</li>
          {/each}
        </ul>
      </div>
    {:else}
      <div class="faint small">{t('mcp.noTools')}</div>
    {/each}
  {/if}
</div>

<style>
  .tools {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 4px;
    padding: 6px 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-size: var(--fs-sm);
  }
  .status {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .status .btn {
    margin-left: auto;
  }
  .ok {
    color: var(--ok);
  }
  .filter {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .prefix {
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text-dim);
    margin-bottom: 3px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 2px 14px;
    font-size: var(--fs-xs);
  }
  .grid li {
    min-width: 0;
  }
</style>
