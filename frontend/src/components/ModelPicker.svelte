<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { call, errorText } from '../lib/bridge'
  import { openSettings } from '../lib/settings.svelte'
  import { layer } from '../lib/layers'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  let query = $state('')
  let rows = $state<any[]>([])
  let recent = $state(0)
  let sel = $state(0)
  let error = $state('')
  let loading = $state(true)
  let input: HTMLInputElement
  let seq = 0
  /** the row whose roles all show, after its "+N roles" */
  let expanded = $state<string | null>(null)

  /** The roles a row holds: the one it is listed for and the default first, the rest after. */
  function rolesOf(row: any): { role: string; label?: string }[] {
    const rank = (r: { role: string }) => (r.role === row.role ? 0 : r.role === 'default' ? 1 : 2)
    return [...(row.roles ?? [])].sort((a, b) => rank(a) - rank(b))
  }

  async function load(q: string) {
    const mine = ++seq
    loading = true
    try {
      const r = (await call(tab.id, 'get_model_picker', { query: q, limit: 80 })) as any
      if (mine !== seq) return
      rows = r?.rows ?? []
      recent = q ? 0 : (r?.recent ?? 0)
      sel = 0
      error = ''
    } catch (e) {
      if (mine === seq) error = errorText(e)
    } finally {
      if (mine === seq) loading = false
    }
  }

  $effect(() => {
    void load(query)
  })
  $effect(() => {
    input?.focus()
  })

  async function pick(row: any) {
    const params: Record<string, any> = { provider: row.provider, modelId: row.id }
    if (row.role) params.role = row.role
    if (row.thinkingLevel) params.thinkingLevel = row.thinkingLevel
    await tab.command('set_model', params)
    onClose()
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      sel = Math.min(sel + 1, rows.length - 1)
      e.preventDefault()
    } else if (e.key === 'ArrowUp') {
      sel = Math.max(sel - 1, 0)
      e.preventDefault()
    } else if (e.key === 'Enter' && rows[sel]) {
      void pick(rows[sel])
      e.preventDefault()
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="picker" use:layer={{ close: onClose }}>
  <input bind:this={input} bind:value={query} onkeydown={key} placeholder={t('models.search')} />
  <div class="list">
    {#if error}
      <div class="msg err">{error}</div>
    {:else if !loading && rows.length === 0 && !query}
      <!-- No model at all: no provider is logged in. -->
      <div class="msg">
        <div class="faint">{t('models.noProvider')}</div>
        <button
          class="btn primary login"
          onclick={() => {
            onClose()
            openSettings('accounts')
          }}>{t('models.logIn')}</button
        >
      </div>
    {:else if !loading && rows.length === 0}
      <div class="msg faint">{t('models.none')}</div>
    {/if}
    {#each rows as row, i (row.provider + '/' + row.id + (row.role ?? ''))}
      {@const roles = rolesOf(row)}
      {@const key = row.provider + '/' + row.id + (row.role ?? '')}
      {@const shown = expanded === key ? roles : roles.slice(0, 2)}
      {#if recent > 0 && i === recent}<div class="sep"></div>{/if}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="row" class:sel={i === sel} role="option" aria-selected={i === sel} tabindex="-1" onmouseenter={() => (sel = i)} onclick={() => pick(row)}>
        <span class="check">{row.current ? '●' : ''}</span>
        <div class="txt">
          <!-- The model has its line: the roles never push it into the ellipsis. -->
          <div class="line">
            <span class="nm">{row.role ? `@${row.role}` : row.name || row.id}</span>
            <span class="prov faint mono">{row.provider}/{row.id}</span>
          </div>
          {#if roles.length || row.overContext}
            <div class="line roles">
              {#each shown as r (r.role)}<span class="role">{r.label || r.role}</span>{/each}
              {#if roles.length > shown.length}
                <button
                  class="more faint"
                  onclick={(e) => {
                    e.stopPropagation()
                    expanded = key
                  }}>{tn('models.moreRoles', roles.length - shown.length)}</button
                >
              {/if}
              {#if row.overContext}<span class="warn">{t('models.overContext')}</span>{/if}
            </div>
          {/if}
        </div>
      </div>
    {/each}
  </div>
  {#if tab.fast.supported || tab.fast.enabled}
    <!-- Fast is omp's: shown where the model allows it, or while on, so it can be turned off. -->
    <label class="fast">
      <span class="txt">
        <span class="nm">⚡ {t('models.fast')}</span>
        <span class="faint small">{t('models.fastHint')}</span>
      </span>
      <input type="checkbox" role="switch" checked={tab.fast.enabled} onchange={(e) => void tab.setFastMode((e.currentTarget as HTMLInputElement).checked)} />
    </label>
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .picker {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    width: 520px;
    max-width: calc(100vw - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
    overflow: hidden;
  }
  /* A setting, not a model: its own band under the list, a switch at its end. */
  .fast {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elev);
    cursor: pointer;
  }
  .fast:hover {
    background: var(--bg-hover);
  }
  .fast .txt {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .fast .small {
    font-size: var(--fs-xs);
  }
  .fast input {
    appearance: none;
    flex: none;
    position: relative;
    width: 30px;
    height: 17px;
    margin: 0;
    border-radius: 999px;
    background: var(--border);
    cursor: pointer;
    transition: background 0.15s;
  }
  .fast input::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: var(--text-dim);
    transition: transform 0.15s;
  }
  .fast input:checked {
    background: var(--accent);
  }
  .fast input:checked::after {
    transform: translateX(13px);
    background: var(--accent-ink, #fff);
  }
  .fast input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  input:not([type='checkbox']) {
    width: 100%;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: transparent;
    padding: 10px 12px;
    outline: none;
  }
  .list {
    max-height: 340px;
    overflow-y: auto;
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
  .more {
    font-size: var(--fs-xs);
    padding: 1px 4px;
    border-radius: var(--radius);
  }
  .more:hover {
    color: var(--text);
    background: var(--hover-bg);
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
  .login {
    margin-top: 8px;
  }
</style>
