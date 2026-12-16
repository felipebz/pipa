<script lang="ts">
  import { basename, shortPath } from '../lib/paths'
  import { t } from '../lib/i18n.svelte'
  import Kite from './Kite.svelte'
  import ProfileBadge from './ProfileBadge.svelte'

  type Recent = { dir: string; profile: string }
  let {
    recent,
    home,
    error,
    onOpenFolder,
    onOpenProject,
  }: {
    recent: Recent[]
    home: string
    error: string
    onOpenFolder: () => void
    onOpenProject: (r: Recent) => void
  } = $props()
</script>

<div class="welcome">
  <div class="card">
    <h1><Kite size={26} icon />pipa</h1>
    <p class="dim">{t('welcome.lead')}</p>
    {#if error}<p class="err">{error}</p>{/if}
    <button class="btn primary big" onclick={onOpenFolder}>{t('welcome.openFolder')} <kbd>Ctrl O</kbd></button>
    {#if recent.length}
      <div class="section">{t('welcome.recent')}</div>
      {#each recent as r (r.dir)}
        <button class="proj" onclick={() => onOpenProject(r)}>
          <span class="nm">{basename(r.dir)}</span>
          <span class="faint mono ellipsis">{shortPath(r.dir, home)}</span>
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
    font: 600 34px var(--mono);
    letter-spacing: -0.02em;
  }
  .big {
    height: 36px;
    margin: 10px 0 18px;
  }
  .big kbd {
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
    background: var(--bg-hover);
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
</style>
