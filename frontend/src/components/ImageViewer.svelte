<script lang="ts">
  import { onDestroy } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import { pushLayer } from '../lib/layers'

  /**
   * Shows src enlarged in a modal; a click or Esc closes it. inside: only the
   * picture, fitted to the box it is in, for a window that has its own way out.
   */
  let {
    src,
    alt = t('message.attachment'),
    inside = false,
    onClose = () => {},
  }: { src: string | null; alt?: string; inside?: boolean; onClose?: () => void } = $props()

  let dlg = $state<HTMLDialogElement>()
  let shown: ReturnType<typeof pushLayer> | null = null

  $effect(() => {
    if (!dlg) return
    if (src && !dlg.open) {
      shown = pushLayer(dlg, () => dlg?.close(), true)
      dlg.showModal()
    } else if (!src && dlg.open) dlg.close()
  })

  function closed() {
    shown?.remove()
    shown = null
    onClose()
  }
  onDestroy(() => shown?.remove())
</script>

{#snippet picture()}
  {#if src}<img {src} {alt} class={{ inside, svg: src.startsWith('data:image/svg') }} />{/if}
{/snippet}

{#if inside}
  {@render picture()}
{:else}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <dialog bind:this={dlg} class="viewer" onclose={closed} oncancel={(e) => e.preventDefault()} onclick={() => dlg?.close()}>
    {@render picture()}
  </dialog>
{/if}

<style>
  .viewer {
    padding: 0;
    border: 0;
    background: transparent;
    max-width: 94vw;
    max-height: 94vh;
    outline: none;
    cursor: zoom-out;
  }
  .viewer::backdrop {
    background: rgba(0, 0, 0, 0.82);
  }
  img {
    display: block;
    max-width: 94vw;
    max-height: 94vh;
    object-fit: contain;
    border-radius: var(--radius);
  }
  img.inside {
    max-width: 100%;
    max-height: 100%;
  }
  /* Most SVGs are drawn for a white page: dark strokes on no background. */
  img.inside.svg {
    background: #fff;
  }
</style>
