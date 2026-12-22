<script lang="ts">
  // Provider usage and limits (/usage) for the account this tab's omp uses,
  // with the session's own tokens and cost from get_session_stats.
  import { onMount, tick, untrack } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { money, stamp, tokens } from '../lib/format'
  import { motion } from '../lib/motion.svelte'
  import { amountNote, byAccount, limitText, namedLimits, resetBlocked, resetGone, resetWhen, sameProvider, type ResetAccount, type ResetCredit, type UsageLimit } from '../lib/usage'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  const view = $derived(tab.usage.data)
  const report = $derived(view?.report)
  const providers = $derived(report?.kind === 'providers' ? report.providers : [])
  const limit = $derived(tab.usage.limit)
  const stats = $derived(tab.stats)
  /** listed accounts whose provider the report does not show by that name */
  const otherResets = $derived(view?.resets?.filter((r) => !providers.some((p) => p.name === r.provider)) ?? [])
  /** the target of the reset waiting for its confirmation */
  let confirming = $state<string | null>(null)
  let spending = $state(false)
  let body = $state<HTMLElement>()
  let focused = $state<string | null>(null)

  // omp gives usage only as /usage's text, read each time the panel opens.
  onMount(() => void tab.usage.load())

  // Opened for a provider (Settings > Accounts): its section scrolls into view once the report is in.
  $effect(() => {
    const want = tab.usage.focus
    if (!want || !providers.length) return
    const i = providers.findIndex((p) => sameProvider(p.name, want))
    tab.usage.focus = null
    if (i < 0) return
    focused = providers[i].name
    void tick().then(() => body?.querySelector(`[data-provider="${i}"]`)?.scrollIntoView({ block: 'start' }))
  })

  // omp's answer to a spent reset comes above everything, wherever the reset was: the panel goes
  // there once it is in. Reading usage again scrolls nothing.
  $effect(() => {
    if (spending && tab.usage.notice) body?.scrollTo({ top: 0, behavior: untrack(() => motion.reduced) ? 'auto' : 'smooth' })
  })

  function resetsOf(name: string): ResetAccount[] {
    return view?.resets?.filter((r) => r.provider === name) ?? []
  }

  async function spend(target: string) {
    confirming = null
    spending = true
    try {
      await tab.usage.spendReset(target)
    } finally {
      spending = false
    }
  }

  /** A saved reset by its title and id: two may share a title. */
  const resetName = (c: ResetCredit) => (c.title ? `“${c.title}” (${c.id})` : c.id)

  /** What a saved reset clears, how many are left and until when, as far as omp says. */
  function resetAbout(c: ResetCredit): string {
    const parts: string[] = []
    if (c.clears) parts.push(t('usage.clears', { limits: namedLimits(c.clears) }))
    if (c.left !== undefined) parts.push(t('usage.left', { n: c.left }))
    if (c.expires) {
      const ms = Date.parse(c.expires)
      parts.push(t('usage.expires', { when: Number.isNaN(ms) ? c.expires : stamp(ms) }))
    }
    return parts.join(' · ')
  }

  /** What a limit's bar does not say: when it resets, and an amount its percent does not give. */
  function meta(l: UsageLimit): string {
    const parts: string[] = []
    const r = l.reset
    if (r) parts.push(`${r.label === 'resets' ? t('usage.resetsIn', { left: r.left }) : `${r.label} ${t('usage.in', { left: r.left })}`} · ${resetWhen(r, view!.at)}`)
    const amount = amountNote(l)
    if (amount) parts.push(amount)
    return parts.join(' · ')
  }

  const level = (f: number | undefined) => (f === undefined ? '' : f >= 1 ? 'full' : f >= 0.8 ? 'high' : '')
</script>

<aside class="panel">
  <header>
    <span class="ttl">{t('usage.title')}</span>
    {#if report?.kind === 'providers' && report.age}<span class="faint small">{t('usage.fetched', { age: report.age })}</span>{/if}
    <span class="spacer"></span>
    <button class="btn ghost" disabled={tab.usage.loading || tab.blocked} onclick={() => void tab.usage.load()} title={t('usage.refresh')} aria-label={t('usage.refresh')}>
      {tab.usage.loading ? '…' : '↻'}
    </button>
    <button class="btn ghost" onclick={onClose} title={t('usage.close')} aria-label={t('usage.close')}>✕</button>
  </header>

  <div class="body" bind:this={body}>
    {#if limit}
      <div class="limit-state" role="status">{limitText(limit)}</div>
    {/if}
    {#if tab.usage.notice}
      <div class="notice selectable">
        <span>{tab.usage.notice}</span>
        <button class="x" onclick={() => (tab.usage.notice = '')} title={t('usage.dismiss')} aria-label={t('usage.dismiss')}>✕</button>
      </div>
    {/if}

    {#if !tab.usage.available()}
      <p class="faint pad">{t('usage.unavailable')}</p>
    {:else if !report}
      <p class="faint pad">{t('usage.loading')}</p>
    {:else if report.kind === 'raw'}
      <pre class="raw mono selectable">{report.raw}</pre>
    {:else if report.kind === 'local'}
      <p class="faint pad">{t('usage.noProviders')}</p>
    {:else}
      {#each providers as p, i (i)}
        <section class="provider" class:focused={focused === p.name} data-provider={i}>
          <h3>{p.name}</h3>
          {#if p.models.length}
            <!-- The models omp has usage data for: a long list, closed unless asked for. -->
            <details class="small">
              <summary class="faint">{tn('usage.models', p.models.length)}</summary>
              <ul class="model-list faint">
                {#each p.models as m (m)}<li class="mono">{m.slice(m.indexOf('/') + 1)}</li>{/each}
              </ul>
            </details>
          {/if}
          {#each p.notes as n, j (j)}<div class="faint small">{n}</div>{/each}
          {#each byAccount(p.limits) as g (g.account)}
            <div class="account" class:in-use={g.inUse}>
              <div class="account-head">
                <span class="ellipsis selectable" title={g.account}>{g.account}</span>
                {#if g.inUse}<span class="badge">{t('usage.inUse')}</span>{/if}
              </div>
              {#each g.limits as l, j (j)}
                <div class="limit">
                  <div class="row">
                    <span class="title">{l.title}</span>
                    {#if l.window}<span class="faint small">{l.window}</span>{/if}
                    <span class="spacer"></span>
                    {#if l.fraction !== undefined}<span class="pct {level(l.fraction)}">{Math.round(l.fraction * 100)}%</span>{/if}
                  </div>
                  {#if l.fraction !== undefined}
                    <div class="bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(l.fraction * 100)} aria-label={l.title}>
                      <span class="fill {level(l.fraction)}" style:width="{Math.min(1, l.fraction) * 100}%"></span>
                    </div>
                  {/if}
                  {#if meta(l)}<div class="faint small">{meta(l)}</div>{/if}
                  {#if l.models.length}
                    <ul class="models small">
                      {#each l.models as m (m.name)}<li><span class="ellipsis">{m.name}</span><span class="faint">{m.percent}%</span></li>{/each}
                    </ul>
                  {/if}
                  {#each l.notes as n, k (k)}<div class="faint small">{n}</div>{/each}
                </div>
              {/each}
            </div>
          {/each}
          {#each p.empty as a (a)}
            <div class="account">
              <div class="account-head"><span class="ellipsis selectable" title={a}>{a}</span></div>
              <div class="faint small">{t('usage.noLimits')}</div>
            </div>
          {/each}
          <!-- The listing names the accounts that can spend a reset; without it, the report's words. -->
          {#if resetsOf(p.name).length}
            <div class="subhead">{t('usage.savedResets')}</div>
            {#each resetsOf(p.name) as r (r.target)}{@render resetRow(r)}{/each}
          {:else}
            {#each p.resets as r, j (j)}
              <div class="resets small">
                <div>{r.account}: {r.text}</div>
                {#each r.details as d, k (k)}<div class="faint">{d}</div>{/each}
              </div>
            {/each}
          {/if}
        </section>
      {/each}
      {#if otherResets.length}
        <section class="provider">
          <h3>{t('usage.savedResets')}</h3>
          {#each otherResets as r (r.target)}{@render resetRow(r, true)}{/each}
        </section>
      {/if}
      {#each report.extra as line, i (i)}<div class="faint small pad-x">{line}</div>{/each}
    {/if}

    {#if stats}
      <section class="provider session">
        <h3>{t('usage.session')}</h3>
        <dl>
          <dt>{t('usage.input')}</dt><dd>{tokens(stats.tokens?.input)}</dd>
          <dt>{t('usage.output')}</dt><dd>{tokens(stats.tokens?.output)}</dd>
          <dt>{t('usage.cacheRead')}</dt><dd>{tokens(stats.tokens?.cacheRead)}</dd>
          <dt>{t('usage.cacheWrite')}</dt><dd>{tokens(stats.tokens?.cacheWrite)}</dd>
          <dt>{t('usage.total')}</dt><dd>{tokens(stats.tokens?.total)}</dd>
          {#if stats.premiumRequests}<dt>{t('usage.premium')}</dt><dd>{stats.premiumRequests}</dd>{/if}
          {#if stats.aiu}<dt>{t('usage.credits')}</dt><dd>{(stats.aiu.nano / 1e9).toFixed(4)}</dd>{/if}
          <dt>{t('usage.cost')}</dt><dd>{money(stats.cost)}</dd>
        </dl>
        {#if stats.tokensMissingCalls}<div class="faint small">{t('usage.missing', { n: stats.tokensMissingCalls })}</div>{/if}
      </section>
    {/if}
  </div>
</aside>

{#snippet resetRow(r: ResetAccount, provider = false)}
  {@const saved = r.credits.filter((c) => !resetGone(c))}
  <div class="reset-row small">
    <div class="row">
      <span class="ellipsis" title={r.label}>{r.label}</span>
      {#if provider}<span class="faint">{r.provider}</span>{/if}
      {#if r.active}<span class="badge">{t('usage.inUse')}</span>{/if}
      <span class="spacer"></span>
      {#if !r.credits.length && confirming !== r.target}
        <button class="btn" disabled={r.usable < 1 || spending || tab.blocked} onclick={() => (confirming = r.target)}>{t('usage.spend')}</button>
      {/if}
    </div>
    <!-- The account's summary repeats what its resets say; the account's own button is only for an omp that lists none. -->
    {#if !saved.length}<div class="faint">{r.detail}</div>{/if}
    {#if !r.credits.length && confirming === r.target}{@render confirm(r.target, t('usage.spendConfirm', { account: r.label }))}{/if}
    {#each saved as c, j (j)}
      {@const target = `${r.target}:${c.id}`}
      {@const why = resetBlocked(r, c)}
      <div class="credit">
        <div class="row">
          <span class="ellipsis" title={resetName(c)}>{c.title ?? c.id}</span>
          <span class="spacer"></span>
          {#if why || confirming !== target}
            <button class="btn" disabled={!!why || spending || tab.blocked} onclick={() => (confirming = target)} title={why ?? t('usage.spendOne', { reset: resetName(c) })} aria-label={t('usage.spendOne', { reset: resetName(c) })}>{t('usage.spendYes')}</button>
          {/if}
        </div>
        {#if resetAbout(c)}<div class="faint" title={c.clears && t('usage.clears', { limits: c.clears })}>{resetAbout(c)}</div>{/if}
        {#if why}
          <div class="faint">{why}</div>
        {:else if confirming === target}
          {@render confirm(target, t('usage.spendOneConfirm', { reset: resetName(c), account: r.label }), c.clears ? t('usage.spendClears', { limits: c.clears }) : t('usage.spendClearsUnknown'))}
        {/if}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet confirm(target: string, question: string, clears = '')}
  <div class="confirm">
    <span>{question}</span>
    {#if clears}<span>{clears}</span>{/if}
    <div class="row end">
      <button class="btn" onclick={() => (confirming = null)}>{t('usage.cancel')}</button>
      <button class="btn danger" disabled={spending || tab.blocked} onclick={() => void spend(target)}>{t('usage.spendYes')}</button>
    </div>
  </div>
{/snippet}

<style>
  .panel {
    width: clamp(300px, 27vw, 420px);
    flex: none;
    border-left: 1px solid var(--border-soft);
    background: var(--bg-elev);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 8px 0 14px;
    border-bottom: 1px solid var(--border-soft);
    flex: none;
  }
  .ttl {
    font-weight: 600;
  }
  .spacer {
    flex: 1;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 0 16px;
    font-size: var(--fs-sm);
  }
  .pad {
    padding: 10px 14px;
  }
  .pad-x {
    padding: 2px 14px;
  }
  .raw {
    margin: 8px 14px;
    white-space: pre-wrap;
    font-size: var(--fs-xs);
  }
  .limit-state,
  .notice {
    margin: 4px 14px 8px;
    padding: 6px 10px;
    border-radius: var(--radius);
    border: 1px solid color-mix(in srgb, var(--warn) 50%, transparent);
    background: color-mix(in srgb, var(--warn) 10%, transparent);
  }
  .notice {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    border-color: var(--border);
    background: var(--bg-elev2);
  }
  .notice span {
    flex: 1;
    min-width: 0;
    /* omp's answer may list the resets to choose from, one per line. */
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .x {
    color: var(--text-dim);
  }
  /* Provider, then account, then limit: each a step smaller and further in. */
  .provider {
    padding: 12px 14px 14px;
    border-bottom: 1px solid var(--border-soft);
    scroll-margin-top: 4px;
  }
  .provider.focused {
    background: color-mix(in srgb, var(--accent) 6%, transparent);
  }
  h3 {
    margin: 0 0 2px;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .account {
    margin-top: 12px;
    padding-left: 10px;
    border-left: 2px solid var(--border);
  }
  .account.in-use {
    border-left-color: var(--sel-mark);
  }
  .account-head {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .subhead {
    margin: 14px 0 2px;
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  .limit {
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .row.end {
    justify-content: flex-end;
  }
  .title {
    font-weight: 500;
  }
  .badge {
    flex: none;
    font-size: var(--fs-xs);
    padding: 0 6px;
    border-radius: 8px;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .pct {
    font-variant-numeric: tabular-nums;
  }
  .pct.high {
    color: var(--warn);
  }
  .pct.full {
    color: var(--err);
  }
  .bar {
    height: 6px;
    border-radius: 3px;
    background: var(--bg-elev2);
    border: 1px solid var(--border-soft);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--accent-2);
  }
  .fill.high {
    background: var(--warn);
  }
  .fill.full {
    background: var(--err);
  }
  .models {
    list-style: none;
    margin: 2px 0 0;
    padding: 0 0 0 8px;
    border-left: 1px solid var(--border-soft);
  }
  .models li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  summary {
    cursor: pointer;
    width: fit-content;
  }
  .model-list {
    list-style: none;
    margin: 2px 0 4px;
    padding: 0 0 0 12px;
    columns: 2;
  }
  .resets,
  .reset-row {
    margin: 6px 0;
  }
  .reset-row + .reset-row {
    margin-top: 14px;
  }
  .credit {
    margin-top: 8px;
    padding-left: 10px;
    overflow-wrap: anywhere;
  }
  .confirm {
    margin-top: 6px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  details {
    margin-bottom: 2px;
  }
  dl {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 2px 12px;
    margin: 4px 0;
  }
  dt {
    color: var(--text-dim);
  }
  dd {
    margin: 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .session {
    border-bottom: none;
  }
</style>
