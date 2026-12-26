<script lang="ts">
  // What ssh asks as it connects: whether to trust a machine it does not know,
  // a passphrase, a password. ssh's own words show as they are. The answer
  // goes to it and is not kept here; without one the connection is given up.
  import { t } from '../lib/i18n.svelte'
  import { svc } from '../lib/bridge'
  import type { SSHQuestion } from '../../bindings/github.com/felipebz/pipa'
  import Modal from './Modal.svelte'

  let { question: q, onDone }: { question: SSHQuestion; onDone: () => void } = $props()

  let field = $state<HTMLInputElement>()
  const typed = $derived(q.kind === 'password' || q.kind === 'passphrase' || q.kind === 'secret')
  const title = $derived(
    q.kind === 'key' ? t('ssh.key.title', { host: q.host }) : q.kind === 'password' ? t('ssh.password.title', { host: q.host }) : q.kind === 'passphrase' ? t('ssh.passphrase.title') : t('ssh.title', { host: q.host }),
  )
  // The question itself, "(yes/no/[fingerprint])?", is the buttons'.
  const text = $derived(q.kind === 'key' ? q.text.replace(/\n?[^\n]*\(yes\/no[^\n]*\s*$/, '').trim() : q.text.trim())

  function answer(value: string, ok: boolean) {
    if (field) field.value = ''
    void svc.AnswerSSH(q.id, value, ok)
    onDone()
  }

  function submit(e: SubmitEvent) {
    e.preventDefault()
    answer(typed ? (field?.value ?? '') : 'yes', true)
  }
</script>

<Modal onClose={() => answer('', false)} place="top" role="alertdialog" labelledby="ssh-title" describedby="ssh-text">
  <form class="box" onsubmit={submit}>
    <div class="title" id="ssh-title">{title}</div>
    {#if q.kind === 'key'}<p class="dim">{t('ssh.key.text')}</p>{/if}
    <pre class="mono selectable" id="ssh-text">{text}</pre>
    {#if q.again}<p class="err" role="alert">{t('ssh.again')}</p>{/if}
    {#if typed}
      <!-- Not bound to any state: the field alone holds what is typed. -->
      <input class="field mono" type="password" bind:this={field} aria-label={text} autocomplete="off" data-autofocus />
    {/if}
    <div class="actions">
      <button class="btn" type="button" data-autofocus={typed ? undefined : true} onclick={() => answer('', false)}>{t('host.cancel')}</button>
      {#if q.kind !== 'notice'}
        <button class="btn primary" type="submit">{q.kind === 'key' ? t('ssh.key.trust') : q.kind === 'confirm' ? t('ssh.allow') : t('host.connect')}</button>
      {/if}
    </div>
  </form>
</Modal>

<style>
  .box {
    width: 520px;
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
  pre {
    margin: 0;
    max-height: 200px;
    overflow: auto;
    font-size: var(--fs-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .field {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font-size: var(--fs-sm);
    padding: 6px 8px;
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
