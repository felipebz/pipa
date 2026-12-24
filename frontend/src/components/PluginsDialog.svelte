<script lang="ts">
  // omp's plugins: what is installed, the plugins of a marketplace, and the
  // marketplaces. Each action is an omp command and its answer shows as omp
  // said it. A plugin runs code here, so installing one says where it is from
  // first, and nothing is installed or added on its own.
  import { untrack } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import { installable, searchCatalog, type InstalledPlugin, type Marketplace, type PluginScope } from '../lib/plugins'
  import { catalogKey, installedKey, marketplaceKey } from '../lib/plugins.svelte'
  import OmpScreen from './OmpScreen.svelte'

  let { tab, home }: { tab: TabState; home: string } = $props()

  const plugins = $derived(tab.plugins)
  const folder = $derived(shortPath(tab.cwd, home))

  /** the plugin or marketplace whose removal waits for a yes, by key */
  let confirming = $state<string | null>(null)
  /** the plugin of the catalog about to be installed, by key, and where */
  let installing = $state<string | null>(null)
  let scope = $state<PluginScope>('user')
  let query = $state('')
  let source = $state('')

  const market = $derived(plugins.marketplaces?.marketplaces.find((m) => m.name === plugins.marketplace))
  const catalog = $derived(plugins.catalogs[plugins.marketplace])
  const found = $derived(catalog ? searchCatalog(catalog.plugins, query) : [])
  const noMarkets = $derived(!!plugins.marketplaces && !plugins.marketplaces.marketplaces.length && !plugins.marketplaces.other.length)

  const running = (key: string, action: string) => plugins.running?.key === key && plugins.running.action === action

  /** the scopes a plugin of the catalog is installed in */
  const scopesOf = (id: string): PluginScope[] => (plugins.installed?.plugins ?? []).flatMap((p) => (p.id === id && p.scope ? [p.scope] : []))

  function startInstall(key: string, id: string) {
    installing = key
    scope = scopesOf(id).includes('user') ? 'project' : 'user'
  }

  async function install(name: string, from: string) {
    if (await plugins.install(name, from, scope)) installing = null
  }

  async function remove(p: InstalledPlugin) {
    confirming = null
    await plugins.act('uninstall', p)
  }

  async function removeMarket(m: Marketplace) {
    confirming = null
    await plugins.manage('remove', m.name)
  }

  async function add() {
    if (!source.trim() || plugins.busy) return
    if (await plugins.add(source)) source = ''
  }

  /** The question opens under its row, maybe out of sight: it is brought in, and takes the focus of the button it replaced. */
  function reveal(node: HTMLElement) {
    untrack(() => node.querySelector<HTMLElement>('input:enabled')?.focus({ preventScroll: true }))
    node.scrollIntoView({ block: 'nearest' })
  }
</script>

{#snippet answer(key: string)}
  {const res = $derived(plugins.results[key])}
  {#if res}<div class="result"><pre class={['out', { err: !res.ok }]} role={res.ok ? 'status' : 'alert'}>{res.text}</pre></div>{/if}
{/snippet}

{#snippet raw(lines: string[])}
  {#if lines.length}
    <pre class="out other">{lines.join('\n')}</pre>
    <div class="faint small">{t('plugins.raw')}</div>
  {/if}
{/snippet}

{#snippet explain()}
  <div class="emptybox">
    <div>{t('plugins.noMarketplaces')}</div>
    <div class="faint small">{t('plugins.marketplaceHint')}</div>
  </div>
{/snippet}

{#snippet addForm()}
  <form
    class="add"
    onsubmit={(e) => {
      e.preventDefault()
      void add()
    }}
  >
    <label class="field">
      <span>{t('plugins.source')}</span>
      <input class="in mono" bind:value={source} placeholder={t('plugins.sourcePlaceholder')} autocomplete="off" spellcheck="false" />
    </label>
    <div class="faint small">{t('plugins.sourceHint')}</div>
    {#if plugins.added}<pre class={['out', { err: !plugins.added.ok }]} role={plugins.added.ok ? 'status' : 'alert'}>{plugins.added.text}</pre>{/if}
    <div class="actions">
      <button class="btn primary" type="submit" disabled={!source.trim() || plugins.busy}>{running(marketplaceKey(''), 'add') ? t('plugins.adding') : t('plugins.add')}</button>
    </div>
  </form>
{/snippet}

<OmpScreen {tab} {home} screen={plugins} title={t('plugins.title')} note={t('plugins.applyNote')} refresh={() => void plugins.load()}>
  <div class="views" role="group" aria-label={t('plugins.title')}>
    {#each ['installed', 'catalog', 'marketplaces'] as const as v (v)}
      <button class="view" aria-pressed={plugins.view === v} onclick={() => ((confirming = null), (installing = null), plugins.go(v))}>{t(`plugins.view.${v}`)}</button>
    {/each}
  </div>

  {#if plugins.view === 'installed'}
    <div class="body">
      {#if plugins.unread}
        <div class="pad">
          <div class="msg">{t('plugins.unread')}</div>
          <pre class="out err" role="alert">{plugins.unread}</pre>
        </div>
      {:else if !plugins.installed}
        <div class="faint pad" role="status">{t('plugins.loading')}</div>
      {:else}
        {#if !plugins.installed.plugins.length && !plugins.installed.other.length}
          <div class="emptybox">
            <div>{t('plugins.empty')}</div>
            <div class="faint small">{t('plugins.emptyHint')}</div>
            <button class="btn primary" onclick={() => plugins.go('catalog')}>{t('plugins.openCatalog')}</button>
          </div>
        {/if}
        {#each plugins.installed.plugins as p}
          {const key = $derived(installedKey(p))}
          {const where = $derived(t(`plugins.scope.${p.scope ?? 'npm'}`))}
          <div class={['row', { off: !p.enabled }]}>
            <input
              type="checkbox"
              role="switch"
              class="sw"
              checked={p.enabled}
              disabled={plugins.busy}
              aria-label={t('plugins.switch', { name: p.name, scope: where })}
              onchange={(e) => {
                // It shows what omp has: a refusal leaves it where it was.
                e.currentTarget.checked = p.enabled
                void plugins.toggle(p)
              }}
            />
            <div class="main">
              <div class="line1">
                <span class="nm">{p.name}</span>
                {#if p.version}<span class="tag mono">{p.version}</span>{/if}
                <span class="tag" title={p.scope === 'project' ? tab.cwd : ''}>{where}</span>
              </div>
              {#if p.marketplace}<div class="where faint">{t('plugins.from', { marketplace: p.marketplace })}</div>{/if}
              {#if p.description}<div class="desc" title={p.description}>{p.description}</div>{/if}
              {#if p.shadowed}<div class="faint small">{t('plugins.shadowed')}</div>{/if}
            </div>
            {#if p.scope}
              <div class="acts">
                {#if confirming === key}
                  <span class="ask">{t('plugins.removeAsk', { name: `${p.name} (${where})` })}</span>
                  <button class="btn danger" disabled={plugins.busy} onclick={() => void remove(p)}>{t('plugins.remove')}</button>
                  <button class="btn" onclick={() => (confirming = null)}>{t('plugins.cancel')}</button>
                {:else}
                  <button class="btn" disabled={plugins.busy} title={t('plugins.upgradeHint')} onclick={() => void plugins.act('upgrade', p)}>{running(key, 'upgrade') ? t('plugins.upgrading') : t('plugins.upgrade')}</button>
                  <button class="btn ghost danger" disabled={plugins.busy} onclick={() => (confirming = key)}>{running(key, 'uninstall') ? t('plugins.removing') : t('plugins.remove')}</button>
                {/if}
              </div>
            {/if}
            {@render answer(key)}
          </div>
        {/each}
        {@render raw(plugins.installed.other)}
      {/if}
    </div>
  {:else if plugins.view === 'catalog'}
    {#if noMarkets}
      <div class="body">
        {@render explain()}
        {@render addForm()}
      </div>
    {:else if !plugins.marketplaces}
      <div class="body"><div class="faint pad" role="status">{t('plugins.loading')}</div></div>
    {:else}
      {#if plugins.marketplaces.marketplaces.length}
        <div class="bar">
          <select class="in" aria-label={t('plugins.marketplace')} value={plugins.marketplace} onchange={(e) => ((installing = null), void plugins.browse(e.currentTarget.value))}>
            {#each plugins.marketplaces.marketplaces as m (m.name)}<option value={m.name}>{m.name}</option>{/each}
          </select>
          <input class="in" type="search" bind:value={query} placeholder={t('plugins.search')} aria-label={t('plugins.search')} autocomplete="off" spellcheck="false" />
        </div>
      {/if}
      <div class="body">
        {@render raw(plugins.marketplaces.other)}
        {#if market}
          {#if !catalog}
            <div class="faint pad" role="status">{t('plugins.loading')}</div>
          {:else}
            {#if !found.length && !catalog.other.length}
              <div class="faint pad" role="status">{t(catalog.plugins.length ? 'plugins.noMatch' : 'plugins.catalogEmpty')}</div>
            {/if}
            {#each found as p}
              {const key = $derived(catalogKey(p.name, market.name))}
              {const has = $derived(scopesOf(`${p.name}@${market.name}`))}
              <div class="row">
                <div class="main">
                  <div class="line1">
                    <span class="nm">{p.name}</span>
                    {#if p.version}<span class="tag mono">{p.version}</span>{/if}
                    {#each has as s (s)}<span class="tag">{t('plugins.installedIn', { scope: t(`plugins.scope.${s}`) })}</span>{/each}
                  </div>
                  {#if p.description}<div class={['desc', { full: installing === key }]} title={p.description}>{p.description}</div>{/if}
                  {#if !installable(p.name)}<div class="faint small">{t('plugins.nameInvalid')}</div>{/if}
                </div>
                {#if installing !== key && has.length < 2 && installable(p.name)}
                  <div class="acts">
                    <button class="btn" disabled={plugins.busy} onclick={() => startInstall(key, `${p.name}@${market.name}`)}>{t('plugins.install')}</button>
                  </div>
                {/if}
                {#if installing === key}
                  <div class="edit" {@attach reveal}>
                    <fieldset class="field">
                      <legend>{t('plugins.where')}</legend>
                      <div class="radios col">
                        <label><input type="radio" name="plugin-scope" value="user" disabled={has.includes('user')} bind:group={scope} />{t('plugins.whereUser')}{has.includes('user') ? ` ${t('plugins.already')}` : ''}</label>
                        <label><input type="radio" name="plugin-scope" value="project" disabled={has.includes('project')} bind:group={scope} />{t('plugins.whereProject', { folder })}{has.includes('project') ? ` ${t('plugins.already')}` : ''}</label>
                      </div>
                    </fieldset>
                    <div class="warning">{t('plugins.warning', { marketplace: market.name, source: shortPath(market.source, home) })}</div>
                    <div class="actions">
                      <button class="btn" onclick={() => (installing = null)}>{t('plugins.cancel')}</button>
                      <button class="btn primary" disabled={plugins.busy} onclick={() => void install(p.name, market.name)}>{running(key, 'install') ? t('plugins.installing') : t('plugins.install')}</button>
                    </div>
                  </div>
                {/if}
                {@render answer(key)}
              </div>
            {/each}
            {@render raw(catalog.other)}
          {/if}
        {/if}
      </div>
    {/if}
  {:else}
    <div class="body">
      {#if !plugins.marketplaces}
        <div class="faint pad" role="status">{t('plugins.loading')}</div>
      {:else}
        {#if noMarkets}{@render explain()}{/if}
        {#each plugins.marketplaces.marketplaces as m (m.name)}
          {const key = $derived(marketplaceKey(m.name))}
          <div class="row">
            <div class="main">
              <div class="line1"><span class="nm">{m.name}</span></div>
              <div class="where faint mono ellipsis" title={m.source}>{shortPath(m.source, home)}</div>
            </div>
            <div class="acts">
              {#if confirming === key}
                <span class="ask">{t('plugins.removeMarketplaceAsk', { name: m.name })}</span>
                <button class="btn danger" disabled={plugins.busy} onclick={() => void removeMarket(m)}>{t('plugins.remove')}</button>
                <button class="btn" onclick={() => (confirming = null)}>{t('plugins.cancel')}</button>
              {:else}
                <button class="btn" disabled={plugins.busy} title={t('plugins.updateHint')} onclick={() => void plugins.manage('update', m.name)}>{running(key, 'update') ? t('plugins.updating') : t('plugins.update')}</button>
                <button class="btn ghost danger" disabled={plugins.busy} onclick={() => (confirming = key)}>{running(key, 'remove') ? t('plugins.removing') : t('plugins.remove')}</button>
              {/if}
            </div>
            {@render answer(key)}
          </div>
        {/each}
        {@render raw(plugins.marketplaces.other)}
        {@render addForm()}
      {/if}
    </div>
  {/if}
</OmpScreen>

<style>
  .views {
    display: flex;
    gap: 4px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border);
  }
  .view {
    padding: 7px 8px;
    font-size: var(--fs-sm);
    color: var(--text-dim);
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
  }
  .view:hover {
    color: var(--text);
  }
  .view[aria-pressed='true'] {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .bar {
    display: flex;
    gap: 8px;
    padding: 10px 14px 6px;
  }
  .bar select {
    flex: 0 1 200px;
    min-width: 0;
  }
  .bar input {
    flex: 1;
    min-width: 0;
  }
  .desc {
    font-size: var(--fs-sm);
    color: var(--text-dim);
    white-space: pre-line;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  .desc.full {
    display: block;
  }
  .warning {
    font-size: var(--fs-sm);
    color: var(--warn);
    overflow-wrap: anywhere;
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 12px;
  }
  /* No switch before the text here: what opens under a row starts with it. */
  .row:not(:has(> :global(.sw))) > .edit,
  .row:not(:has(> :global(.sw))) > .result {
    padding-left: 0;
  }
</style>
