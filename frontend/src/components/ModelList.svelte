<script lang="ts">
  // The searchable list of models: the composer's picker and the settings' roles
  // show the same one. The arrows move the choice, Enter picks it.
  import { tick, type Snippet } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import type { HeldRole, ModelRow } from '../lib/modelRoles'

  let {
    rows,
    query = $bindable(''),
    recent = 0,
    loading = false,
    error = '',
    placeholder,
    mark = true,
    noModels,
    onPick,
  }: {
    rows: ModelRow[]
    query?: string
    /** how many of the first rows are apart from the rest */
    recent?: number
    loading?: boolean
    error?: string
    placeholder: string
    /** the current row has its mark */
    mark?: boolean
    /** what shows when there is no model at all, not only none for the search */
    noModels?: Snippet
    onPick: (row: ModelRow) => void
  } = $props()

  let sel = $state(0)
  let list: HTMLDivElement
  const keyOf = (row: ModelRow) => `${row.provider}/${row.id}${row.role ?? ''}`
  let shown = ''
  // Other models, or another search, start from the top. The same ones again (their roles
  // changed) keep the choice, and what is on screen where it is: a role takes a line.
  $effect.pre(() => {
    const now = [query, ...rows.map(keyOf)].join('\n')
    if (now !== shown) {
      shown = now
      sel = 0
      return
    }
    if (!list?.scrollTop) return
    const top = list.getBoundingClientRect().top
    const first = [...list.querySelectorAll('.row')].find((r) => r.getBoundingClientRect().bottom > top)
    if (!first) return
    const was = first.getBoundingClientRect().top
    void tick().then(() => (list.scrollTop += first.getBoundingClientRect().top - was))
  })

  /** The roles a row holds: the one it is listed for and the default first, the rest after. */
  function rolesOf(row: ModelRow): HeldRole[] {
    const rank = (r: HeldRole) => (r.role === row.role ? 0 : r.role === 'default' ? 1 : 2)
    return [...(row.roles ?? [])].sort((a, b) => rank(a) - rank(b))
  }

  function move(to: number) {
    sel = Math.max(0, Math.min(to, rows.length - 1))
    list.querySelectorAll('.row')[sel]?.scrollIntoView({ block: 'nearest' })
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') move(sel + 1)
    else if (e.key === 'ArrowUp') move(sel - 1)
    else if (e.key === 'Enter' && rows[sel]) onPick(rows[sel])
    else return
    e.preventDefault()
  }

  /** Once the list's layer is in place: it gives the focus back to what had it before the search. */
  function focusOnMount(el: HTMLInputElement) {
    void tick().then(() => el.focus())
  }
</script>

<input {@attach focusOnMount} bind:value={query} onkeydown={key} {placeholder} aria-label={placeholder} autocomplete="off" spellcheck="false" />
<div class="list" bind:this={list}>
  {#if error}
    <div class="msg err">{error}</div>
  {:else if !loading && rows.length === 0 && !query && noModels}
    <div class="msg">{@render noModels()}</div>
  {:else if !loading && rows.length === 0}
    <div class="msg faint">{t('models.none')}</div>
  {/if}
  {#each rows as row, i (keyOf(row))}
    {const roles = $derived(rolesOf(row))}
    {#if recent > 0 && i === recent}<div class="sep"></div>{/if}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class={['row', { sel: i === sel }]} role="option" aria-selected={i === sel} tabindex="-1" onmouseenter={() => (sel = i)} onclick={() => onPick(row)}>
      <span class="check">{row.current && mark ? '●' : ''}</span>
      <div class="txt">
        <!-- The model has its line: the roles never push it into the ellipsis. -->
        <div class="line">
          <span class="nm">{row.role ? `@${row.role}` : row.name || row.id}</span>
          {#if row.id}<span class="prov faint mono">{row.provider}/{row.id}</span>{/if}
        </div>
        {#if roles.length || row.overContext}
          <div class="line roles">
            {#each roles as r (r.role)}<span class="role">{r.label || r.role}</span>{/each}
            {#if row.overContext}<span class="warn">{t('models.overContext')}</span>{/if}
          </div>
        {/if}
      </div>
    </div>
  {/each}
</div>

<style>
  input {
    width: 100%;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: transparent;
    padding: 10px 12px;
    outline: none;
  }
  input:focus {
    border-bottom-color: var(--focus-ring);
  }
  .list {
    max-height: var(--model-list-height, 340px);
    overflow-y: auto;
    overflow-anchor: none;
    padding: 4px;
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    border-radius: var(--radius);
    text-align: left;
    cursor: pointer;
  }
  .row.sel {
    background: var(--sel-bg);
  }
  .check {
    width: 10px;
    flex: none;
    color: var(--sel-mark);
    font-size: calc(9px * var(--ui-scale));
    line-height: 1.6;
  }
  .txt {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    flex: 1;
  }
  .line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 8px;
    min-width: 0;
  }
  .prov {
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .roles {
    gap: 4px;
  }
  .role {
    font-size: var(--fs-xs);
    padding: 1px 6px;
    border-radius: var(--radius);
    background: var(--hover-bg);
    color: var(--text-dim);
  }
  .warn {
    font-size: var(--fs-xs);
    color: var(--warn);
  }
  .sep {
    border-top: 1px solid var(--border);
    margin: 4px 6px;
  }
  .msg {
    padding: 10px;
  }
  .err {
    color: var(--err);
  }
</style>
