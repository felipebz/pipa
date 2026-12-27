<script lang="ts">
  // The MCP servers of a tab: omp's /mcp commands with a screen over them.
  // The list is what /mcp list prints, each action a command, each answer shown
  // as omp said it. The project scope is the tab's folder, so it is named here.
  import { tick } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import { focusOnMount } from '../lib/focus'
  import { layer } from '../lib/layers'
  import { addProblem, parseMcpTools, emptyOAuth, nameable, needsLogin, oauthEmpty, oauthOf, oauthProblem, pairField, pairsOf, pairsProblem, reauthable, rowsOf, type McpAdd, type McpServer, type OAuthForm, type PairRow } from '../lib/mcp'
  import OmpScreen from './OmpScreen.svelte'
  import McpPairs from './McpPairs.svelte'
  import McpOAuth from './McpOAuth.svelte'
  import McpTools from './McpTools.svelte'

  let { tab, home }: { tab: TabState; home: string } = $props()

  const mcp = $derived(tab.mcp)
  const folder = $derived(shortPath(tab.cwd, home))

  /** the server whose removal waits for a yes */
  let confirming = $state<string | null>(null)
  let adding = $state(false)
  let touched = $state(false)
  let form = $state<McpAdd>({ name: '', transport: 'stdio', command: '', url: '', token: '', scope: 'user', env: [], headers: [], oauth: emptyOAuth() })
  /** the server whose environment or headers are being edited, and what the edit holds */
  let editing = $state<string | null>(null)
  let editRows = $state<PairRow[]>([])
  /** the oauth client of an http or sse server being edited, and what it was */
  let editOAuth = $state<OAuthForm | null>(null)
  let editOAuthWas = ''
  /** the pairs the file had */
  let editPairsWas = ''
  /** leaving the edit waits for a yes, as its changes would go: what is done then */
  let leaving = $state.raw<(() => void) | null>(null)
  let addButton = $state<HTMLButtonElement>()
  /** the server whose oauth client was just changed: it may need to sign in again */
  let oauthChanged = $state<string | null>(null)
  let editLoading = $state(false)
  let editError = $state('')
  /** the file could not be read: there is nothing to edit */
  let editUnread = $state(false)
  const editProblem = $derived(
    editing ? (pairsProblem(editRows, pairField(mcp.list?.servers.find((x) => x.name === editing)?.type ?? '')) ?? (editOAuth ? oauthProblem(editOAuth) : null)) : null,
  )

  const problem = $derived(addProblem(form))
  const empty = $derived(!!mcp.list && !mcp.list.servers.length && !mcp.list.other.length)

  const running = (s: McpServer, action: string) => mcp.running?.name === s.name && mcp.running.action === action

  function openForm() {
    adding = true
    touched = false
    mcp.added = null
  }

  /** Back to the list; what was typed stays in the form. */
  function closeForm() {
    adding = false
    void tick().then(() => addButton?.focus())
  }

  /** The edit has changes the file does not. */
  function unsaved(): boolean {
    if (editLoading || editUnread || !mcp.list?.servers.some((s) => s.name === editing)) return false
    return JSON.stringify(pairsOf(editRows)) !== editPairsWas || (!!editOAuth && JSON.stringify(oauthOf(editOAuth)) !== editOAuthWas)
  }

  /** Does what ends the edit, once the user agrees to lose its changes, if any. */
  function leaveEdit(then: () => void) {
    if (!unsaved()) return then()
    // Under the add form the edit is not on screen, and the question goes with it.
    adding = false
    leaving = then
  }

  function closeEdit() {
    leaving = null
    editing = null
  }

  /** The question is a layer: Esc goes on editing. It starts on that button, so Enter discards nothing. */
  function question(el: HTMLElement) {
    const off = layer(() => (leaving = null))(el)
    el.querySelector('button')!.focus()
    return off
  }

  async function edit(s: McpServer) {
    leaving = null
    confirming = null
    editing = s.name
    editRows = []
    editOAuth = null
    editError = ''
    editUnread = false
    editLoading = true
    const r = await mcp.readEdit(s)
    if (editing !== s.name) return
    editLoading = false
    if ('error' in r) (editError = r.error), (editUnread = true)
    else {
      editRows = rowsOf(r.pairs)
      editPairsWas = JSON.stringify(pairsOf(editRows))
      editOAuth = r.oauth
      editOAuthWas = r.oauth ? JSON.stringify(oauthOf(r.oauth)) : ''
    }
  }

  async function saveEdit(s: McpServer) {
    const r = await mcp.saveEdit(s, editRows, editOAuth)
    if (!('saved' in r)) {
      editError = r.error
      return
    }
    // A server that was already signed in has a credential made for the old client.
    if (editOAuth && JSON.stringify(oauthOf(editOAuth)) !== editOAuthWas && !oauthEmpty(editOAuth)) oauthChanged = s.name
    closeEdit()
  }

  async function remove(s: McpServer) {
    confirming = null
    await mcp.act('remove', s)
  }

  async function submit() {
    touched = true
    if (problem || mcp.busy) return
    if (await mcp.add(form)) {
      closeForm()
      touched = false
      form = { ...form, name: '', command: '', url: '', token: '', env: [], headers: [], oauth: emptyOAuth() }
    }
  }

  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault()
      void submit()
    }
  }
</script>

<OmpScreen {tab} {home} screen={mcp} title={t('mcp.title')} note={t('mcp.applyNote')} form={adding} refresh={() => void mcp.load()} leave={leaveEdit}>
  {#snippet buttons()}
    {#if !empty}<button class="btn" bind:this={addButton} disabled={mcp.busy} onclick={openForm}>{t('mcp.add')}</button>{/if}
  {/snippet}

  {#if adding}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="form" onkeydown={keys} {@attach layer(closeForm)}>
      <label class="field">
        <span>{t('mcp.form.name')}</span>
        <input class="in mono" {@attach focusOnMount} bind:value={form.name} oninput={() => (touched = true)} autocomplete="off" spellcheck="false" />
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
      <McpPairs bind:rows={form[form.transport === 'stdio' ? 'env' : 'headers']} field={form.transport === 'stdio' ? 'env' : 'headers'} />
      {#if form.transport !== 'stdio'}
        <details class="sect">
          <summary>{t('mcp.oauth')}</summary>
          <div class="faint small">{t('mcp.oauthHint')}</div>
          <McpOAuth bind:oauth={form.oauth} />
        </details>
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
        <button class="btn" onclick={closeForm}>{t('mcp.back')}</button>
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
            <button class="btn primary" bind:this={addButton} onclick={openForm}>{t('mcp.add')}</button>
          </div>
        {/if}
        {#each mcp.list.servers as s (s.name)}
          {const res = $derived(mcp.results[s.name])}
          {const named = $derived(nameable(s.name))}
          <div class={['row', { off: !s.enabled }]}>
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
              {#if oauthChanged === s.name && reauthable(s)}<div class="note" role="status">{t('mcp.oauthChanged')}</div>{/if}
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
                <button class="btn" disabled={mcp.busy} onclick={() => leaveEdit(() => void edit(s))}>{t('mcp.edit')}</button>
                <button class="btn ghost danger" disabled={mcp.busy || !named} onclick={() => (confirming = s.name)}>{t('mcp.remove')}</button>
              {/if}
            </div>
            {#if res}
              {const found = $derived(parseMcpTools(res.text))}
              <div class="result">
                {#if found && res.ok}<McpTools {found} />{:else}<pre class={['out', { err: !res.ok }]}>{res.text}</pre>{/if}
                {#if reauthable(s) && needsLogin(res.text)}<div class="note" role="status">{t('mcp.needsLogin')}</div>{/if}
              </div>
            {/if}
            {#if editing === s.name}
              <div class="edit" {@attach layer(() => leaveEdit(closeEdit))}>
                {#if editLoading}
                  <div class="faint small" role="status">{t('mcp.pairsLoading')}</div>
                {:else if editUnread}
                  <div class="msg err" role="alert">{editError}</div>
                {:else}
                  <McpPairs bind:rows={editRows} field={pairField(s.type)} />
                  {#if editOAuth}
                    <details class="sect" open={!oauthEmpty(editOAuth)}>
                      <summary>{t('mcp.oauth')}</summary>
                      <div class="faint small">{t('mcp.oauthHint')}</div>
                      <McpOAuth bind:oauth={editOAuth} />
                    </details>
                  {/if}
                  {#if editProblem}<div class="msg err" role="alert">{t(`mcp.error.${editProblem}`)}</div>{/if}
                  {#if editError}<div class="msg err" role="alert">{editError}</div>{/if}
                {/if}
                {#if leaving}
                  <div class="actions" role="alertdialog" aria-labelledby="mcp-unsaved" {@attach question}>
                    <span class="ask" id="mcp-unsaved">{t('mcp.unsaved', { name: s.name })}</span>
                    <button class="btn" onclick={() => (leaving = null)}>{t('mcp.keepEditing')}</button>
                    <button
                      class="btn danger"
                      onclick={() => {
                        const then = leaving
                        closeEdit()
                        then?.()
                      }}>{t('mcp.discard')}</button
                    >
                  </div>
                {:else}
                  <div class="actions">
                    <button class="btn" onclick={closeEdit}>{t('mcp.cancel')}</button>
                    <button class="btn primary" disabled={!!editProblem || mcp.busy || editLoading} onclick={() => void saveEdit(s)}>{t('mcp.save')}</button>
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
        {#if mcp.list.other.length}
          <pre class="out other">{mcp.list.other.join('\n')}</pre>
          <div class="faint small">{t('mcp.otherNote')}</div>
        {/if}
      {/if}
    </div>
  {/if}
</OmpScreen>

<style>
  .sect {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--fs-sm);
  }
  .sect summary {
    cursor: pointer;
    margin-bottom: 4px;
  }
</style>
