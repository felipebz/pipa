<script lang="ts">
  // A modal dialog: the page behind it is inert and the focus stays inside.
  // Esc (through the layers) or a click outside the content closes it, and the
  // focus goes back to what opened it. The element marked data-autofocus takes
  // the focus when it opens; else the first control does.
  import type { Snippet } from 'svelte'
  import { pushLayer } from '../lib/layers'

  let {
    onClose,
    place = 'center',
    role,
    labelledby,
    describedby,
    children,
  }: {
    onClose: () => void
    /** where the content sits: centered, a third down, or tall with a margin */
    place?: 'center' | 'top' | 'tall'
    role?: 'alertdialog'
    labelledby?: string
    describedby?: string
    children: Snippet
  } = $props()

  let pressedOutside = false

  function open(node: HTMLDialogElement) {
    const l = pushLayer(node, () => onClose(), true)
    node.showModal()
    node.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return { destroy: l.remove }
  }

  // Tab and Shift+Tab go round inside: nothing behind can take the focus.
  function keydown(e: KeyboardEvent) {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return
    const dlg = e.currentTarget as HTMLDialogElement
    const all = [...dlg.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
      (el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && !el.closest('[inert], [hidden]'),
    )
    if (!all.length) return e.preventDefault()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const next = e.shiftKey ? (at <= 0 ? all.length - 1 : -1) : at === all.length - 1 || at < 0 ? 0 : -1
    if (next < 0) return
    e.preventDefault()
    all[next].focus()
  }
</script>

<!-- A click on the dialog itself is outside the content; it closes only if it also began there (not a drag out of a field). -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  class="modal {place}"
  {role}
  aria-labelledby={labelledby}
  aria-describedby={describedby}
  use:open
  oncancel={(e) => e.preventDefault()}
  onkeydown={keydown}
  onmousedown={(e) => (pressedOutside = e.target === e.currentTarget)}
  onclick={(e) => e.target === e.currentTarget && pressedOutside && onClose()}
>
  {@render children()}
</dialog>

<style>
  .modal {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100vh;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    justify-content: center;
    align-items: center;
    outline: none;
    overflow: hidden;
  }
  .modal[open] {
    display: flex;
  }
  /* ::backdrop inherits no custom properties in WebKit: the page's --bg, 60%. */
  .modal::backdrop {
    background: rgba(18, 18, 18, 0.6);
  }
  .top {
    align-items: flex-start;
    padding-top: 18vh;
  }
  .tall {
    align-items: stretch;
    padding: 6vh 20px;
  }
</style>
