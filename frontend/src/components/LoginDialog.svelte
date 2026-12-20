<script lang="ts">
  // `omp login` as a terminal of text: what it prints, with its colors and its
  // links, and a line at the bottom for what it asks (a provider's number, a
  // pasted code). Nothing of it is read here; omp opens the browser itself.
  import { tick } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import { svc } from '../lib/bridge'
  import { loginTerm as term } from '../lib/loginTerm.svelte'
  import { termLines } from '../lib/termText'
  import Modal from './Modal.svelte'

  let line = $state('')
  let screen = $state<HTMLElement>()
  const lines = $derived(termLines(term.text))
  const failed = $derived(term.code !== null && term.code !== 0)

  // The newest output stays in view.
  $effect(() => {
    void term.text
    void tick().then(() => screen && (screen.scrollTop = screen.scrollHeight))
  })

  function submit(e: SubmitEvent) {
    e.preventDefault()
    void term.send(line)
    line = ''
  }

  function open(e: MouseEvent, url: string) {
    e.preventDefault()
    void svc.OpenURL(url)
  }
</script>

<Modal onClose={() => void term.close()} place="top" labelledby="login-title">
  <div class="box">
    <div class="head">
      <div class="titles">
        <div class="title" id="login-title">{t('login.title')}</div>
        {#if term.profile}<div class="faint mono small">{term.profile}</div>{/if}
      </div>
      <button class="btn ghost" onclick={() => void term.close()} title={t('login.cancel')} aria-label={t('login.cancel')}>✕</button>
    </div>
    <div class="screen mono selectable" bind:this={screen} role="log" aria-live="polite">
      {#each lines as parts, i (i)}
        <div class="ln">{#each parts as p, j (j)}{#if p.url}<a href={p.url} class="c-{p.color ?? ''}" class:bold={p.bold} class:dim={p.dim} onclick={(e) => open(e, p.url!)}>{p.text}</a>{:else}<span class="c-{p.color ?? ''}" class:bold={p.bold} class:dim={p.dim}>{p.text}</span>{/if}{/each}{#if !parts.length}&nbsp;{/if}</div>
      {/each}
    </div>
    {#if term.error}<p class="note err" role="alert">{term.error}</p>{/if}
    {#if failed}<p class="note err" role="alert">{t('login.failed', { code: term.code ?? 0 })}</p>{/if}
    <form class="input" onsubmit={submit}>
      <!-- svelte-ignore a11y_autofocus -->
      <input class="field mono" bind:value={line} disabled={!term.running} placeholder={t('login.input')} aria-label={t('login.input')} autocomplete="off" spellcheck="false" autofocus data-autofocus />
      <button class="btn primary" type="submit" disabled={!term.running}>{t('login.send')}</button>
      {#if term.code !== null || term.error}
        <button class="btn" type="button" onclick={() => void term.run()}>{t('login.retry')}</button>
      {/if}
      <button class="btn" type="button" onclick={() => void term.close()}>{t('login.cancel')}</button>
    </form>
  </div>
</Modal>

<style>
  .box {
    width: 680px;
    max-width: calc(100% - 40px);
    max-height: 76vh;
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
  .small {
    font-size: var(--fs-xs);
  }
  .screen {
    flex: 1;
    min-height: 180px;
    overflow: auto;
    margin: 12px 14px 0;
    padding: 8px 10px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    font-size: var(--fs-sm);
    line-height: 1.45;
  }
  .ln {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .bold {
    font-weight: 700;
  }
  .dim {
    opacity: 0.7;
  }
  .c-red {
    color: var(--err);
  }
  .c-green {
    color: var(--ok);
  }
  .c-yellow {
    color: var(--warn);
  }
  .c-blue,
  .c-cyan {
    color: var(--accent-2);
  }
  .c-magenta {
    color: var(--accent);
  }
  a {
    color: var(--accent-2);
    text-decoration: underline;
    cursor: pointer;
  }
  .note {
    margin: 8px 14px 0;
    font-size: var(--fs-sm);
  }
  .err {
    color: var(--err);
  }
  .input {
    display: flex;
    gap: 8px;
    padding: 12px 14px 14px;
  }
  .field {
    flex: 1;
    min-width: 0;
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
</style>
