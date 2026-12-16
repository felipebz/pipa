<script lang="ts">
  import { t } from '../lib/i18n.svelte'

  /** Shows src enlarged in a modal; a click or Esc closes it. */
  let { src, onClose }: { src: string | null; onClose: () => void } = $props()

  let dlg = $state<HTMLDialogElement>()

  $effect(() => {
    if (!dlg) return
    if (src && !dlg.open) dlg.showModal()
    else if (!src && dlg.open) dlg.close()
  })
</script>

<!-- Keys stay here: Esc must not also cancel an agent dialog or stop the reply. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dlg} class="viewer" onclose={onClose} onclick={() => dlg?.close()} onkeydown={(e) => e.stopPropagation()}>
  {#if src}<img {src} alt={t('message.attachment')} />{/if}
</dialog>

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
</style>
