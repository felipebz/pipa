<script lang="ts">
  import { basename, shortPath } from '../lib/format'
  import { t } from '../lib/i18n.svelte'

  let {
    recent,
    home,
    error,
    onOpenFolder,
    onOpenProject,
  }: {
    recent: string[]
    home: string
    error: string
    onOpenFolder: () => void
    onOpenProject: (dir: string) => void
  } = $props()
</script>

<div class="welcome">
  <div class="card">
    <h1>pipa</h1>
    <p class="dim">{t('welcome.lead')}</p>
    {#if error}<p class="err">{error}</p>{/if}
    <button class="btn primary big" onclick={onOpenFolder}>{t('welcome.openFolder')} <kbd>Ctrl O</kbd></button>
    {#if recent.length}
      <div class="section">{t('welcome.recent')}</div>
      {#each recent as dir (dir)}
        <button class="proj" onclick={() => onOpenProject(dir)}>
          <span class="nm">{basename(dir)}</span>
          <span class="faint mono ellipsis">{shortPath(dir, home)}</span>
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
    margin: 0 0 4px;
    font-size: 28px;
  }
  .big {
    height: 36px;
    margin: 10px 0 18px;
  }
  .big kbd {
    border-color: rgba(0, 0, 0, 0.25);
    color: rgba(0, 0, 0, 0.55);
  }
  .section {
    font-size: 11px;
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
    border-radius: 7px;
  }
  .proj:hover {
    background: var(--bg-hover);
  }
  .nm {
    font-weight: 600;
    flex: none;
  }
  .err {
    color: var(--err);
    white-space: pre-wrap;
  }
</style>
