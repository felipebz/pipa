<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '../../lib/i18n.svelte'
  import { accounts } from '../../lib/accounts.svelte'
  import { svc } from '../../lib/bridge'
  import { noModel } from '../../lib/noModel'
  import { loginTerm } from '../../lib/loginTerm.svelte'
  import { copyError } from '../../lib/clipboard'
  import type { Profile } from '../../lib/profiles'
  import type { SectionProps } from './sections'
  import Row from './Row.svelte'

  let { profile, onUsage }: SectionProps = $props()
  let profiles = $state<Profile[]>([])
  let code = $state('')
  /** after a click: copied once on the clipboard, or why it is not */
  let copied = $state<{ ok: boolean; error?: string } | null>(null)
  let filter = $state('')
  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase()
    return q ? accounts.providers.filter((p) => p.name.toLowerCase().includes(q) || p.id.includes(q)) : accounts.providers
  })

  onMount(() => {
    // Back on this section: the profile chosen before stays, and its list is read again.
    accounts.open(accounts.providers.length || accounts.login ? accounts.profile : profile)
    svc
      .Profiles()
      .then((p) => (profiles = p ?? []))
      .catch(() => {})
  })

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      copied = { ok: true }
    } catch (e) {
      copied = { ok: false, error: copyError(e) }
    }
    const now = copied
    setTimeout(() => copied === now && (copied = null), now.ok ? 1500 : 4000)
  }

  function submit(e: SubmitEvent) {
    e.preventDefault()
    void accounts.answer(code)
    code = ''
  }
</script>

{#if profiles.length > 1}
  <Row id="acc-profile" label={t('accounts.profile')}>
    <select id="acc-profile" class="select" value={accounts.profile} onchange={(e) => void accounts.setProfile(e.currentTarget.value)}>
      {#each profiles as p (p.name)}<option value={p.name}>{p.name || t('profile.default')}</option>{/each}
    </select>
  </Row>
{/if}

{#if accounts.login}
  {const login = $derived(accounts.login)}
  <div class="login" role="status">
    <div class="login-head">
      <span>{t('accounts.loggingIn', { provider: login.name })}</span>
      <button class="btn" onclick={() => void accounts.cancel()}>{t('accounts.cancel')}</button>
    </div>
    {#if login.url}
      <p class="faint">{login.openFailed ? t('accounts.openFailed') : t('accounts.browserOpened')}</p>
      {#if login.instructions}<p>{login.instructions}</p>{/if}
      <div class="url">
        <code class="mono ellipsis" title={login.url}>{login.url}</code>
        <button class="btn" title={copied?.error ?? ''} onclick={() => void copy(login.url!)}>{copied ? t(copied.ok ? 'accounts.copied' : 'message.copyFailed') : t('accounts.copy')}</button>
        <button class="btn" onclick={() => accounts.openLink()}>{t('accounts.openAgain')}</button>
      </div>
    {:else}
      <p class="faint">{t('accounts.starting')}</p>
    {/if}
    {#if login.input}
      <form class="input" onsubmit={submit}>
        <label for="acc-input">{login.input.title}</label>
        <div class="input-row">
          <!-- svelte-ignore a11y_autofocus -->
          <input id="acc-input" class="field mono" bind:value={code} placeholder={login.input.placeholder} autocomplete="off" spellcheck="false" autofocus />
          <button class="btn primary" type="submit">{t('accounts.send')}</button>
        </div>
      </form>
    {:else if login.progress}
      <p class="faint">{login.progress}</p>
    {/if}
  </div>
{/if}

{#if accounts.notice}
  <p class="notice {accounts.notice.level}">{accounts.notice.text}</p>
{/if}

{#if accounts.error}
  <p class="notice error">{accounts.error}</p>
  {#if noModel(accounts.error)}
    <button class="btn primary" onclick={() => loginTerm.start(accounts.profile, () => accounts.open(accounts.profile))}>{t('noModel.login')}</button>
  {/if}
{:else if accounts.loading && accounts.providers.length === 0}
  <p class="faint">{t('accounts.loading')}</p>
{:else}
  <input class="field filter" type="search" bind:value={filter} placeholder={t('accounts.filter')} aria-label={t('accounts.filter')} />
  {#each shown as p (p.id)}
    <div class={['provider', { off: !p.available }]}>
      <div class="provider-head">
        <span class="name">{p.name}</span>
        <span class={['state', { on: p.authenticated }]}>
          {p.authenticated ? t('accounts.connected') : p.available ? t('accounts.notConnected') : t('accounts.unavailable')}
        </span>
        {#if onUsage && p.authenticated && accounts.profile === profile}
          <button class="btn ghost" title={t('usage.openHint')} onclick={() => onUsage({ id: p.id, name: p.name })}>{t('usage.title')}</button>
        {/if}
        <button class="btn" disabled={!p.available || !!accounts.login} onclick={() => void accounts.start(p)}>{t('accounts.login')}</button>
      </div>
      {#each p.accounts as a (a.credentialId)}
        <div class="account">
          <span class="ellipsis">{a.label}</span>
          {#if a.detail}<span class="faint ellipsis">{a.detail}</span>{/if}
          {#if a.active}<span class="badge">{t('accounts.active')}</span>{/if}
          <button class="btn ghost" disabled={accounts.leaving !== null || !!accounts.login} onclick={() => void accounts.logout(p, a)}>
            {accounts.leaving === a.credentialId ? t('accounts.loggingOut') : t('accounts.logout')}
          </button>
        </div>
      {/each}
      {#if p.authenticated && p.accounts.length === 0}
        <div class="account faint">{t('accounts.external')}</div>
      {/if}
    </div>
  {/each}
{/if}

<style>
  .select,
  .field {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .select:focus-visible,
  .field:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
  p {
    margin: 6px 0;
  }
  .login {
    margin: 10px 0;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    /* A login waits on you: a light wash of that color, not a stripe on one side. */
    background: color-mix(in srgb, var(--needs-you) 7%, var(--bg-elev));
  }
  .login-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-weight: 600;
  }
  .url,
  .input-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .url code {
    flex: 1;
    min-width: 0;
    font-size: var(--fs-xs);
    padding: 4px 6px;
    border-radius: var(--radius);
    background: var(--bg);
  }
  .input {
    margin-top: 8px;
  }
  .input label {
    display: block;
    margin-bottom: 4px;
  }
  .input .field {
    flex: 1;
    min-width: 0;
  }
  .notice {
    font-size: var(--fs-sm);
  }
  .filter {
    width: 100%;
    margin: 8px 0 2px;
  }
  .notice.error {
    color: var(--err);
  }
  .notice.warning {
    color: var(--warn);
  }
  .provider {
    padding: 10px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .provider:last-child {
    border-bottom: none;
  }
  .provider-head {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .name {
    flex: 1;
    min-width: 0;
  }
  .off .name {
    color: var(--text-faint);
  }
  .state {
    font-size: var(--fs-sm);
    color: var(--text-faint);
  }
  .state.on {
    color: var(--ok, var(--accent));
  }
  .account {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    padding-left: 12px;
    font-size: var(--fs-sm);
  }
  .account .btn {
    margin-left: auto;
  }
  .badge {
    flex: none;
    font-size: var(--fs-xs);
    padding: 1px 6px;
    border-radius: var(--radius);
    background: var(--accent-soft);
    color: var(--accent);
  }
</style>
