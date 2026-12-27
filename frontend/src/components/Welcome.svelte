<script lang="ts">
  import { keyNames } from '../lib/mac'
  import { basename, shortPath } from '../lib/paths'
  import { t } from '../lib/i18n.svelte'
  import Kite from './Kite.svelte'
  import ProfileBadge from './ProfileBadge.svelte'

  /** Where pipa's README says how to install omp. */
  const INSTALL_URL = 'https://github.com/felipebz/pipa#requirements'

  type Recent = { host: string; dir: string; profile: string }
  let {
    recent,
    home,
    error,
    onLogin,
    omp,
    onOpenFolder,
    onOpenHost,
    onOpenProject,
    onLocateOmp,
    onRetryOmp,
    onOpenUrl,
  }: {
    recent: Recent[]
    home: string
    error: string
    /** omp has no model to start with: logs in to an account, then opens what failed again; null when that is not the error */
    onLogin: (() => void) | null
    /** omp did not answer: the executable tried, where it came from, the system's error */
    omp: { path: string; from: string; error: string } | null
    onOpenFolder: () => void
    /** a conversation on another machine */
    onOpenHost: () => void
    onOpenProject: (r: Recent) => void
    onLocateOmp: () => void
    onRetryOmp: () => void
    onOpenUrl: (url: string) => void
  } = $props()
</script>

<div class="welcome">
  <div class="card">
    <h1><Kite size={26} />pipa</h1>
    <p class="dim">{t('welcome.lead')}</p>
    {#if omp}
      <section class="omp" role="alert">
        <div class="head">{t('omp.missing')}</div>
        <p class="dim">
          {#if omp.from === 'path' && omp.path === 'omp'}
            {t('omp.triedPath')}
          {:else}
            {t(omp.from === 'env' ? 'omp.triedEnv' : omp.from === 'located' ? 'omp.triedLocated' : 'omp.tried')}
            <span class="mono selectable">{omp.path}</span>
          {/if}
        </p>
        {#if omp.from === 'env'}<p class="dim">{t('omp.fixEnv')}</p>{/if}
        <div class="actions">
          <!-- PIPA_OMP comes first: a located omp would not be used while it is set. -->
          {#if omp.from !== 'env'}<button class="btn primary" onclick={onLocateOmp}>{t('omp.locate')}</button>{/if}
          <button class={['btn', { primary: omp.from === 'env' }]} onclick={onRetryOmp}>{t('omp.retry')}</button>
          <button class="link" onclick={() => onOpenUrl(INSTALL_URL)}>{t('omp.install')}</button>
        </div>
        <details>
          <summary class="faint">{t('omp.details')}</summary>
          <pre class="mono selectable">{omp.error}</pre>
        </details>
      </section>
    {/if}
    {#if error}<p class="err selectable">{error}</p>{/if}
    {#if onLogin}<button class="btn primary" onclick={onLogin}>{t('noModel.login')}</button>{/if}
    <button class={['btn big', { primary: !omp }]} onclick={onOpenFolder}>{t('welcome.openFolder')} <kbd>{keyNames('Ctrl O')}</kbd></button>
    <button class="link other" onclick={onOpenHost}>{t('host.other')}</button>
    {#if recent.length}
      <div class="section">{t('welcome.recent')}</div>
      {#each recent as r (`${r.host}:${r.dir}`)}
        <button class="proj" onclick={() => onOpenProject(r)}>
          <span class="nm">{basename(r.dir)}</span>
          <span class="faint mono ellipsis">{r.host ? `${r.host}:${r.dir}` : shortPath(r.dir, home)}</span>
          {#if r.profile}<span class="pb"><ProfileBadge name={r.profile} /></span>{/if}
        </button>
      {/each}
    {/if}
  </div>
</div>

<style>
  .welcome {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .card {
    width: 440px;
    max-width: calc(100% - 40px);
  }
  h1 {
    display: flex;
    align-items: center;
    gap: 14px;
    margin: 0 0 8px;
    font: 600 calc(34px * var(--ui-scale)) var(--mono);
    letter-spacing: -0.02em;
  }
  .big {
    height: 36px;
    margin: 10px 0 8px;
  }
  .other {
    display: block;
    margin: 0 0 18px;
    font-size: var(--fs-sm);
  }
  .big kbd {
    border-color: color-mix(in srgb, currentColor 30%, transparent);
    color: color-mix(in srgb, currentColor 70%, transparent);
  }
  .big.primary kbd {
    border-color: color-mix(in srgb, var(--accent-ink) 30%, transparent);
    color: color-mix(in srgb, var(--accent-ink) 80%, transparent);
  }
  .section {
    font-size: var(--fs-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
    margin-bottom: 6px;
  }
  .proj {
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border-radius: var(--radius);
  }
  .proj:hover {
    background: var(--hover-bg);
  }
  .nm {
    font-weight: 600;
    font-family: var(--mono);
    font-size: var(--fs-sm);
    flex: none;
  }
  .pb {
    margin-left: auto;
    align-self: center;
  }
  .err {
    color: var(--err);
    white-space: pre-wrap;
  }
  .omp {
    margin: 12px 0 6px;
    padding: 12px 14px;
    border: 1px solid color-mix(in srgb, var(--err) 45%, transparent);
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  .omp .head {
    font-weight: 600;
    color: var(--err);
  }
  .omp p {
    margin: 6px 0 10px;
    word-break: break-all;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  details {
    margin-top: 10px;
    font-size: var(--fs-sm);
  }
  pre {
    white-space: pre-wrap;
    margin: 6px 0 0;
  }
</style>
