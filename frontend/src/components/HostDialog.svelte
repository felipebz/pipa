<script lang="ts">
  // A new conversation on another machine: which one, and the folder there.
  // The names of the user's ssh config are suggested; ssh knows what they mean.
  import { onMount } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import { svc } from '../lib/bridge'
  import { validHost, validHostDir } from '../lib/hostError'
  import Modal from './Modal.svelte'

  type Place = { host: string; dir: string; profile: string }
  let {
    initial,
    onOpen,
    onCancel,
  }: {
    /** what was typed the last time */
    initial: Place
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
  const suggested = $derived(known.filter((h) => h !== name && h.toLowerCase().includes(name.toLowerCase())))
  const problem = $derived(!validHost(name) ? t('host.badHost') : !validHostDir(folder) ? t('host.badDir') : '')

  onMount(async () => {
    known = (await svc.SSHHosts().catch(() => null)) ?? []
  })

  function submit(e: SubmitEvent) {
    e.preventDefault()
    tried = true
    if (!problem) onOpen({ host: name, dir: folder, profile: profile.trim() })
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
