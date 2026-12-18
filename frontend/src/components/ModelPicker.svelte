<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { call, errorText } from '../lib/bridge'
  import { openSettings } from '../lib/settings.svelte'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  let query = $state('')
  let rows = $state<any[]>([])
  let recent = $state(0)
  let sel = $state(0)
  let error = $state('')
  let loading = $state(true)
  let input: HTMLInputElement
  let seq = 0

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
    } else if (e.key === 'Escape') {
      onClose()
      e.preventDefault()
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="picker">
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
      {#if recent > 0 && i === recent}<div class="sep"></div>{/if}
      <button class="row" class:sel={i === sel} onmouseenter={() => (sel = i)} onclick={() => pick(row)}>
        <span class="check">{row.current ? '●' : ''}</span>
        <span class="nm ellipsis">{row.role ? `@${row.role}` : row.name || row.id}</span>
        <span class="prov faint mono ellipsis">{row.provider}/{row.id}</span>
        {#each row.roles ?? [] as r (r.role)}
          <span class="role">{r.label || r.role}</span>
        {/each}
        {#if row.overContext}<span class="warn">{t('models.overContext')}</span>{/if}
      </button>
    {/each}
  </div>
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
  input {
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
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    border-radius: var(--radius);
    text-align: left;
  }
  .row.sel {
    background: var(--bg-active);
  }
  .check {
    width: 10px;
    color: var(--accent);
    font-size: 9px;
  }
  .nm {
    flex: none;
    max-width: 45%;
  }
  .prov {
    flex: 1;
    min-width: 0;
    font-size: var(--fs-xs);
  }
  .role {
    font-size: var(--fs-xs);
    padding: 1px 6px;
    border-radius: var(--radius);
    background: var(--accent-soft);
    color: var(--accent);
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
