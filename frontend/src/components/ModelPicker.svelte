<script lang="ts">
  import { onMount } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { call, errorText } from '../lib/bridge'
  import { openSettings } from '../lib/settings.svelte'
  import { layer } from '../lib/layers'
  import { lacksModel } from '../lib/advisor'
  import { statusLabel } from '../lib/advisor.svelte'
  import { money } from '../lib/format'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  let query = $state('')
  /** whose model a pick sets: the conversation's, or the advisor's (the role omp has no command for) */
  let target = $state<'chat' | 'advisor'>('chat')
  const advisor = $derived(tab.advisor.overview)

  // What the advisors have cost, read once as the picker opens.
  onMount(() => void tab.advisor.loadCost())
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
    if (target === 'advisor') {
      // Kept open on a refusal (omp's answer is a toast), to pick another.
      if (await tab.advisor.chooseModel(`${row.provider}/${row.id}`)) onClose()
      return
    }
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
  {#if target === 'advisor'}
    <div class="pick-head">
      <button class="link" onclick={() => (target = 'chat')}>‹ {t('advisor.pickBack')}</button>
      <span class="nm">{t('advisor.pickTitle')}</span>
    </div>
  {/if}
  <input bind:this={input} bind:value={query} onkeydown={key} placeholder={target === 'advisor' ? t('advisor.pickSearch') : t('models.search')} />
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
        <span class="check">{row.current && target === 'chat' ? '●' : ''}</span>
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
  {#if target === 'chat' && (tab.fast.supported || tab.fast.enabled)}
    <!-- Fast is omp's: shown where the model allows it, or while on, so it can be turned off. -->
    <label class="band fast">
      <span class="txt">
        <span class="nm">⚡ {t('models.fast')}</span>
        <span class="faint small">{t('models.fastHint')}</span>
      </span>
      <input type="checkbox" role="switch" checked={tab.fast.enabled} onchange={(e) => void tab.setFastMode((e.currentTarget as HTMLInputElement).checked)} />
    </label>
  {/if}
  {#if target === 'chat' && (tab.slow.supported || tab.slow.enabled)}
    <!-- Slow is omp's too: a flex tier (this session) or a low priority on a subscription (every session). -->
    <label class="band slow">
      <span class="txt">
        <span class="nm">{t('models.slow')}</span>
        <span class="faint small">{t(tab.slow.scope === 'global' ? 'models.slowHintLowPriority' : 'models.slowHintFlex')}{tab.slow.scope === 'global' ? ` ${t('models.slowGlobal')}` : ''}</span>
      </span>
      <input type="checkbox" role="switch" checked={tab.slow.enabled} onchange={(e) => void tab.setSlowMode((e.currentTarget as HTMLInputElement).checked)} />
    </label>
  {/if}
  {#if target === 'chat' && advisor.supported}
    <!-- The advisor is omp's too: on or off by /advisor, then each advisor with its model and how it stands. -->
    <div class="advisor">
      <label class="band">
        <span class="txt">
          <span class="nm">{t('advisor.title')}</span>
          <span class="faint small">{t('advisor.hint')}</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={advisor.enabled}
          disabled={!tab.advisor.available || tab.advisor.busy}
          onchange={async (e) => {
            const box = e.currentTarget as HTMLInputElement
            await tab.advisor.setEnabled(box.checked)
            box.checked = tab.advisor.overview.enabled
          }}
        />
      </label>
      {#if advisor.enabled}
        <div class="roster">
          {#each advisor.advisors as a (a.name)}
            <div class="adv-line">
              <span class="dot {a.status}" aria-hidden="true">●</span>
              <span class="nm">{a.name}</span>
              {#if a.model}<span class="faint mono small">{a.model}</span>{/if}
              <span class="st {a.status}">{statusLabel(a.status)}</span>
            </div>
          {/each}
          {#if lacksModel(advisor)}
            <div class="adv-line nomodel">
              <span class="warn">{t('advisor.noModel')}</span>
              <button class="btn" disabled={tab.advisor.busy} onclick={() => ((target = 'advisor'), (query = ''))}>{t('advisor.chooseModel')}</button>
            </div>
          {/if}
          {#if tab.advisor.cost != null}<div class="faint small">{t('advisor.cost', { cost: money(tab.advisor.cost) })}</div>{/if}
        </div>
      {/if}
    </div>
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
  .band {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elev);
    cursor: pointer;
  }
  .band:hover {
    background: var(--bg-hover);
  }
  .band .txt {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .band .small {
    font-size: var(--fs-xs);
  }
  .band input {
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
  .band input::after {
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
  .band input:checked {
    background: var(--accent);
  }
  .band input:checked::after {
    transform: translateX(13px);
    background: var(--accent-ink, #fff);
  }
  .band input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .band input:disabled {
    opacity: 0.5;
    cursor: default;
  }
  /* Each advisor under its switch: a dot the colour of how it stands, its model, and its status. */
  .roster {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 0 14px 10px;
    background: var(--bg-elev);
    font-size: var(--fs-sm);
  }
  .adv-line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 8px;
  }
  .adv-line .dot {
    font-size: calc(8px * var(--ui-scale));
    color: var(--text-faint);
  }
  .adv-line .dot.running {
    color: var(--ok, #4ade80);
  }
  .adv-line .dot.error,
  .adv-line .dot.quota_exhausted,
  .adv-line .dot.no_model {
    color: var(--warn);
  }
  .adv-line .st {
    margin-left: auto;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .adv-line .st.error,
  .adv-line .st.quota_exhausted,
  .adv-line .st.no_model {
    color: var(--warn);
  }
  .nomodel {
    align-items: center;
    justify-content: space-between;
  }
  .pick-head {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 8px 12px 0;
    font-size: var(--fs-sm);
  }
  .pick-head .link {
    color: var(--text-dim);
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
