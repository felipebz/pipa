<script lang="ts">
  // The MCP servers of a tab: omp's /mcp commands with a screen over them.
  // The list is what /mcp list prints, each action a command, each answer shown
  // as omp said it. The project scope is the tab's folder, so it is named here.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import { addProblem, nameable, reauthable, type McpAdd, type McpServer } from '../lib/mcp'
  import Modal from './Modal.svelte'

  let { tab, home }: { tab: TabState; home: string } = $props()

  const mcp = $derived(tab.mcp)
  const folder = $derived(shortPath(tab.cwd, home))

  /** the server whose removal waits for a yes */
  let confirming = $state<string | null>(null)
  let adding = $state(false)
  let touched = $state(false)
  let form = $state<McpAdd>({ name: '', transport: 'stdio', command: '', url: '', token: '', scope: 'user' })

  const problem = $derived(addProblem(form))
  const empty = $derived(!!mcp.list && !mcp.list.servers.length && !mcp.list.other.length)

  const running = (s: McpServer, action: string) => mcp.running?.name === s.name && mcp.running.action === action

  async function remove(s: McpServer) {
    confirming = null
    await mcp.act('remove', s)
  }

  async function submit() {
    touched = true
    if (problem || mcp.busy) return
    if (await mcp.add(form)) {
      adding = false
      touched = false
      form = { ...form, name: '', command: '', url: '', token: '' }
    }
  }

  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault()
      void submit()
    }
  }
</script>

<Modal onClose={() => mcp.hide()} place="top" labelledby="mcp-title">
  <div class="box">
    <div class="head">
      <div class="titles">
        <div class="title" id="mcp-title">{t('mcp.title')}</div>
        <div class="folder faint mono ellipsis" title={tab.cwd}>{folder}</div>
      </div>
      {#if !adding}
        {#if !empty}<button class="btn" disabled={mcp.busy} onclick={() => ((adding = true), (touched = false), (mcp.added = null))}>{t('mcp.add')}</button>{/if}
        <button class="btn ghost" disabled={mcp.loading} onclick={() => void mcp.load()} title={t('mcp.refresh')} aria-label={t('mcp.refresh')}>↻</button>
      {/if}
      <button class="btn ghost" onclick={() => mcp.hide()} title={t('mcp.close')} aria-label={t('mcp.close')} data-autofocus>✕</button>
    </div>

    {#if mcp.changed && !adding}
      <div class="apply" role="status">
        <span>{t('mcp.applyNote')}</span>
        <button class="btn" onclick={() => mcp.applyNow()}>{t('mcp.applyNow')}</button>
      </div>
    {/if}

    {#if adding}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="form" onkeydown={keys}>
        <label class="field">
          <span>{t('mcp.form.name')}</span>
          <input class="in mono" bind:value={form.name} oninput={() => (touched = true)} autocomplete="off" spellcheck="false" />
        </label>
        <fieldset class="field">
          <legend>{t('mcp.form.transport')}</legend>
          <div class="radios">
            {#each ['stdio', 'http', 'sse'] as const as tr (tr)}
              <label><input type="radio" name="mcp-transport" value={tr} bind:group={form.transport} />{t(`mcp.form.${tr}`)}</label>
            {/each}
          </div>
        </fieldset>
        {#if form.transport === 'stdio'}
          <label class="field">
            <span>{t('mcp.form.command')}</span>
            <input class="in mono" bind:value={form.command} oninput={() => (touched = true)} placeholder={'npx -y @modelcontextprotocol/server-filesystem .'} autocomplete="off" spellcheck="false" />
            <span class="faint small">{t('mcp.form.commandHint')}</span>
          </label>
        {:else}
          <label class="field">
            <span>{t('mcp.form.url')}</span>
            <input class="in mono" bind:value={form.url} oninput={() => (touched = true)} placeholder={'https://example.com/mcp'} autocomplete="off" spellcheck="false" />
          </label>
          <label class="field">
            <span>{t('mcp.form.token')}</span>
            <input class="in mono" type="password" bind:value={form.token} oninput={() => (touched = true)} autocomplete="off" />
            <span class="faint small">{t('mcp.form.tokenHint')}</span>
          </label>
        {/if}
        <fieldset class="field">
          <legend>{t('mcp.form.scope')}</legend>
          <div class="radios col">
            <label><input type="radio" name="mcp-scope" value="user" bind:group={form.scope} />{t('mcp.form.scopeUser')}</label>
            <label><input type="radio" name="mcp-scope" value="project" bind:group={form.scope} />{t('mcp.form.scopeProject', { folder })}</label>
          </div>
        </fieldset>
        {#if touched && problem}<div class="msg err" role="alert">{t(`mcp.error.${problem}`)}</div>{/if}
        {#if mcp.added && !mcp.added.ok}<pre class="out err" role="alert">{mcp.added.text}</pre>{/if}
        <div class="actions">
          <button class="btn" onclick={() => (adding = false)}>{t('mcp.back')}</button>
          <button class="btn primary" disabled={!!problem || mcp.busy} onclick={() => void submit()}>{t('mcp.form.submit')}</button>
        </div>
      </div>
    {:else}
      <div class="body">
        {#if !mcp.list}
          <div class="faint pad" role="status">{t('mcp.loading')}</div>
        {:else}
          {#if empty}
            <div class="emptybox">
              <div>{t('mcp.empty')}</div>
              <div class="faint small">{t('mcp.emptyHint')}</div>
              <button class="btn primary" onclick={() => ((adding = true), (touched = false))}>{t('mcp.add')}</button>
            </div>
          {/if}
          {#each mcp.list.servers as s (s.name)}
            {@const res = mcp.results[s.name]}
            {@const named = nameable(s.name)}
            <div class="row" class:off={!s.enabled}>
              <input
                type="checkbox"
                role="switch"
                class="sw"
                checked={s.enabled}
                disabled={mcp.busy || !named}
                aria-label={t('mcp.switch', { name: s.name })}
                onchange={() => void mcp.toggle(s)}
              />
              <div class="main">
                <div class="line1">
                  <span class="nm">{s.name}</span>
                  <span class="tag mono">{s.type}</span>
                  <span class="tag" title={s.scope === 'project' ? tab.cwd : ''}>{t(`mcp.scope.${s.scope}`)}</span>
                </div>
                <div class="where faint mono ellipsis" title={s.where}>{s.where}</div>
                {#if !named}<div class="faint small">{t('mcp.nameSpace')}</div>{/if}
                {#if res}<pre class="out" class:err={!res.ok}>{res.text}</pre>{/if}
              </div>
              <div class="acts">
                {#if confirming === s.name}
                  <span class="ask">{t('mcp.removeAsk', { name: s.name })}</span>
                  <button class="btn danger" disabled={mcp.busy} onclick={() => void remove(s)}>{t('mcp.remove')}</button>
                  <button class="btn" onclick={() => (confirming = null)}>{t('mcp.cancel')}</button>
                {:else}
                  <button class="btn" disabled={mcp.busy || !named} onclick={() => void mcp.act('test', s)}>{running(s, 'test') ? t('mcp.testing') : t('mcp.test')}</button>
                  {#if reauthable(s)}
                    <button class="btn" disabled={mcp.busy} title={t('mcp.reauthHint')} onclick={() => void mcp.act('reauth', s)}>{running(s, 'reauth') ? t('mcp.reauthorizing') : t('mcp.reauth')}</button>
                  {/if}
                  <button class="btn ghost danger" disabled={mcp.busy || !named} onclick={() => (confirming = s.name)}>{t('mcp.remove')}</button>
                {/if}
              </div>
            </div>
          {/each}
          {#if mcp.list.other.length}
            <pre class="out other">{mcp.list.other.join('\n')}</pre>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</Modal>

<style>
  .box {
    width: 640px;
    max-width: calc(100% - 40px);
    max-height: 70vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--border);
  }
  .titles {
    flex: 1;
    min-width: 0;
  }
  .title {
    font-weight: 600;
  }
  .folder {
    font-size: var(--fs-xs);
  }
  .apply {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
    background: var(--bg-elev);
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
    color: var(--text-dim);
  }
  .apply span {
    flex: 1;
  }
  .body,
  .form {
    overflow-y: auto;
    padding: 6px 14px 14px;
  }
  .pad {
    padding: 14px 0;
  }
  .emptybox {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 16px 0 6px;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .row.off .nm {
    color: var(--text-dim);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .line1 {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .nm {
    font-weight: 600;
  }
  .tag {
    font-size: var(--fs-xs);
    color: var(--text-dim);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 5px;
  }
  .where {
    font-size: var(--fs-xs);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: flex-end;
    max-width: 55%;
  }
  .ask {
    font-size: var(--fs-sm);
    color: var(--text-dim);
  }
  .out {
    margin: 4px 0 0;
    padding: 6px 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font: var(--fs-xs) var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 180px;
    overflow-y: auto;
    user-select: text;
  }
  .out.err,
  .msg.err {
    color: var(--err);
  }
  .out.other {
    margin-top: 10px;
  }
  .sw {
    appearance: none;
    flex: none;
    position: relative;
    width: 30px;
    height: 17px;
    margin: 3px 0 0;
    border-radius: 999px;
    background: var(--border);
    cursor: pointer;
    transition: background 0.15s;
  }
  .sw::after {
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
  .sw:checked {
    background: var(--accent);
  }
  .sw:checked::after {
    transform: translateX(13px);
    background: var(--accent-ink, #fff);
  }
  .sw:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .sw:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 12px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border: 0;
    padding: 0;
    margin: 0;
    font-size: var(--fs-sm);
  }
  .field legend {
    padding: 0;
    margin-bottom: 4px;
  }
  .in {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    padding: 5px 8px;
  }
  .in:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
  .radios {
    display: flex;
    gap: 16px;
  }
  .radios.col {
    flex-direction: column;
    gap: 4px;
  }
  .radios label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .msg {
    font-size: var(--fs-sm);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
