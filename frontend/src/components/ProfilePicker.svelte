<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { shortPath } from '../lib/paths'
  import type { Profile } from '../lib/profiles'
  import ProfileBadge from './ProfileBadge.svelte'

  let {
    folder,
    home,
    profiles,
    initial,
    onPick,
    onCancel,
  }: {
    folder: string
    home: string
    profiles: Profile[]
    /** the profile last used in the folder, or the active tab's */
    initial: string
    onPick: (name: string) => void
    onCancel: () => void
  } = $props()

  let index = $state(0)
  $effect.pre(() => {
    index = Math.max(0, profiles.findIndex((p) => p.name === initial))
  })

  let list: HTMLDivElement
  $effect(() => list?.focus())

  function keydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') index = (index + 1) % profiles.length
    else if (e.key === 'ArrowUp') index = (index - 1 + profiles.length) % profiles.length
    else if (e.key === 'Enter') onPick(profiles[index].name)
    else if (e.key === 'Escape') onCancel()
    else if (/^[1-9]$/.test(e.key) && profiles[Number(e.key) - 1]) onPick(profiles[Number(e.key) - 1].name)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
</script>

<div class="scrim" role="presentation" onclick={onCancel}>
  <div class="picker" role="dialog" aria-modal="true" aria-labelledby="profile-picker-title" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={keydown}>
    <div class="title" id="profile-picker-title">{t('profile.pick')}</div>
    <div class="folder faint mono ellipsis" title={folder}>{shortPath(folder, home)}</div>
    <div class="list" role="listbox" tabindex="0" bind:this={list} aria-activedescendant="profile-{index}">
      {#each profiles as p, i (p.name)}
        <button class="opt" class:on={i === index} id="profile-{i}" role="option" aria-selected={i === index} tabindex="-1" onmouseenter={() => (index = i)} onclick={() => onPick(p.name)}>
          <span class="n faint">{i + 1}</span>
          <ProfileBadge name={p.name} />
        </button>
      {/each}
    </div>
    <div class="foot faint">{t('profile.keys')}</div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 18vh;
    background: color-mix(in srgb, var(--bg) 60%, transparent);
  }
  .picker {
    width: 380px;
    max-width: calc(100% - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px 16px 10px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .title {
    font-weight: 600;
  }
  .folder {
    font-size: var(--fs-xs);
    margin: 2px 0 10px;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    outline: none;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border-radius: var(--radius);
    text-align: left;
  }
  .opt.on {
    background: var(--bg-active);
    box-shadow: inset 2px 0 var(--accent);
  }
  .n {
    font: var(--fs-xs) var(--mono);
    width: 1ch;
  }
  .foot {
    font-size: var(--fs-xs);
  }
  .opt.on .n {
    color: var(--text-dim);
  }
  .foot {
    margin-top: 10px;
  }
</style>
