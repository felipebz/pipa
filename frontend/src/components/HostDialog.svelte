<script lang="ts">
  // A new conversation on another machine: which one, and the folder there.
  // The names of the user's ssh config are suggested; ssh knows what they mean.
  import { onMount } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import { svc } from '../lib/bridge'
  import { validHost, validHostDir } from '../lib/hostError'
  import { accountsHere } from '../lib/lent'
  import type { Profile } from '../lib/profiles'
  import Modal from './Modal.svelte'

  type Place = { host: string; dir: string; profile: string; accounts: string }
  let {
    initial,
    profiles,
    onOpen,
    onCancel,
  }: {
    /** what was typed the last time */
    initial: Place
    /** the omp profiles here, each with accounts of its own; none when there is no choice */
    profiles: Profile[]
    onOpen: (p: Place) => void
    onCancel: () => void
  } = $props()

  // svelte-ignore state_referenced_locally
  let { host, dir, profile } = $state({ ...initial })
  let known = $state<string[]>([])
  let tried = $state(false)
  let dirField = $state<HTMLInputElement>()

  const name = $derived(host.trim())
  const folder = $derived(dir.trim())
  /** what Go says of the accounts: whether those here can be used, and the last choice for each machine */
  let choices = $state<{ here: boolean; last: Record<string, string | undefined> | null }>({ here: false, last: null })
  /** the accounts chosen now; until then, those of the last time for the machine */
  let picked = $state<string | null>(null)
  const accounts = $derived(choices.here ? (picked ?? (name && name === initial.host ? initial.accounts : undefined) ?? choices.last?.[name] ?? '') : '')
  const lenders = $derived(profiles.length ? profiles.map((p) => ({ value: accountsHere(p.name), label: p.name ? t('host.accountsHereProfile', { profile: p.name }) : t('host.accountsHere') })) : [{ value: 'here', label: t('host.accountsHere') }])
  const suggested = $derived(known.filter((h) => h !== name && h.toLowerCase().includes(name.toLowerCase())))
  const problem = $derived(!validHost(name) ? t('host.badHost') : !validHostDir(folder) ? t('host.badDir') : '')

  onMount(async () => {
    svc
      .HostAccounts()
      .then((c) => c && (choices = c))
      .catch(() => {})
    known = (await svc.SSHHosts().catch(() => null)) ?? []
  })

  function submit(e: SubmitEvent) {
    e.preventDefault()
    tried = true
    if (!problem) onOpen({ host: name, dir: folder, profile: profile.trim(), accounts })
  }
</script>

<Modal onClose={onCancel} place="top" labelledby="host-title">
  <form class="box" onsubmit={submit} novalidate>
    <div class="title" id="host-title">{t('host.title')}</div>
    <p class="dim">{t('host.lead')}</p>
    <label>
      <span>{t('host.host')}</span>
      <input class="field mono" bind:value={host} placeholder={t('host.example')} autocomplete="off" autocapitalize="off" spellcheck="false" data-autofocus />
    </label>
    {#if suggested.length}
      <div class="known" role="group" aria-label={t('host.known')}>
        {#each suggested as h (h)}
          <button
            class="chip mono"
            type="button"
            onclick={() => {
              host = h
              dirField?.focus()
            }}>{h}</button
          >
        {/each}
      </div>
    {/if}
    <label>
      <span>{t('host.dir')}</span>
      <input class="field mono" bind:value={dir} bind:this={dirField} placeholder="~/" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    <label>
      <span>{t('host.profile')}</span>
      <input class="field mono" bind:value={profile} placeholder={t('host.profileDefault')} autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    {#if choices.here}
      <fieldset>
        <legend>{t('host.accounts')}</legend>
        {#each [{ value: '', label: t('host.accountsThere') }, ...lenders] as a (a.value)}
          <label class="choice"><input type="radio" name="accounts" value={a.value} checked={accounts === a.value} onchange={() => (picked = a.value)} />{a.label}</label>
        {/each}
        {#if accounts}<p class="faint">{t('host.accountsHint')}</p>{/if}
      </fieldset>
    {/if}
    {#if tried && problem}<p class="err" role="alert">{problem}</p>{/if}
    <div class="actions">
      <button class="btn" type="button" onclick={onCancel}>{t('host.cancel')}</button>
      <button class="btn primary" type="submit">{t('host.connect')}</button>
    </div>
  </form>
</Modal>

<style>
  .box {
    width: 440px;
    max-width: calc(100% - 40px);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .title {
    font-weight: 600;
  }
  p {
    margin: 0;
    font-size: var(--fs-sm);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--fs-sm);
  }
  fieldset {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 6px;
    font-size: var(--fs-sm);
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 8px;
  }
  .choice input {
    margin: 0;
    accent-color: var(--accent);
  }
  .field {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font-size: var(--fs-sm);
    padding: 6px 8px;
  }
  .known {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    max-height: 96px;
    overflow: auto;
  }
  .err {
    color: var(--err);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
</style>
