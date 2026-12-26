<script lang="ts">
  // The menu a conversation of a list opens with a right click: what can be done
  // with the saved file besides opening it.
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { menuKeys } from '../lib/menuKeys'
  import { sessionMenu } from '../lib/sessionMenu.svelte'

  const at = $derived(sessionMenu.at)
  // Kept inside the window: its width and a row's height, as a guess it need not get exactly.
  const left = $derived(at ? Math.max(4, Math.min(at.x, window.innerWidth - 200)) : 0)
  const top = $derived(at ? Math.max(4, Math.min(at.y, window.innerHeight - 50)) : 0)
</script>

{#if at}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="backdrop" onclick={() => sessionMenu.hide()} oncontextmenu={(e) => (e.preventDefault(), sessionMenu.hide())}></div>
  <div class="menu" role="menu" tabindex="-1" aria-label={t('session.menu')} style:left="{left}px" style:top="{top}px" {@attach layer(() => sessionMenu.hide())} {@attach menuKeys}>
    <button class="item" role="menuitem" onclick={() => void sessionMenu.exportHtml(at.file, at.tab)}>{t('session.exportHtml')}</button>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
  }
  .menu {
    position: fixed;
    z-index: 61;
    min-width: 170px;
    display: flex;
    flex-direction: column;
    padding: 4px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    outline: none;
  }
  .item {
    text-align: left;
    padding: 6px 10px;
    border-radius: var(--radius);
    color: var(--text);
    font-size: var(--fs-sm);
  }
  .item:hover,
  .item:focus-visible {
    background: var(--hover-bg);
  }
</style>
