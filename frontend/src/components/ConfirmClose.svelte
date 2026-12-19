<script lang="ts">
  // Asks before closing what still works or holds something unsent: the window,
  // or one tab. Staying is the safe answer, so it holds the focus.
  import Modal from './Modal.svelte'

  let {
    title,
    text = '',
    items = [],
    groups = [],
    note = '',
    confirm,
    stay,
    onConfirm,
    onCancel,
  }: {
    title: string
    text?: string
    /** what is at stake, one line each */
    items?: string[]
    /** what is at stake in each of several conversations, by name */
    groups?: { name: string; items: string[] }[]
    note?: string
    confirm: string
    stay: string
    onConfirm: () => void
    onCancel: () => void
  } = $props()
</script>

<Modal onClose={onCancel} place="top" role="alertdialog" labelledby="close-title" describedby="close-text">
  <div class="box">
    <div class="title" id="close-title">{title}</div>
    <div id="close-text">
      {#if text}<p class="text">{text}</p>{/if}
      {#if items.length || groups.length}
        <ul class="list">
          {#each items as item, i (i)}
            <li>{item}</li>
          {/each}
          {#each groups as group, i (i)}
            <li>
              <span class="name">{group.name}</span>
              <ul class="risks">
                {#each group.items as item, j (j)}
                  <li>{item}</li>
                {/each}
              </ul>
            </li>
          {/each}
        </ul>
      {/if}
      <!-- What comes back afterwards, on a line of its own: never mixed with what is lost. -->
      {#if note}<p class="note">{note}</p>{/if}
    </div>
    <div class="buttons">
      <button class="btn danger" onclick={onConfirm}>{confirm}</button>
      <button class="btn" data-autofocus onclick={onCancel}>{stay}</button>
    </div>
  </div>
</Modal>

<style>
  .box {
    width: 420px;
    max-width: calc(100% - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px 16px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .title {
    font-weight: 600;
  }
  .text {
    margin: 6px 0 8px;
    color: var(--text-dim);
  }
  .list {
    margin: 8px 0 14px;
    padding-left: 18px;
    max-height: 30vh;
    overflow-y: auto;
    overflow-wrap: break-word;
  }
  .name {
    font-weight: 600;
  }
  .risks {
    margin: 2px 0 6px;
    padding-left: 16px;
    color: var(--text-dim);
  }
  .note {
    margin: 0 0 14px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .danger {
    color: var(--err);
    border-color: var(--err);
  }
</style>